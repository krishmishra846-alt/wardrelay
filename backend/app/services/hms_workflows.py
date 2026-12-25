import secrets
import uuid
from typing import Optional
from fastapi import HTTPException, status
from app.core.config import get_settings
from app.models.hms_schemas import (
    AddInvoiceChargeRequest,
    BookAppointmentRequest,
    CreateAdmissionRequest,
    CreatePrescriptionRequest,
    DischargeApprovalRequest,
    DispenseRequest,
    MedicineReturnRequest,
    RecordVitalsRequest,
    SettleInvoiceRequest,
)
from app.models.schemas import Role, UserContext
from app.repositories.hms_store import HmsSupabaseStore, get_hospital_lock, utc_now_iso


def _evaluate_vitals_thresholds(payload: RecordVitalsRequest) -> tuple[bool, Optional[str]]:
    """Hospital-configured informational threshold check. Never diagnoses or recommends treatment."""
    flags: list[str] = []
    if payload.spo2 is not None and payload.spo2 < 92:
        flags.append(f"SpO2 {payload.spo2}% (< 92%)")
    if payload.temperature_c is not None and (payload.temperature_c >= 38.5 or payload.temperature_c <= 35.0):
        flags.append(f"Temp {payload.temperature_c}°C (outside 35.0–38.5°C)")
    if payload.bp_systolic is not None and (payload.bp_systolic >= 160 or payload.bp_systolic <= 89):
        flags.append(f"Systolic BP {payload.bp_systolic} mmHg (outside 90–159 mmHg)")
    if payload.pulse_bpm is not None and (payload.pulse_bpm > 120 or payload.pulse_bpm < 50):
        flags.append(f"Pulse {payload.pulse_bpm} bpm (outside 50–120 bpm)")
    if payload.respiratory_rate is not None and (payload.respiratory_rate > 24 or payload.respiratory_rate < 10):
        flags.append(f"Resp Rate {payload.respiratory_rate}/min (outside 10–24/min)")
    if flags:
        return True, "Threshold breached (informational only): " + "; ".join(flags)
    return False, None


def _recalc_invoice_totals(store: HmsSupabaseStore, hospital_id: str, invoice_id: str) -> dict:
    items = store.list_rows("invoice_items", hospital_id, {"invoice_id": invoice_id}, order_by="created_at", desc=False)
    subtotal = round(sum(float(i["amount_inr"]) for i in items), 2)
    tax = 0.0
    total = round(subtotal + tax, 2)
    updated = store.update_row(
        "invoices",
        hospital_id,
        invoice_id,
        {"subtotal_inr": subtotal, "tax_inr": tax, "total_inr": total},
    )
    return updated or {}


# ---------------- WORKFLOW 1: Patient Books Appointment ----------------
def workflow_book_appointment(
    store: HmsSupabaseStore,
    user: UserContext,
    payload: BookAppointmentRequest,
) -> dict:
    patient_id = user.linked_patient_id if user.role == Role.patient else payload.patient_id
    if not patient_id:
        raise HTTPException(status_code=400, detail="Patient ID is required to book an appointment.")
    if user.role == Role.patient and payload.patient_id and payload.patient_id != user.linked_patient_id:
        raise HTTPException(status_code=403, detail="Patients can only book appointments for their own record.")

    patient = store.get_row("patients", user.hospital_id, patient_id)
    if not patient:
        raise HTTPException(status_code=404, detail="Patient record not found.")
    doctor = store.get_row("doctors", user.hospital_id, payload.doctor_id)
    if not doctor:
        raise HTTPException(status_code=404, detail="Doctor not found.")

    slot_key = payload.scheduled_at.strip()[:16]  # YYYY-MM-DDTHH:MM
    with get_hospital_lock(user.hospital_id):
        if store.find_slot_conflict(user.hospital_id, doctor["id"], slot_key):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This appointment slot is already booked. Please select a different time.",
            )
        ref = f"APT-{secrets.token_hex(3).upper()}"
        appt = store.insert_row(
            "appointments",
            {
                "hospital_id": user.hospital_id,
                "appointment_ref": ref,
                "patient_id": patient_id,
                "doctor_id": doctor["id"],
                "department": payload.department,
                "scheduled_at": payload.scheduled_at,
                "slot_key": slot_key,
                "reason": payload.reason.strip(),
                "status": "SCHEDULED",
                "created_by": user.user_id,
            },
        )

    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="AppointmentBooked",
        entity_id=appt["id"],
        summary=f"Booked appointment {ref} with {doctor['full_name']} for {patient.get('synthetic_display_name', 'Patient')}",
        payload={"appointment_ref": ref, "doctor_id": doctor["id"], "patient_id": patient_id},
        idempotency_key=f"AppointmentBooked:{appt['id']}",
    )
    store.create_alert(
        hospital_id=user.hospital_id,
        target_roles=["clinician", "administrator", "ward_coordinator"],
        severity="info",
        alert_type="AppointmentBooked",
        title=f"New Appointment: {ref}",
        message=f"{patient.get('synthetic_display_name', 'Patient')} scheduled with {doctor['full_name']} at {slot_key}.",
        patient_id=patient_id,
        entity_id=appt["id"],
    )
    return appt


# ---------------- WORKFLOW 2: Coordinator Admits & Assigns Bed ----------------
def workflow_create_admission(
    store: HmsSupabaseStore,
    user: UserContext,
    payload: CreateAdmissionRequest,
) -> dict:
    patient = store.get_row("patients", user.hospital_id, payload.patient_id)
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found.")
    ward = store.get_row("wards", user.hospital_id, payload.ward_id)
    if not ward:
        raise HTTPException(status_code=404, detail="Ward not found.")
    bed = store.get_row("beds", user.hospital_id, payload.bed_id)
    if not bed or bed["ward_id"] != ward["id"]:
        raise HTTPException(status_code=404, detail="Bed not found in selected ward.")

    admission_id = str(uuid.uuid4())
    if not store.allocate_bed_atomic(user.hospital_id, bed["id"], patient["id"], admission_id):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Bed {bed['bed_number']} is not available (already occupied or pending cleaning).",
        )

    adm_code = f"ADM-{secrets.token_hex(3).upper()}"
    admission = store.insert_row(
        "admissions",
        {
            "id": admission_id,
            "hospital_id": user.hospital_id,
            "admission_code": adm_code,
            "patient_id": patient["id"],
            "ward_id": ward["id"],
            "bed_id": bed["id"],
            "attending_clinician_id": payload.attending_clinician_id,
            "assigned_nurse_id": payload.assigned_nurse_id,
            "coordinator_id": user.user_id,
            "status": "ADMITTED",
            "admitted_at": utc_now_iso(),
            "notes": payload.notes.strip(),
        },
    )

    # Start running billing invoice with initial daily room charge (idempotent)
    daily_rate = float(ward.get("daily_rate_inr", 2500.0))
    inv_num = f"INV-{secrets.token_hex(3).upper()}"
    invoice = store.insert_row(
        "invoices",
        {
            "hospital_id": user.hospital_id,
            "invoice_number": inv_num,
            "patient_id": patient["id"],
            "admission_id": admission["id"],
            "status": "RUNNING",
            "subtotal_inr": daily_rate,
            "tax_inr": 0.0,
            "total_inr": daily_rate,
            "paid_inr": 0.0,
        },
    )
    store.insert_row(
        "invoice_items",
        {
            "hospital_id": user.hospital_id,
            "invoice_id": invoice["id"],
            "category": "ROOM",
            "description": f"Room charge — {ward['name']} / Bed {bed['bed_number']} (Admission day 1)",
            "quantity": 1,
            "unit_price_inr": daily_rate,
            "amount_inr": daily_rate,
            "source_event_type": "AdmissionCreated",
            "source_event_id": admission["id"],
            "idempotency_key": f"room_init:{admission['id']}",
        },
    )

    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="AdmissionCreated",
        entity_id=admission["id"],
        summary=f"Admitted {patient.get('synthetic_display_name', 'Patient')} to {ward['name']} Bed {bed['bed_number']} ({adm_code})",
        payload={"bed_id": bed["id"], "ward_id": ward["id"], "invoice_id": invoice["id"]},
        idempotency_key=f"AdmissionCreated:{admission['id']}",
    )
    store.create_alert(
        hospital_id=user.hospital_id,
        target_roles=["nurse", "billing", "administrator"],
        severity="info",
        alert_type="BedAllocated",
        title=f"Patient Admitted: {adm_code}",
        message=f"{patient.get('synthetic_display_name', 'Patient')} assigned to {ward['name']} • Bed {bed['bed_number']}. Running invoice {inv_num} started.",
        patient_id=patient["id"],
        entity_id=admission["id"],
    )
    return {**admission, "invoice_id": invoice["id"], "invoice_number": inv_num}


# ---------------- WORKFLOW 3: Nurse Logs Vitals ----------------
def workflow_record_vitals(
    store: HmsSupabaseStore,
    user: UserContext,
    payload: RecordVitalsRequest,
) -> dict:
    patient = store.get_row("patients", user.hospital_id, payload.patient_id)
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found.")

    breached, summary = _evaluate_vitals_thresholds(payload)
    vital = store.insert_row(
        "vitals",
        {
            "hospital_id": user.hospital_id,
            "patient_id": patient["id"],
            "admission_id": payload.admission_id,
            "bp_systolic": payload.bp_systolic,
            "bp_diastolic": payload.bp_diastolic,
            "temperature_c": payload.temperature_c,
            "spo2": payload.spo2,
            "pulse_bpm": payload.pulse_bpm,
            "respiratory_rate": payload.respiratory_rate,
            "height_cm": payload.height_cm,
            "weight_kg": payload.weight_kg,
            "threshold_breached": breached,
            "alert_summary": summary,
            "observed_at": payload.observed_at or utc_now_iso(),
            "entered_by": user.user_id,
            "entered_by_name": user.name,
        },
    )

    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="VitalRecorded",
        entity_id=vital["id"],
        summary=f"Recorded vitals for {patient.get('synthetic_display_name', 'Patient')}" + (" [Threshold Alert]" if breached else ""),
        payload={"patient_id": patient["id"], "threshold_breached": breached},
        idempotency_key=f"VitalRecorded:{vital['id']}",
    )
    if breached and summary:
        store.create_alert(
            hospital_id=user.hospital_id,
            target_roles=["clinician", "administrator", "nurse"],
            severity="critical",
            alert_type="VitalThresholdAlertCreated",
            title=f"Vital Threshold Alert — {patient.get('synthetic_display_name', 'Patient')}",
            message=summary,
            patient_id=patient["id"],
            entity_id=vital["id"],
        )
    return vital


# ---------------- WORKFLOW 4: Clinician Writes E-Prescription ----------------
def workflow_create_prescription(
    store: HmsSupabaseStore,
    user: UserContext,
    payload: CreatePrescriptionRequest,
) -> dict:
    if payload.idempotency_key:
        existing = store.find_by_idempotency("prescriptions", user.hospital_id, payload.idempotency_key)
        if existing:
            return existing

    patient = store.get_row("patients", user.hospital_id, payload.patient_id)
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found.")

    rx_code = f"RX-{secrets.token_hex(3).upper()}"
    rx = store.insert_row(
        "prescriptions",
        {
            "hospital_id": user.hospital_id,
            "prescription_code": rx_code,
            "patient_id": patient["id"],
            "admission_id": payload.admission_id,
            "encounter_id": payload.encounter_id,
            "clinician_id": user.user_id,
            "clinician_name": user.name,
            "status": "PENDING",
            "idempotency_key": payload.idempotency_key,
            "notes": payload.notes.strip(),
        },
    )

    created_items = []
    for item in payload.items:
        p_item = store.insert_row(
            "prescription_items",
            {
                "hospital_id": user.hospital_id,
                "prescription_id": rx["id"],
                "medicine_id": item.medicine_id,
                "medicine_name": item.medicine_name.strip(),
                "dose": item.dose.strip(),
                "route": item.route.strip(),
                "frequency": item.frequency.strip(),
                "duration": item.duration.strip(),
                "quantity_requested": item.quantity_requested,
                "instructions": item.instructions.strip(),
            },
        )
        created_items.append(p_item)
        # Create Nursing MAR row in PENDING_DISPENSE state (never auto-administered!)
        store.insert_row(
            "medication_administration_records",
            {
                "hospital_id": user.hospital_id,
                "patient_id": patient["id"],
                "admission_id": payload.admission_id,
                "prescription_id": rx["id"],
                "prescription_item_id": p_item["id"],
                "medicine_name": item.medicine_name.strip(),
                "dose": item.dose.strip(),
                "route": item.route.strip(),
                "scheduled_at": utc_now_iso(),
                "pharmacy_status": "PENDING_DISPENSE",
                "admin_status": "SCHEDULED",
                "notes": item.instructions.strip(),
            },
        )

    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="PrescriptionCreated",
        entity_id=rx["id"],
        summary=f"Created e-prescription {rx_code} ({len(created_items)} item(s)) for {patient.get('synthetic_display_name', 'Patient')}",
        payload={"prescription_code": rx_code, "patient_id": patient["id"]},
        idempotency_key=f"PrescriptionCreated:{rx['id']}",
    )
    store.create_alert(
        hospital_id=user.hospital_id,
        target_roles=["pharmacy", "nurse", "administrator"],
        severity="info",
        alert_type="PrescriptionCreated",
        title=f"New Prescription: {rx_code}",
        message=f"{len(created_items)} medication order(s) queued for pharmacy fulfillment and nursing MAR.",
        patient_id=patient["id"],
        entity_id=rx["id"],
    )
    return {**rx, "items": created_items}


# ---------------- WORKFLOW 5: Pharmacy Dispenses Medication ----------------
def workflow_dispense_prescription(
    store: HmsSupabaseStore,
    user: UserContext,
    prescription_id: str,
    payload: DispenseRequest,
) -> dict:
    existing_dispense = store.find_by_idempotency("prescriptions_dispensed", user.hospital_id, payload.idempotency_key)
    if existing_dispense:
        return {"dispensed": existing_dispense, "replayed": True}

    rx = store.get_row("prescriptions", user.hospital_id, prescription_id)
    if not rx:
        raise HTTPException(status_code=404, detail="Prescription not found.")
    if rx["status"] == "CANCELLED":
        raise HTTPException(status_code=409, detail="Cannot dispense a cancelled prescription.")

    batch = store.get_row("inventory_batches", user.hospital_id, payload.batch_id)
    if not batch:
        raise HTTPException(status_code=404, detail="Inventory batch not found.")
    medicine = store.get_row("medicines", user.hospital_id, batch["medicine_id"])
    if not medicine:
        raise HTTPException(status_code=404, detail="Medicine master record not found.")

    remaining = store.deduct_batch_atomic(user.hospital_id, batch["id"], payload.quantity)

    unit_price = float(medicine.get("unit_price_inr", 0.0))
    total_cost = round(unit_price * payload.quantity, 2)

    dispensed = store.insert_row(
        "prescriptions_dispensed",
        {
            "hospital_id": user.hospital_id,
            "prescription_id": rx["id"],
            "batch_id": batch["id"],
            "medicine_id": medicine["id"],
            "quantity_dispensed": payload.quantity,
            "unit_price_inr": unit_price,
            "total_cost_inr": total_cost,
            "dispensed_by": user.user_id,
            "dispensed_by_name": user.name,
            "idempotency_key": payload.idempotency_key,
            "dispensed_at": utc_now_iso(),
        },
    )

    store.insert_row(
        "inventory_movements",
        {
            "hospital_id": user.hospital_id,
            "medicine_id": medicine["id"],
            "batch_id": batch["id"],
            "movement_type": "DISPENSE",
            "quantity_delta": -payload.quantity,
            "reference_id": rx["prescription_code"],
            "performed_by": user.user_id,
            "performed_by_name": user.name,
            "idempotency_key": f"mov:{payload.idempotency_key}",
        },
    )

    store.update_row("prescriptions", user.hospital_id, rx["id"], {"status": "DISPENSED"})

    # Update Nursing MAR pharmacy_status -> READY_FOR_ADMINISTRATION (never auto-ADMINISTERED!)
    mar_rows = store.list_rows("medication_administration_records", user.hospital_id, {"prescription_id": rx["id"]})
    for m in mar_rows:
        store.update_row(
            "medication_administration_records",
            user.hospital_id,
            m["id"],
            {"pharmacy_status": "READY_FOR_ADMINISTRATION"},
        )

    # Add drug charge to patient's active RUNNING or PENDING_FINAL invoice
    invs = store.list_rows("invoices", user.hospital_id, {"patient_id": rx["patient_id"]})
    target_inv = next((i for i in invs if i["status"] in ("RUNNING", "PENDING_FINAL")), None)
    if not target_inv:
        target_inv = store.insert_row(
            "invoices",
            {
                "hospital_id": user.hospital_id,
                "invoice_number": f"INV-{secrets.token_hex(3).upper()}",
                "patient_id": rx["patient_id"],
                "admission_id": rx.get("admission_id"),
                "status": "RUNNING",
                "subtotal_inr": 0.0,
                "tax_inr": 0.0,
                "total_inr": 0.0,
                "paid_inr": 0.0,
            },
        )
    charge_idem = f"rx_charge:{payload.idempotency_key}"
    if not store.find_by_idempotency("invoice_items", user.hospital_id, charge_idem):
        store.insert_row(
            "invoice_items",
            {
                "hospital_id": user.hospital_id,
                "invoice_id": target_inv["id"],
                "category": "PHARMACY",
                "description": f"{medicine['name']} x{payload.quantity} ({rx['prescription_code']}, Batch {batch['batch_number']})",
                "quantity": payload.quantity,
                "unit_price_inr": unit_price,
                "amount_inr": total_cost,
                "source_event_type": "PrescriptionDispensed",
                "source_event_id": dispensed["id"],
                "idempotency_key": charge_idem,
            },
        )
        _recalc_invoice_totals(store, user.hospital_id, target_inv["id"])

    # Check low-stock threshold
    all_batches = store.list_rows("inventory_batches", user.hospital_id, {"medicine_id": medicine["id"]})
    total_stock = sum(int(b["quantity_available"]) for b in all_batches)
    threshold = int(medicine.get("reorder_threshold", 20))
    if total_stock <= threshold:
        store.create_alert(
            hospital_id=user.hospital_id,
            target_roles=["administrator", "pharmacy"],
            severity="warning",
            alert_type="InventoryLowStockDetected",
            title=f"Low Stock Alert: {medicine['name']}",
            message=f"Total remaining stock is {total_stock} {medicine.get('unit', 'units')} (reorder threshold: {threshold}).",
            entity_id=medicine["id"],
        )

    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="PrescriptionDispensed",
        entity_id=rx["id"],
        summary=f"Dispensed {payload.quantity}x {medicine['name']} for {rx['prescription_code']} (remaining batch: {remaining})",
        payload={"batch_id": batch["id"], "remaining": remaining, "total_cost_inr": total_cost},
        idempotency_key=f"PrescriptionDispensed:{payload.idempotency_key}",
    )
    store.create_alert(
        hospital_id=user.hospital_id,
        target_roles=["nurse", "billing"],
        severity="info",
        alert_type="PrescriptionDispensed",
        title=f"Medication Ready: {rx['prescription_code']}",
        message=f"{medicine['name']} dispensed and ready for nursing administration. Billing charge INR {total_cost:.2f} posted.",
        patient_id=rx["patient_id"],
        entity_id=rx["id"],
    )
    return {"dispensed": dispensed, "remaining_batch_quantity": remaining, "invoice_id": target_inv["id"], "replayed": False}


def workflow_return_medicine(
    store: HmsSupabaseStore,
    user: UserContext,
    payload: MedicineReturnRequest,
) -> dict:
    existing = store.find_by_idempotency("inventory_movements", user.hospital_id, payload.idempotency_key)
    if existing:
        return existing
    new_qty = store.restock_batch_atomic(user.hospital_id, payload.batch_id, payload.quantity)
    mov = store.insert_row(
        "inventory_movements",
        {
            "hospital_id": user.hospital_id,
            "medicine_id": payload.medicine_id,
            "batch_id": payload.batch_id,
            "movement_type": "RETURN",
            "quantity_delta": payload.quantity,
            "reference_id": payload.reason[:80],
            "performed_by": user.user_id,
            "performed_by_name": user.name,
            "idempotency_key": payload.idempotency_key,
        },
    )
    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="MedicineReturned",
        entity_id=mov["id"],
        summary=f"Returned {payload.quantity} unit(s) to batch {payload.batch_id} (new qty: {new_qty})",
    )
    return {**mov, "new_batch_quantity": new_qty}


# ---------------- WORKFLOW 6: Clinician Approves Discharge & Departure ----------------
def workflow_approve_discharge(
    store: HmsSupabaseStore,
    user: UserContext,
    admission_id: str,
    payload: DischargeApprovalRequest,
) -> dict:
    adm = store.get_row("admissions", user.hospital_id, admission_id)
    if not adm:
        raise HTTPException(status_code=404, detail="Admission not found.")
    if adm["status"] != "ADMITTED":
        raise HTTPException(status_code=409, detail=f"Cannot approve discharge when status is '{adm['status']}'.")

    now = utc_now_iso()
    updated_adm = store.update_row(
        "admissions",
        user.hospital_id,
        adm["id"],
        {
            "status": "DISCHARGE_INITIATED",
            "discharge_approved_at": now,
            "discharge_approved_by": user.user_id,
        },
    )

    existing_summaries = store.list_rows("discharge_summaries", user.hospital_id, {"admission_id": adm["id"]})
    if existing_summaries:
        summary = store.update_row(
            "discharge_summaries",
            user.hospital_id,
            existing_summaries[0]["id"],
            {
                "summary_text": payload.summary_text.strip(),
                "follow_up_instructions": payload.follow_up_instructions.strip(),
                "approved_at": now,
                "clinician_id": user.user_id,
                "clinician_name": user.name,
            },
        )
    else:
        summary = store.insert_row(
            "discharge_summaries",
            {
                "hospital_id": user.hospital_id,
                "admission_id": adm["id"],
                "patient_id": adm["patient_id"],
                "clinician_id": user.user_id,
                "clinician_name": user.name,
                "summary_text": payload.summary_text.strip(),
                "follow_up_instructions": payload.follow_up_instructions.strip(),
                "approved_at": now,
                "released_to_patient": False,
            },
        )

    # Flag patient's running invoice as PENDING_FINAL
    invs = store.list_rows("invoices", user.hospital_id, {"admission_id": adm["id"]})
    for inv in invs:
        if inv["status"] == "RUNNING":
            store.update_row("invoices", user.hospital_id, inv["id"], {"status": "PENDING_FINAL", "finalized_at": now})

    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="DischargeApproved",
        entity_id=adm["id"],
        summary=f"Clinician approved discharge for admission {adm['admission_code']}",
        idempotency_key=f"DischargeApproved:{adm['id']}",
    )
    store.create_alert(
        hospital_id=user.hospital_id,
        target_roles=["billing", "ward_coordinator", "administrator"],
        severity="info",
        alert_type="DischargeApproved",
        title=f"Discharge Initiated: {adm['admission_code']}",
        message="Clinician approved discharge. Billing invoice flagged as Pending Final Invoice; Coordinator can coordinate departure.",
        patient_id=adm["patient_id"],
        entity_id=adm["id"],
    )
    return {"admission": updated_adm, "discharge_summary": summary}


def workflow_record_departure(
    store: HmsSupabaseStore,
    user: UserContext,
    admission_id: str,
) -> dict:
    adm = store.get_row("admissions", user.hospital_id, admission_id)
    if not adm:
        raise HTTPException(status_code=404, detail="Admission not found.")
    if adm["status"] not in ("DISCHARGE_INITIATED", "DISCHARGED"):
        raise HTTPException(status_code=409, detail="Clinician discharge approval is required before recording departure.")

    now = utc_now_iso()
    updated_adm = store.update_row(
        "admissions",
        user.hospital_id,
        adm["id"],
        {"status": "DEPARTED" if adm["status"] == "DISCHARGE_INITIATED" else adm["status"], "departed_at": now},
    )
    # Bed transitions strictly to PENDING_CLEANING (never AVAILABLE directly!)
    store.update_row("beds", user.hospital_id, adm["bed_id"], {"status": "PENDING_CLEANING"})

    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="PatientDepartureRecorded",
        entity_id=adm["id"],
        summary=f"Patient departed for admission {adm['admission_code']}; bed moved to PENDING_CLEANING",
    )
    return updated_adm or {}


def workflow_mark_bed_clean(
    store: HmsSupabaseStore,
    user: UserContext,
    bed_id: str,
) -> dict:
    bed = store.get_row("beds", user.hospital_id, bed_id)
    if not bed:
        raise HTTPException(status_code=404, detail="Bed not found.")
    if bed["status"] not in ("PENDING_CLEANING", "MAINTENANCE"):
        raise HTTPException(status_code=409, detail=f"Bed is '{bed['status']}', not awaiting cleaning.")
    updated = store.update_row(
        "beds",
        user.hospital_id,
        bed_id,
        {"status": "AVAILABLE", "current_patient_id": None, "current_admission_id": None},
    )
    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="BedCleaned",
        entity_id=bed_id,
        summary=f"Bed {bed['bed_number']} marked AVAILABLE after cleaning",
    )
    return updated or {}


# ---------------- WORKFLOW 7: Settle Invoice & Release Discharge Pass ----------------
def workflow_add_invoice_charge(
    store: HmsSupabaseStore,
    user: UserContext,
    invoice_id: str,
    payload: AddInvoiceChargeRequest,
) -> dict:
    existing = store.find_by_idempotency("invoice_items", user.hospital_id, payload.idempotency_key)
    if existing:
        inv = store.get_row("invoices", user.hospital_id, invoice_id)
        return {"item": existing, "invoice": inv, "replayed": True}

    inv = store.get_row("invoices", user.hospital_id, invoice_id)
    if not inv:
        raise HTTPException(status_code=404, detail="Invoice not found.")
    if inv["status"] == "PAID":
        raise HTTPException(status_code=409, detail="Cannot add charges to a settled invoice.")

    amount = round(payload.quantity * payload.unit_price_inr, 2)
    item = store.insert_row(
        "invoice_items",
        {
            "hospital_id": user.hospital_id,
            "invoice_id": invoice_id,
            "category": payload.category,
            "description": payload.description.strip(),
            "quantity": payload.quantity,
            "unit_price_inr": payload.unit_price_inr,
            "amount_inr": amount,
            "source_event_type": "ManualCharge",
            "idempotency_key": payload.idempotency_key,
        },
    )
    updated_inv = _recalc_invoice_totals(store, user.hospital_id, invoice_id)
    return {"item": item, "invoice": updated_inv, "replayed": False}


def workflow_settle_invoice(
    store: HmsSupabaseStore,
    user: UserContext,
    invoice_id: str,
    payload: SettleInvoiceRequest,
) -> dict:
    settings = get_settings()
    if user.role == Role.patient and not settings.payment_gateway_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Online payment gateway is not configured. Please settle at the Hospital Billing desk.",
        )

    existing_pay = store.find_by_idempotency("payment_records", user.hospital_id, payload.idempotency_key)
    if existing_pay:
        inv = store.get_row("invoices", user.hospital_id, invoice_id)
        return {"payment": existing_pay, "invoice": inv, "replayed": True}

    inv = store.get_row("invoices", user.hospital_id, invoice_id)
    if not inv:
        raise HTTPException(status_code=404, detail="Invoice not found.")
    if user.role == Role.patient and inv["patient_id"] != user.linked_patient_id:
        raise HTTPException(status_code=403, detail="Patients can only view or pay their own invoices.")
    if inv["status"] == "PAID":
        raise HTTPException(status_code=409, detail="Invoice is already settled.")

    payment = store.insert_row(
        "payment_records",
        {
            "hospital_id": user.hospital_id,
            "invoice_id": invoice_id,
            "amount_inr": payload.amount_inr,
            "payment_method": payload.payment_method,
            "payment_reference": payload.payment_reference.strip(),
            "verified_server_side": True,
            "recorded_by": user.user_id,
            "recorded_by_name": user.name,
            "idempotency_key": payload.idempotency_key,
        },
    )

    new_paid = round(float(inv.get("paid_inr", 0.0)) + payload.amount_inr, 2)
    total = float(inv.get("total_inr", 0.0))
    now = utc_now_iso()
    updates: dict = {"paid_inr": new_paid}
    settled = False
    if new_paid >= total:
        updates["status"] = "PAID"
        updates["paid_at"] = now
        updates["receipt_number"] = inv.get("receipt_number") or f"RCP-{secrets.token_hex(3).upper()}"
        settled = True

    updated_inv = store.update_row("invoices", user.hospital_id, invoice_id, updates)

    if settled:
        store.emit_event_and_audit(
            hospital_id=user.hospital_id,
            actor_id=user.user_id,
            actor_name=user.name,
            actor_role=user.role.value,
            event_type="InvoiceSettled",
            entity_id=invoice_id,
            summary=f"Invoice {inv['invoice_number']} settled (INR {new_paid:.2f}) • Receipt {updates['receipt_number']}",
            payload={"receipt_number": updates["receipt_number"], "amount_inr": new_paid},
            idempotency_key=f"InvoiceSettled:{invoice_id}",
        )
        store.create_alert(
            hospital_id=user.hospital_id,
            target_roles=["ward_coordinator", "administrator", "billing"],
            severity="info",
            alert_type="InvoiceSettled",
            title=f"Invoice Paid: {inv['invoice_number']}",
            message=f"Receipt {updates['receipt_number']} generated. Final administrative discharge pass eligible.",
            patient_id=inv["patient_id"],
            entity_id=invoice_id,
        )
    return {"payment": payment, "invoice": updated_inv, "replayed": False}


def workflow_release_discharge_pass(
    store: HmsSupabaseStore,
    user: UserContext,
    admission_id: str,
) -> dict:
    adm = store.get_row("admissions", user.hospital_id, admission_id)
    if not adm:
        raise HTTPException(status_code=404, detail="Admission not found.")
    if not adm.get("discharge_approved_at"):
        raise HTTPException(
            status_code=409,
            detail="Clinical discharge approval by an authorized clinician is required first.",
        )
    invs = store.list_rows("invoices", user.hospital_id, {"admission_id": admission_id})
    unpaid = [i for i in invs if i["status"] != "PAID" and float(i.get("total_inr", 0)) > 0]
    if unpaid:
        raise HTTPException(
            status_code=409,
            detail="Final invoice must be settled (PAID) before releasing the final discharge pass.",
        )

    now = utc_now_iso()
    updated_adm = store.update_row(
        "admissions",
        user.hospital_id,
        admission_id,
        {
            "status": "DISCHARGED",
            "discharge_pass_released_at": now,
            "discharge_pass_released_by": user.user_id,
        },
    )
    summaries = store.list_rows("discharge_summaries", user.hospital_id, {"admission_id": admission_id})
    for s in summaries:
        store.update_row("discharge_summaries", user.hospital_id, s["id"], {"released_to_patient": True})

    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="DischargePassReleased",
        entity_id=admission_id,
        summary=f"Released final discharge pass and patient summary for {adm['admission_code']}",
    )
    return updated_adm or {}
