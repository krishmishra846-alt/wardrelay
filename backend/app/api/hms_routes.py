import re
from datetime import datetime, timezone, date
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.auth import get_authenticated_identity, get_current_user
from app.core.hms_permissions import require_hms_permission
from app.models.hms_schemas import (
    AddInvoiceChargeRequest,
    AssignAdmissionRequest,
    BookAppointmentRequest,
    ClarifyPrescriptionRequest,
    CreateAdmissionRequest,
    CreateBatchRequest,
    CreateBedRequest,
    CreateCarePlanRequest,
    CreateDepartmentOrderRequest,
    CreateDepartmentRequest,
    CreateDoctorRequest,
    CreateEncounterRequest,
    CreateMedicineRequest,
    CreateNursingNoteRequest,
    CreateOrderRequest,
    CreatePatientRequest,
    CreatePrescriptionRequest,
    CreateWardRequest,
    DischargeApprovalRequest,
    DispenseRequest,
    LinkPatientRequest,
    MedicineReturnRequest,
    RecordVitalsRequest,
    SettleInvoiceRequest,
    UpdateAppointmentRequest,
    UpdateBedRequest,
    UpdateDepartmentOrderStatusRequest,
    UpdateInsuranceRequest,
    UpdateMARRequest,
    UpdateOrderRequest,
)
from app.models.schemas import AuthIdentity, Role, UserContext
from app.repositories.hms_store import HmsSupabaseStore, get_hms_store, utc_now_iso
from app.services.hms_workflows import (
    workflow_add_invoice_charge,
    workflow_approve_discharge,
    workflow_book_appointment,
    workflow_create_admission,
    workflow_create_prescription,
    workflow_dispense_prescription,
    workflow_mark_bed_clean,
    workflow_record_departure,
    workflow_record_vitals,
    workflow_release_discharge_pass,
    workflow_return_medicine,
    workflow_settle_invoice,
)
from app.services.patient_activation_service import (
    RESEND_LIMIT_PER_HOUR,
    allocate_atomic_uhid,
    count_recent_patient_emails,
    issue_and_send_patient_activation,
    mask_email,
    normalize_email,
    verify_verification_code,
)

hms_router = APIRouter()

DUPLICATE_BED_MESSAGE = "This bed number already exists in this hospital. Please use a different bed number."


def _normalize_bed_number(raw: str) -> str:
    cleaned = re.sub(r"\s+", " ", (raw or "").strip()).upper()
    if not cleaned:
        raise HTTPException(status_code=422, detail="Bed number cannot be empty.")
    if len(cleaned) > 32 or any(ord(ch) < 32 for ch in cleaned):
        raise HTTPException(status_code=422, detail="Invalid bed number format.")
    return cleaned


def _get_hospital_name(store: HmsSupabaseStore, hospital_id: str) -> str:
    try:
        res = store.sb.table("hospitals").select("name").eq("id", hospital_id).limit(1).execute()
        if res.data and res.data[0].get("name"):
            return str(res.data[0]["name"])
    except Exception:
        pass
    return "Your Hospital"


def _is_unique_violation(exc: Exception) -> bool:
    txt = str(exc).lower()
    return "23505" in txt or "duplicate key" in txt or "unique constraint" in txt or "unique index" in txt


def _today_prefix() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _filter_for_patient(rows: list[dict], user: UserContext) -> list[dict]:
    if user.role != Role.patient:
        return rows
    return [r for r in rows if r.get("patient_id") == user.linked_patient_id]


def _ensure_patient_access(user: UserContext, patient_id: str) -> None:
    if user.role == Role.patient and patient_id != user.linked_patient_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Patients can only access their own authorized records.",
        )


# ===================== ROLE DASHBOARDS =====================
@hms_router.get("/dashboard/admin")
def dashboard_admin(
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    require_hms_permission(user, "system_settings_users", "full")
    hid = user.hospital_id
    today = _today_prefix()
    patients = store.list_rows("patients", hid)
    appointments = store.list_rows("appointments", hid)
    admissions = store.list_rows("admissions", hid)
    beds = store.list_rows("beds", hid)
    invoices = store.list_rows("invoices", hid)
    medicines = store.list_rows("medicines", hid)
    batches = store.list_rows("inventory_batches", hid)
    alerts = store.list_rows("hms_alerts", hid, order_by="created_at", desc=True)

    stock_by_med: dict[str, int] = {}
    for b in batches:
        stock_by_med[b["medicine_id"]] = stock_by_med.get(b["medicine_id"], 0) + int(b["quantity_available"])
    low_stock = [m for m in medicines if stock_by_med.get(m["id"], 0) <= int(m.get("reorder_threshold", 20))]

    todays_appts = [a for a in appointments if str(a.get("scheduled_at", "")).startswith(today) and a["status"] != "CANCELLED"]
    active_adms = [a for a in admissions if a["status"] in ("ADMITTED", "DISCHARGE_INITIATED")]
    pending_discharge = [a for a in admissions if a["status"] == "DISCHARGE_INITIATED"]
    available_beds = [b for b in beds if b["status"] == "AVAILABLE"]
    occupied_beds = [b for b in beds if b["status"] == "OCCUPIED"]
    pending_cleaning_beds = [b for b in beds if b["status"] == "PENDING_CLEANING"]
    paid_invoices = [i for i in invoices if i["status"] == "PAID"]
    pending_invoices = [i for i in invoices if i["status"] in ("RUNNING", "PENDING_FINAL")]
    daily_revenue = round(
        sum(float(i.get("paid_inr", 0)) for i in paid_invoices if str(i.get("paid_at", "")).startswith(today)),
        2,
    )
    total_revenue = round(sum(float(i.get("paid_inr", 0)) for i in paid_invoices), 2)

    return {
        "kpis": {
            "total_patients": len(patients),
            "todays_appointments": len(todays_appts),
            "active_admissions": len(active_adms),
            "available_beds": len(available_beds),
            "occupied_beds": len(occupied_beds),
            "pending_cleaning_beds": len(pending_cleaning_beds),
            "pending_discharges": len(pending_discharge),
            "daily_revenue_inr": daily_revenue,
            "total_revenue_inr": total_revenue,
            "pending_invoices": len(pending_invoices),
            "low_stock_count": len(low_stock),
        },
        "recent_alerts": alerts[:10],
        "low_stock_medicines": [{**m, "total_stock": stock_by_med.get(m["id"], 0)} for m in low_stock[:10]],
        "recent_admissions": active_adms[:8],
        "recent_appointments": todays_appts[:8],
    }


@hms_router.get("/dashboard/coordinator")
def dashboard_coordinator(
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    require_hms_permission(user, "bed_admission_mgmt", "full")
    hid = user.hospital_id
    wards = store.list_rows("wards", hid)
    beds = store.list_rows("beds", hid)
    admissions = store.list_rows("admissions", hid)
    appointments = store.list_rows("appointments", hid)
    alerts = [a for a in store.list_rows("hms_alerts", hid) if "ward_coordinator" in (a.get("target_roles") or [])]

    return {
        "kpis": {
            "active_admissions": sum(1 for a in admissions if a["status"] in ("ADMITTED", "DISCHARGE_INITIATED")),
            "available_beds": sum(1 for b in beds if b["status"] == "AVAILABLE"),
            "occupied_beds": sum(1 for b in beds if b["status"] == "OCCUPIED"),
            "pending_cleaning": sum(1 for b in beds if b["status"] == "PENDING_CLEANING"),
            "pending_discharges": sum(1 for a in admissions if a["status"] == "DISCHARGE_INITIATED"),
            "scheduled_appointments": sum(1 for a in appointments if a["status"] == "SCHEDULED"),
        },
        "wards": wards,
        "beds": beds,
        "admissions": admissions[:20],
        "alerts": alerts[:10],
    }


@hms_router.get("/dashboard/nurse")
def dashboard_nurse(
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    require_hms_permission(user, "vitals_care_plans", "full")
    hid = user.hospital_id
    admissions = [a for a in store.list_rows("admissions", hid) if a["status"] in ("ADMITTED", "DISCHARGE_INITIATED")]
    mar = store.list_rows("medication_administration_records", hid)
    vitals = store.list_rows("vitals", hid, order_by="observed_at", desc=True)
    alerts = [a for a in store.list_rows("hms_alerts", hid) if "nurse" in (a.get("target_roles") or [])]

    return {
        "kpis": {
            "active_patients": len(admissions),
            "pending_dispense_meds": sum(1 for m in mar if m["pharmacy_status"] == "PENDING_DISPENSE"),
            "ready_to_administer": sum(1 for m in mar if m["pharmacy_status"] == "READY_FOR_ADMINISTRATION" and m["admin_status"] == "SCHEDULED"),
            "threshold_alerts": sum(1 for v in vitals if v.get("threshold_breached")),
        },
        "admissions": admissions[:20],
        "ready_mar": [m for m in mar if m["admin_status"] == "SCHEDULED"][:15],
        "recent_vitals": vitals[:10],
        "alerts": alerts[:10],
    }


@hms_router.get("/dashboard/clinician")
def dashboard_clinician(
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    require_hms_permission(user, "clinical_notes_diagnosis", "full")
    hid = user.hospital_id
    today = _today_prefix()
    appointments = store.list_rows("appointments", hid)
    todays_queue = [a for a in appointments if str(a.get("scheduled_at", "")).startswith(today) and a["status"] != "CANCELLED"]
    admissions = [a for a in store.list_rows("admissions", hid) if a["status"] in ("ADMITTED", "DISCHARGE_INITIATED")]
    vitals = store.list_rows("vitals", hid, order_by="observed_at", desc=True)
    orders = store.list_rows("lab_radiology_orders", hid)
    prescriptions = store.list_rows("prescriptions", hid)
    alerts = [a for a in store.list_rows("hms_alerts", hid) if "clinician" in (a.get("target_roles") or [])]

    return {
        "kpis": {
            "todays_opd_queue": len(todays_queue),
            "admitted_patients": len(admissions),
            "vital_alerts": sum(1 for a in alerts if a["alert_type"] == "VitalThresholdAlertCreated" and not a.get("acknowledged_at")),
            "pending_orders": sum(1 for o in orders if o["status"] in ("ORDERED", "IN_PROGRESS")),
            "pending_prescriptions": sum(1 for p in prescriptions if p["status"] == "PENDING"),
            "discharge_initiated": sum(1 for a in admissions if a["status"] == "DISCHARGE_INITIATED"),
        },
        "opd_queue": todays_queue[:20],
        "admissions": admissions[:15],
        "recent_vitals": vitals[:10],
        "alerts": alerts[:10],
    }


@hms_router.get("/dashboard/pharmacy")
def dashboard_pharmacy(
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    require_hms_permission(user, "pharmacy_inventory", "full")
    hid = user.hospital_id
    prescriptions = store.list_rows("prescriptions", hid)
    medicines = store.list_rows("medicines", hid)
    batches = store.list_rows("inventory_batches", hid)
    dispensed = store.list_rows("prescriptions_dispensed", hid, order_by="dispensed_at", desc=True)
    today_str = date.today().isoformat()

    stock_by_med: dict[str, int] = {}
    for b in batches:
        stock_by_med[b["medicine_id"]] = stock_by_med.get(b["medicine_id"], 0) + int(b["quantity_available"])
    low_stock = [m for m in medicines if stock_by_med.get(m["id"], 0) <= int(m.get("reorder_threshold", 20))]
    expiring = [b for b in batches if b.get("expiry_date") and str(b["expiry_date"]) <= f"{date.today().year}-{date.today().month:02d}-28"]

    return {
        "kpis": {
            "pending_prescriptions": sum(1 for p in prescriptions if p["status"] == "PENDING"),
            "dispensed_count": len(dispensed),
            "total_medicines": len(medicines),
            "low_stock_count": len(low_stock),
            "expiring_batches": sum(1 for b in batches if b.get("expiry_date") and str(b["expiry_date"]) < today_str),
        },
        "pending_queue": [p for p in prescriptions if p["status"] == "PENDING"][:20],
        "low_stock_medicines": [{**m, "total_stock": stock_by_med.get(m["id"], 0)} for m in low_stock[:10]],
        "recent_dispensed": dispensed[:10],
        "expiring_soon": expiring[:10],
    }


@hms_router.get("/dashboard/billing")
def dashboard_billing(
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    require_hms_permission(user, "invoices_insurance", "full")
    hid = user.hospital_id
    today = _today_prefix()
    invoices = store.list_rows("invoices", hid)
    payments = store.list_rows("payment_records", hid)

    paid_invs = [i for i in invoices if i["status"] == "PAID"]
    pending_final = [i for i in invoices if i["status"] == "PENDING_FINAL"]
    running = [i for i in invoices if i["status"] == "RUNNING"]
    daily_collection = round(
        sum(float(p.get("amount_inr", 0)) for p in payments if str(p.get("created_at", "")).startswith(today)),
        2,
    )
    outstanding = round(
        sum(max(0.0, float(i.get("total_inr", 0)) - float(i.get("paid_inr", 0))) for i in invoices if i["status"] != "PAID" and i["status"] != "VOID"),
        2,
    )

    return {
        "kpis": {
            "daily_collection_inr": daily_collection,
            "outstanding_balance_inr": outstanding,
            "running_invoices": len(running),
            "pending_final_invoices": len(pending_final),
            "settled_invoices": len(paid_invs),
        },
        "pending_final": pending_final[:15],
        "running": running[:15],
        "recent_payments": payments[:15],
    }


@hms_router.get("/dashboard/patient")
def dashboard_patient(
    identity: AuthIdentity = Depends(get_authenticated_identity),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    if identity.role != Role.patient or not identity.linked_patient_id or not identity.hospital_id:
        return {"linked": False, "patient": None}
    hid = identity.hospital_id
    pid = identity.linked_patient_id
    patient = store.get_row("patients", hid, pid)
    appointments = store.list_rows("appointments", hid, {"patient_id": pid})
    admissions = store.list_rows("admissions", hid, {"patient_id": pid})
    vitals = store.list_rows("vitals", hid, {"patient_id": pid}, order_by="observed_at", desc=True)
    prescriptions = store.list_rows("prescriptions", hid, {"patient_id": pid})
    orders = store.list_rows("lab_radiology_orders", hid, {"patient_id": pid})
    invoices = store.list_rows("invoices", hid, {"patient_id": pid})
    summaries = [s for s in store.list_rows("discharge_summaries", hid, {"patient_id": pid}) if s.get("released_to_patient")]
    return {
        "linked": True,
        "patient": patient,
        "appointments": appointments[:10],
        "admissions": admissions[:5],
        "latest_vitals": vitals[:10],
        "prescriptions": prescriptions[:10],
        "reports": [o for o in orders if o["status"] == "COMPLETED"][:10],
        "invoices": invoices[:10],
        "discharge_summaries": summaries[:5],
    }


# ===================== PATIENTS & SECURE LINKING =====================
@hms_router.get("/patients")
def list_patients(
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    if user.role == Role.patient:
        p = store.get_row("patients", user.hospital_id, user.linked_patient_id or "")
        return [p] if p else []
    rows = store.list_rows("patients", user.hospital_id)
    latest_email: dict[str, dict] = {}
    try:
        outbox_res = (
            store.sb.table("invitation_email_outbox")
            .select("patient_id, status, sent_at, created_at, last_error_message")
            .eq("hospital_id", user.hospital_id)
            .eq("kind", "patient_activation")
            .order("created_at", desc=True)
            .execute()
        )
        for o in list(outbox_res.data or []):
            pid = o.get("patient_id")
            if pid and pid not in latest_email:
                latest_email[str(pid)] = o
    except Exception:
        pass
    enriched = []
    for r in rows:
        meta = latest_email.get(str(r["id"]))
        raw_email = r.get("email") or ""
        safe_row = {k: v for k, v in r.items() if k != "link_verification_code"}
        enriched.append(
            {
                **safe_row,
                "masked_email": mask_email(raw_email) if raw_email else "",
                "activation_email_status": meta.get("status") if meta else "NONE",
                "activation_sent_at": meta.get("sent_at") if meta else None,
                "activation_error": meta.get("last_error_message") if meta else None,
            }
        )
    return enriched


@hms_router.post("/patients", status_code=status.HTTP_201_CREATED)
def create_patient(
    payload: CreatePatientRequest,
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    if user.role not in (Role.administrator, Role.ward_coordinator, Role.clinician):
        raise HTTPException(status_code=403, detail="Only Administrator, Coordinator, or Clinician can register patients.")
    try:
        email = normalize_email(payload.email)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    # Prevent duplicate patient email within the same hospital
    existing_patients = store.list_rows("patients", user.hospital_id)
    for ep in existing_patients:
        if (ep.get("email") or "").strip().lower() == email:
            raise HTTPException(
                status_code=409,
                detail="A patient with this email address is already registered in this hospital.",
            )

    # Atomically generate unique UHID on the backend (never trust client UHID)
    uhid = allocate_atomic_uhid(store.sb, user.hospital_id)
    row = None
    for _attempt in range(3):
        try:
            row = store.insert_row(
                "patients",
                {
                    "hospital_id": user.hospital_id,
                    "synthetic_display_name": payload.display_name.strip(),
                    "synthetic_patient_code": uhid,
                    "uhid": uhid,
                    "date_of_birth": payload.date_of_birth or None,
                    "gender": payload.gender or None,
                    "phone": payload.phone or None,
                    "email": email,
                    "blood_group": payload.blood_group or None,
                    "emergency_contact": payload.emergency_contact or None,
                    "link_verification_code": None,
                },
            )
            break
        except Exception as exc:
            if _is_unique_violation(exc):
                if "email" in str(exc).lower():
                    raise HTTPException(
                        status_code=409,
                        detail="A patient with this email address is already registered in this hospital.",
                    )
                uhid = allocate_atomic_uhid(store.sb, user.hospital_id)
                continue
            raise
    if not row:
        raise HTTPException(status_code=409, detail="Could not allocate a unique UHID. Please retry.")

    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="PatientRegistered",
        entity_id=row["id"],
        summary=f"Registered patient {payload.display_name.strip()} ({uhid})",
    )

    hosp_name = _get_hospital_name(store, user.hospital_id)
    activation_email = issue_and_send_patient_activation(
        store,
        hospital_id=user.hospital_id,
        hospital_name=hosp_name,
        patient=row,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
    )
    safe_row = {k: v for k, v in row.items() if k != "link_verification_code"}
    return {
        **safe_row,
        "masked_email": activation_email["masked_email"],
        "activation_email_status": activation_email["status"],
        "activation_sent_at": activation_email["sent_at"],
        "activation_error": activation_email["error_message"],
        "activation_email": activation_email,
    }


@hms_router.get("/patients/{patient_id}")
def get_patient_chart(
    patient_id: str,
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    _ensure_patient_access(user, patient_id)
    patient = store.get_row("patients", user.hospital_id, patient_id)
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found.")

    can_clinical = user.role in (Role.administrator, Role.nurse, Role.clinician, Role.pharmacy, Role.patient)
    can_vitals = user.role in (Role.administrator, Role.ward_coordinator, Role.nurse, Role.clinician, Role.patient)
    can_rx = user.role in (Role.administrator, Role.nurse, Role.clinician, Role.pharmacy, Role.patient)
    can_billing = user.role in (Role.administrator, Role.billing, Role.pharmacy, Role.patient)
    safe_patient = {k: v for k, v in patient.items() if k != "link_verification_code"}

    return {
        "patient": safe_patient,
        "admissions": store.list_rows("admissions", user.hospital_id, {"patient_id": patient_id}),
        "vitals": store.list_rows("vitals", user.hospital_id, {"patient_id": patient_id}, order_by="observed_at", desc=True) if can_vitals else [],
        "care_plans": store.list_rows("care_plans", user.hospital_id, {"patient_id": patient_id}) if can_vitals else [],
        "nursing_notes": store.list_rows("nursing_notes", user.hospital_id, {"patient_id": patient_id}) if (user.role in (Role.administrator, Role.nurse, Role.clinician)) else [],
        "encounters": store.list_rows("encounters", user.hospital_id, {"patient_id": patient_id}) if can_clinical else [],
        "prescriptions": store.list_rows("prescriptions", user.hospital_id, {"patient_id": patient_id}) if can_rx else [],
        "orders": store.list_rows("lab_radiology_orders", user.hospital_id, {"patient_id": patient_id}) if can_clinical else [],
        "mar": store.list_rows("medication_administration_records", user.hospital_id, {"patient_id": patient_id}) if (user.role in (Role.administrator, Role.nurse, Role.clinician, Role.pharmacy)) else [],
        "invoices": store.list_rows("invoices", user.hospital_id, {"patient_id": patient_id}) if can_billing else [],
    }


def _resend_patient_activation(patient_id: str, user: UserContext, store: HmsSupabaseStore) -> dict:
    if user.role not in (Role.administrator, Role.ward_coordinator):
        raise HTTPException(status_code=403, detail="Only Administrator or Ward Coordinator can resend patient activation emails.")
    patient = store.get_row("patients", user.hospital_id, patient_id)
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found.")
    if patient.get("linked_user_id"):
        raise HTTPException(status_code=409, detail="This patient portal account is already activated and linked.")
    if not (patient.get("email") or "").strip():
        raise HTTPException(status_code=400, detail="No email address is registered for this patient.")
    recent = count_recent_patient_emails(store.sb, user.hospital_id, patient_id, window_minutes=60)
    if recent >= RESEND_LIMIT_PER_HOUR:
        raise HTTPException(
            status_code=429,
            detail="Resend limit reached (5 emails per hour for this patient). Please wait before retrying.",
        )
    hosp_name = _get_hospital_name(store, user.hospital_id)
    return issue_and_send_patient_activation(
        store,
        hospital_id=user.hospital_id,
        hospital_name=hosp_name,
        patient=patient,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
    )


@hms_router.post("/patients/{patient_id}/retry-email")
def retry_patient_activation_email(
    patient_id: str,
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    return _resend_patient_activation(patient_id, user, store)


@hms_router.post("/patients/{patient_id}/generate-link-code")
def generate_patient_link_code(
    patient_id: str,
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    """Issues a fresh hashed code and sends it via Gmail — NEVER returns plaintext code."""
    return _resend_patient_activation(patient_id, user, store)


@hms_router.post("/patient-portal/link")
def link_patient_account(
    payload: LinkPatientRequest,
    identity: AuthIdentity = Depends(get_authenticated_identity),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    if identity.is_demo:
        raise HTTPException(status_code=403, detail="Patient linking is disabled in Judge Demo sessions.")
    uhid_norm = payload.uhid.strip().upper()
    code_input = payload.verification_code.strip().upper()
    patient = store.find_patient_by_uhid(uhid_norm)
    if not patient:
        raise HTTPException(status_code=404, detail="Patient record not found for that UHID.")
    if patient.get("linked_user_id"):
        if patient["linked_user_id"] == identity.user_id:
            return {
                "linked": True,
                "patient_id": patient["id"],
                "hospital_id": patient["hospital_id"],
                "uhid": patient.get("uhid") or uhid_norm,
            }
        raise HTTPException(status_code=409, detail="This patient record is already linked to another account.")

    # Verify authenticated email matches the registered hospital patient email (if present)
    patient_email = (patient.get("email") or "").strip().lower()
    auth_email = (identity.email or "").strip().lower()
    if patient_email and auth_email and patient_email != auth_email:
        raise HTTPException(
            status_code=403,
            detail="Please sign in with the exact email address registered with the hospital.",
        )

    # Prefer hashed challenges table
    challenges: list[dict] = []
    try:
        res = (
            store.sb.table("patient_verification_challenges")
            .select("*")
            .eq("hospital_id", patient["hospital_id"])
            .eq("patient_id", patient["id"])
            .order("created_at", desc=True)
            .execute()
        )
        challenges = list(res.data or [])
    except Exception:
        challenges = []

    if challenges:
        # Prefer the most recent unrevoked challenge so rapid resends within the same second never hit a tie
        active_candidates = [c for c in challenges if not c.get("revoked_at")]
        challenge = active_candidates[0] if active_candidates else challenges[0]
        if challenge.get("consumed_at"):
            raise HTTPException(status_code=409, detail="This verification code has already been used.")
        if challenge.get("revoked_at"):
            raise HTTPException(status_code=403, detail="This verification code is no longer valid. Request a fresh email from reception.")
        expires_raw = challenge.get("expires_at")
        if expires_raw:
            exp_dt = datetime.fromisoformat(str(expires_raw).replace("Z", "+00:00"))
            if exp_dt.tzinfo is None:
                exp_dt = exp_dt.replace(tzinfo=timezone.utc)
            if exp_dt <= datetime.now(timezone.utc):
                raise HTTPException(
                    status_code=410,
                    detail="Verification code has expired. Please ask hospital reception to resend a fresh code.",
                )
        failed = int(challenge.get("failed_attempts") or 0)
        max_att = int(challenge.get("max_attempts") or 5)
        if failed >= max_att:
            raise HTTPException(
                status_code=429,
                detail="Too many incorrect verification attempts. Please ask hospital reception to send a new verification code.",
            )
        if not verify_verification_code(code_input, str(challenge["code_salt"]), str(challenge["code_hash"])):
            new_failed = failed + 1
            store.sb.table("patient_verification_challenges").update(
                {"failed_attempts": new_failed, "last_attempt_at": utc_now_iso()}
            ).eq("id", challenge["id"]).execute()
            remaining = max(0, max_att - new_failed)
            if remaining == 0:
                raise HTTPException(
                    status_code=429,
                    detail="Too many incorrect verification attempts. Please ask hospital reception to send a new verification code.",
                )
            raise HTTPException(
                status_code=403,
                detail=f"Invalid verification code. {remaining} attempt(s) remaining.",
            )
        store.sb.table("patient_verification_challenges").update(
            {"consumed_at": utc_now_iso(), "last_attempt_at": utc_now_iso()}
        ).eq("id", challenge["id"]).execute()
    else:
        # Legacy pre-migration fallback only when no hashed challenge rows exist
        expected_code = (patient.get("link_verification_code") or "").strip().upper()
        if not expected_code or code_input != expected_code:
            raise HTTPException(
                status_code=403,
                detail="Invalid verification code. Check your activation email or ask the hospital desk to resend it.",
            )

    updated = store.update_row_raw(
        "patients",
        patient["hospital_id"],
        patient["id"],
        {
            "linked_user_id": identity.user_id,
            "link_verification_code": None,
            "link_verified_at": utc_now_iso(),
        },
    )
    store.emit_event_and_audit(
        hospital_id=patient["hospital_id"],
        actor_id=identity.user_id,
        actor_name=patient.get("synthetic_display_name") or auth_email or "Patient",
        actor_role=Role.patient.value,
        event_type="PatientPortalActivated",
        entity_id=patient["id"],
        summary=f"Patient portal activated for UHID {uhid_norm}",
    )
    return {
        "linked": True,
        "patient_id": patient["id"],
        "hospital_id": patient["hospital_id"],
        "uhid": updated.get("uhid") if updated else uhid_norm,
    }


# ===================== DEPARTMENTS & DEPARTMENT ORDERS =====================
@hms_router.get("/departments")
def list_departments(
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    if user.role == Role.patient:
        raise HTTPException(status_code=403, detail="Not permitted for patient accounts.")
    dept_rows = store.list_rows("departments", user.hospital_id, order_by="name", desc=False)
    mem_res = (
        store.sb.table("memberships")
        .select("user_id, display_name, email, role, department, status")
        .eq("hospital_id", user.hospital_id)
        .eq("status", "active")
        .execute()
    )
    active_staff = [m for m in list(mem_res.data or []) if m.get("role") != "patient"]
    result = []
    for d in dept_rows:
        dname = str(d["name"])
        staff = [
            {
                "user_id": m["user_id"],
                "display_name": m.get("display_name") or m.get("email") or "Staff",
                "email": m.get("email") or "",
                "role": m.get("role") or "",
                "department": m.get("department") or dname,
            }
            for m in active_staff
            if (m.get("department") or "").strip().lower() == dname.strip().lower()
        ]
        result.append(
            {
                "id": d["id"],
                "name": dname,
                "staff_count": len(staff),
                "staff": staff,
                "created_at": d.get("created_at"),
            }
        )
    return result


@hms_router.post("/departments", status_code=status.HTTP_201_CREATED)
def create_department(
    payload: CreateDepartmentRequest,
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    if user.role != Role.administrator:
        raise HTTPException(status_code=403, detail="Only Administrators can create departments.")
    clean_name = re.sub(r"\s+", " ", payload.name.strip())
    existing = store.list_rows("departments", user.hospital_id)
    for d in existing:
        if str(d.get("name") or "").strip().lower() == clean_name.lower():
            raise HTTPException(status_code=409, detail="This department already exists in your hospital.")
    row = store.insert_row("departments", {"hospital_id": user.hospital_id, "name": clean_name})
    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="DepartmentCreated",
        entity_id=row["id"],
        summary=f"Created department '{clean_name}'",
    )
    return {**row, "staff_count": 0, "staff": []}


@hms_router.get("/departments/staff")
def list_department_staff(
    department: Optional[str] = Query(default=None),
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    if user.role == Role.patient:
        raise HTTPException(status_code=403, detail="Not permitted for patient accounts.")
    mem_res = (
        store.sb.table("memberships")
        .select("user_id, display_name, email, role, department, status")
        .eq("hospital_id", user.hospital_id)
        .eq("status", "active")
        .execute()
    )
    dept_norm = (department or "").strip().lower()
    staff = []
    for m in list(mem_res.data or []):
        if m.get("role") == "patient":
            continue
        if dept_norm and (m.get("department") or "").strip().lower() != dept_norm:
            continue
        staff.append(
            {
                "user_id": m["user_id"],
                "display_name": m.get("display_name") or m.get("email") or "Staff",
                "email": m.get("email") or "",
                "role": m.get("role") or "",
                "department": m.get("department") or "",
            }
        )
    return staff


def _enrich_orders_with_patients(store: HmsSupabaseStore, hospital_id: str, orders: list[dict]) -> list[dict]:
    if not orders:
        return []
    pat_map: dict[str, dict] = {}
    if any(o.get("related_patient_id") for o in orders):
        for p in store.list_rows("patients", hospital_id):
            pat_map[str(p["id"])] = {
                "name": p.get("synthetic_display_name"),
                "uhid": p.get("uhid") or p.get("synthetic_patient_code"),
            }
    out = []
    for o in orders:
        pm = pat_map.get(str(o.get("related_patient_id") or ""))
        out.append(
            {
                **o,
                "related_patient_name": pm["name"] if pm else None,
                "related_patient_uhid": pm["uhid"] if pm else None,
            }
        )
    return out


@hms_router.post("/department-orders", status_code=status.HTTP_201_CREATED)
def create_department_order(
    payload: CreateDepartmentOrderRequest,
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    if user.role not in (Role.administrator, Role.ward_coordinator, Role.clinician):
        raise HTTPException(
            status_code=403,
            detail="Only Administrators, Ward Coordinators, or Clinicians can send department orders.",
        )
    dept_target = payload.recipient_department.strip()
    depts = store.list_rows("departments", user.hospital_id)
    matched_dept = next((d for d in depts if str(d.get("name") or "").strip().lower() == dept_target.lower()), None)
    if not matched_dept:
        raise HTTPException(status_code=400, detail="Selected target department does not exist in this hospital.")

    mem_res = (
        store.sb.table("memberships")
        .select("user_id, display_name, email, role, department, status")
        .eq("hospital_id", user.hospital_id)
        .eq("user_id", payload.recipient_user_id)
        .limit(1)
        .execute()
    )
    if not mem_res.data:
        raise HTTPException(status_code=404, detail="Selected recipient does not belong to this hospital.")
    recipient = mem_res.data[0]
    if recipient.get("status") != "active":
        raise HTTPException(status_code=400, detail="Selected recipient account is not active.")
    if recipient.get("role") == "patient":
        raise HTTPException(status_code=400, detail="Department orders can only be sent to hospital staff.")
    if (recipient.get("department") or "").strip().lower() != matched_dept["name"].strip().lower():
        raise HTTPException(status_code=400, detail="Selected staff member does not belong to the chosen department.")

    if payload.related_patient_id:
        if not store.get_row("patients", user.hospital_id, payload.related_patient_id):
            raise HTTPException(status_code=404, detail="Related patient not found in this hospital.")

    order = store.insert_row(
        "department_orders",
        {
            "hospital_id": user.hospital_id,
            "sender_user_id": user.user_id,
            "sender_name": user.name,
            "sender_role": user.role.value,
            "recipient_user_id": recipient["user_id"],
            "recipient_name": recipient.get("display_name") or recipient.get("email") or "Staff",
            "recipient_role": recipient.get("role") or "",
            "recipient_department": matched_dept["name"],
            "related_patient_id": payload.related_patient_id or None,
            "related_admission_id": payload.related_admission_id or None,
            "subject": payload.subject.strip(),
            "message_body": payload.message_body.strip(),
            "priority": payload.priority,
            "status": "DELIVERED_TO_INBOX",
            "due_at": payload.due_at or None,
        },
    )
    try:
        store.create_alert(
            hospital_id=user.hospital_id,
            target_roles=[str(recipient.get("role") or user.role.value)],
            severity="warning" if payload.priority in ("high", "urgent") else "info",
            alert_type="DepartmentOrderSent",
            title=f"Order for {recipient.get('display_name') or 'Staff'}: {payload.subject.strip()}",
            message=f"From {user.name} ({user.role.value}) to {matched_dept['name']}.",
            patient_id=payload.related_patient_id or None,
            entity_id=order["id"],
        )
    except Exception:
        pass
    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="DepartmentOrderSent",
        entity_id=order["id"],
        summary=f"Sent order '{payload.subject.strip()}' to {recipient.get('display_name') or recipient.get('email')} ({matched_dept['name']})",
    )
    return _enrich_orders_with_patients(store, user.hospital_id, [order])[0]


@hms_router.get("/department-orders/inbox")
def get_department_orders_inbox(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    if user.role == Role.patient:
        raise HTTPException(status_code=403, detail="Patients cannot access staff messages.")
    all_mine = store.list_rows(
        "department_orders",
        user.hospital_id,
        {"recipient_user_id": user.user_id},
    )
    unread_count = sum(1 for o in all_mine if o.get("status") in ("SENT", "DELIVERED_TO_INBOX"))
    filtered = (
        [o for o in all_mine if o.get("status") == status_filter.upper()]
        if status_filter
        else all_mine
    )
    return {
        "orders": _enrich_orders_with_patients(store, user.hospital_id, filtered),
        "unread_count": unread_count,
    }


@hms_router.get("/department-orders/sent")
def get_department_orders_sent(
    scope: str = Query(default="mine", pattern="^(mine|all)$"),
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    if user.role == Role.patient:
        raise HTTPException(status_code=403, detail="Patients cannot access staff messages.")
    if scope == "all" and user.role == Role.administrator:
        rows = store.list_rows("department_orders", user.hospital_id)
    else:
        rows = store.list_rows(
            "department_orders",
            user.hospital_id,
            {"sender_user_id": user.user_id},
        )
    return _enrich_orders_with_patients(store, user.hospital_id, rows)


@hms_router.patch("/department-orders/{order_id}/status")
def update_department_order_status(
    order_id: str,
    payload: UpdateDepartmentOrderStatusRequest,
    user: UserContext = Depends(get_current_user),
    store: HmsSupabaseStore = Depends(get_hms_store),
):
    if user.role == Role.patient:
        raise HTTPException(status_code=403, detail="Patients cannot update staff orders.")
    order = store.get_row("department_orders", user.hospital_id, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Department order not found.")
    next_status = payload.status.upper()
    if order.get("status") in ("COMPLETED", "CANCELLED"):
        raise HTTPException(status_code=409, detail=f"Order is already {order.get('status')}.")

    if next_status == "CANCELLED":
        if order.get("sender_user_id") != user.user_id and user.role != Role.administrator:
            raise HTTPException(status_code=403, detail="Only the sender or an Administrator can cancel this order.")
    else:
        if order.get("recipient_user_id") != user.user_id:
            raise HTTPException(status_code=403, detail="Only the assigned recipient can update this order's progress.")

    now_iso = utc_now_iso()
    updates: dict = {"status": next_status}
    if next_status in ("READ", "ACKNOWLEDGED", "IN_PROGRESS", "COMPLETED") and not order.get("read_at"):
        updates["read_at"] = now_iso
    if next_status in ("ACKNOWLEDGED", "IN_PROGRESS", "COMPLETED") and not order.get("acknowledged_at"):
        updates["acknowledged_at"] = now_iso
    if next_status == "COMPLETED":
        updates["completed_at"] = now_iso

    updated = store.update_row("department_orders", user.hospital_id, order_id, updates)
    if not updated:
        raise HTTPException(status_code=404, detail="Department order not found.")
    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="DepartmentOrderStatusUpdated",
        entity_id=order_id,
        summary=f"Order '{order.get('subject')}' marked {next_status} by {user.name}",
    )
    if next_status in ("ACKNOWLEDGED", "COMPLETED"):
        try:
            store.create_alert(
                hospital_id=user.hospital_id,
                target_roles=[str(order.get("sender_role") or "administrator")],
                severity="info",
                alert_type="DepartmentOrderStatusUpdated",
                title=f"Order {next_status.replace('_', ' ').title()}: {order.get('subject')}",
                message=f"{user.name} ({order.get('recipient_department')}) marked this order {next_status}.",
                patient_id=order.get("related_patient_id") or None,
                entity_id=order_id,
            )
        except Exception:
            pass
    return _enrich_orders_with_patients(store, user.hospital_id, [updated])[0]


# ===================== WARDS & BEDS =====================
@hms_router.get("/wards")
def list_wards(user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "bed_admission_mgmt", "view")
    return store.list_rows("wards", user.hospital_id)


@hms_router.post("/wards", status_code=status.HTTP_201_CREATED)
def create_ward(payload: CreateWardRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "bed_admission_mgmt", "full")
    return store.insert_row(
        "wards",
        {
            "hospital_id": user.hospital_id,
            "name": payload.name.strip(),
            "code": payload.code.strip().upper(),
            "ward_type": payload.ward_type.strip(),
            "floor": payload.floor.strip(),
            "daily_rate_inr": payload.daily_rate_inr,
        },
    )


@hms_router.get("/beds")
def list_beds(ward_id: Optional[str] = Query(default=None), user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "bed_admission_mgmt", "view")
    return store.list_rows("beds", user.hospital_id, {"ward_id": ward_id} if ward_id else None, order_by="bed_number", desc=False)


@hms_router.post("/beds", status_code=status.HTTP_201_CREATED)
def create_bed(payload: CreateBedRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "bed_admission_mgmt", "full")
    ward = store.get_row("wards", user.hospital_id, payload.ward_id)
    if not ward:
        raise HTTPException(status_code=404, detail="Selected ward not found in this hospital.")
    norm_bed = _normalize_bed_number(payload.bed_number)
    display_bed = re.sub(r"\s+", " ", payload.bed_number.strip())
    existing_beds = store.list_rows("beds", user.hospital_id)
    for b in existing_beds:
        existing_norm = re.sub(r"\s+", " ", str(b.get("normalized_bed_number") or b.get("bed_number") or "").strip()).upper()
        if existing_norm == norm_bed:
            raise HTTPException(status_code=409, detail=DUPLICATE_BED_MESSAGE)
    try:
        row = store.insert_row(
            "beds",
            {
                "hospital_id": user.hospital_id,
                "ward_id": payload.ward_id,
                "bed_number": display_bed,
                "normalized_bed_number": norm_bed,
                "status": "AVAILABLE",
            },
        )
    except Exception as exc:
        if _is_unique_violation(exc):
            raise HTTPException(status_code=409, detail=DUPLICATE_BED_MESSAGE)
        if "normalized_bed_number" in str(exc).lower():
            try:
                row = store.insert_row(
                    "beds",
                    {
                        "hospital_id": user.hospital_id,
                        "ward_id": payload.ward_id,
                        "bed_number": display_bed,
                        "status": "AVAILABLE",
                    },
                )
            except Exception as inner_exc:
                if _is_unique_violation(inner_exc):
                    raise HTTPException(status_code=409, detail=DUPLICATE_BED_MESSAGE)
                raise
        else:
            raise
    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="BedCreated",
        entity_id=row["id"],
        summary=f"Created bed '{display_bed}' in ward {ward.get('name')}",
    )
    return row


@hms_router.patch("/beds/{bed_id}")
def update_bed(bed_id: str, payload: UpdateBedRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "bed_admission_mgmt", "full")
    bed = store.get_row("beds", user.hospital_id, bed_id)
    if not bed:
        raise HTTPException(status_code=404, detail="Bed not found.")
    updates: dict = {}
    if payload.ward_id is not None:
        if not store.get_row("wards", user.hospital_id, payload.ward_id):
            raise HTTPException(status_code=404, detail="Selected ward not found in this hospital.")
        updates["ward_id"] = payload.ward_id
    if payload.status is not None:
        updates["status"] = payload.status
    if payload.bed_number is not None:
        norm_bed = _normalize_bed_number(payload.bed_number)
        display_bed = re.sub(r"\s+", " ", payload.bed_number.strip())
        existing_beds = store.list_rows("beds", user.hospital_id)
        for b in existing_beds:
            if str(b.get("id")) == str(bed_id):
                continue
            existing_norm = re.sub(r"\s+", " ", str(b.get("normalized_bed_number") or b.get("bed_number") or "").strip()).upper()
            if existing_norm == norm_bed:
                raise HTTPException(status_code=409, detail=DUPLICATE_BED_MESSAGE)
        updates["bed_number"] = display_bed
        updates["normalized_bed_number"] = norm_bed
    if not updates:
        return bed
    try:
        updated = store.update_row("beds", user.hospital_id, bed_id, updates)
    except Exception as exc:
        if _is_unique_violation(exc):
            raise HTTPException(status_code=409, detail=DUPLICATE_BED_MESSAGE)
        if "normalized_bed_number" in str(exc).lower():
            updates.pop("normalized_bed_number", None)
            try:
                updated = store.update_row("beds", user.hospital_id, bed_id, updates)
            except Exception as inner_exc:
                if _is_unique_violation(inner_exc):
                    raise HTTPException(status_code=409, detail=DUPLICATE_BED_MESSAGE)
                raise
        else:
            raise
    if not updated:
        raise HTTPException(status_code=404, detail="Bed not found.")
    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="BedUpdated",
        entity_id=bed_id,
        summary=f"Updated bed '{updated.get('bed_number')}'",
    )
    return updated


@hms_router.post("/beds/{bed_id}/mark-clean")
def mark_bed_clean(bed_id: str, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "bed_admission_mgmt", "full")
    return workflow_mark_bed_clean(store, user, bed_id)


# ===================== DOCTORS & APPOINTMENTS =====================
@hms_router.get("/doctors")
def list_doctors(user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    return store.list_rows("doctors", user.hospital_id)


@hms_router.post("/doctors", status_code=status.HTTP_201_CREATED)
def create_doctor(payload: CreateDoctorRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "system_settings_users", "full")
    return store.insert_row(
        "doctors",
        {
            "hospital_id": user.hospital_id,
            "user_id": payload.user_id,
            "full_name": payload.full_name.strip(),
            "department": payload.department.strip(),
            "specialty": payload.specialty.strip(),
            "consultation_fee_inr": payload.consultation_fee_inr,
        },
    )


@hms_router.get("/appointments")
def list_appointments(user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "appointments", "view")
    return _filter_for_patient(store.list_rows("appointments", user.hospital_id, order_by="scheduled_at", desc=False), user)


@hms_router.post("/appointments", status_code=status.HTTP_201_CREATED)
def book_appointment(payload: BookAppointmentRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "appointments", "book")
    return workflow_book_appointment(store, user, payload)


@hms_router.patch("/appointments/{appointment_id}")
def update_appointment(appointment_id: str, payload: UpdateAppointmentRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    if user.role == Role.patient:
        appt = store.get_row("appointments", user.hospital_id, appointment_id)
        if not appt or appt["patient_id"] != user.linked_patient_id:
            raise HTTPException(status_code=403, detail="Unauthorized appointment access.")
        if payload.status != "CANCELLED":
            raise HTTPException(status_code=403, detail="Patients may only cancel their own appointments.")
    elif user.role not in (Role.administrator, Role.ward_coordinator, Role.clinician):
        raise HTTPException(status_code=403, detail="Not permitted to update appointment status.")
    updated = store.update_row("appointments", user.hospital_id, appointment_id, {"status": payload.status})
    if not updated:
        raise HTTPException(status_code=404, detail="Appointment not found.")
    return updated


# ===================== ADMISSIONS & DISCHARGE =====================
@hms_router.get("/admissions")
def list_admissions(user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    if user.role == Role.patient:
        return _filter_for_patient(store.list_rows("admissions", user.hospital_id), user)
    require_hms_permission(user, "bed_admission_mgmt", "view")
    return store.list_rows("admissions", user.hospital_id)


@hms_router.post("/admissions", status_code=status.HTTP_201_CREATED)
def create_admission(payload: CreateAdmissionRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "bed_admission_mgmt", "full")
    return workflow_create_admission(store, user, payload)


@hms_router.patch("/admissions/{admission_id}/assign")
def assign_admission(admission_id: str, payload: AssignAdmissionRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "bed_admission_mgmt", "full")
    updates = {}
    if payload.assigned_nurse_id is not None:
        updates["assigned_nurse_id"] = payload.assigned_nurse_id
    if payload.attending_clinician_id is not None:
        updates["attending_clinician_id"] = payload.attending_clinician_id
    updated = store.update_row("admissions", user.hospital_id, admission_id, updates)
    if not updated:
        raise HTTPException(status_code=404, detail="Admission not found.")
    return updated


@hms_router.post("/admissions/{admission_id}/approve-discharge")
def approve_discharge(admission_id: str, payload: DischargeApprovalRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    if user.role != Role.clinician:
        raise HTTPException(status_code=403, detail="Only an authorized Clinician may approve clinical discharge.")
    return workflow_approve_discharge(store, user, admission_id, payload)


@hms_router.post("/admissions/{admission_id}/record-departure")
def record_departure(admission_id: str, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    if user.role not in (Role.administrator, Role.ward_coordinator, Role.nurse):
        raise HTTPException(status_code=403, detail="Not permitted to record patient departure.")
    return workflow_record_departure(store, user, admission_id)


@hms_router.post("/admissions/{admission_id}/release-discharge-pass")
def release_discharge_pass(admission_id: str, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "bed_admission_mgmt", "full")
    return workflow_release_discharge_pass(store, user, admission_id)


# ===================== NURSING: VITALS, CARE PLANS, NOTES, MAR =====================
@hms_router.get("/vitals")
def list_vitals(patient_id: Optional[str] = Query(default=None), user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "vitals_care_plans", "view")
    if user.role == Role.patient:
        patient_id = user.linked_patient_id
    return _filter_for_patient(store.list_rows("vitals", user.hospital_id, {"patient_id": patient_id} if patient_id else None, order_by="observed_at", desc=True), user)


@hms_router.post("/vitals", status_code=status.HTTP_201_CREATED)
def record_vitals(payload: RecordVitalsRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "vitals_care_plans", "full")
    return workflow_record_vitals(store, user, payload)


@hms_router.get("/care-plans")
def list_care_plans(patient_id: Optional[str] = Query(default=None), user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "vitals_care_plans", "view")
    if user.role == Role.patient:
        patient_id = user.linked_patient_id
    return _filter_for_patient(store.list_rows("care_plans", user.hospital_id, {"patient_id": patient_id} if patient_id else None), user)


@hms_router.post("/care-plans", status_code=status.HTTP_201_CREATED)
def create_care_plan(payload: CreateCarePlanRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "vitals_care_plans", "full")
    return store.insert_row(
        "care_plans",
        {
            "hospital_id": user.hospital_id,
            "patient_id": payload.patient_id,
            "admission_id": payload.admission_id,
            "title": payload.title.strip(),
            "goals": payload.goals.strip(),
            "interventions": payload.interventions.strip(),
            "created_by": user.user_id,
            "created_by_name": user.name,
        },
    )


@hms_router.get("/nursing-notes")
def list_nursing_notes(patient_id: Optional[str] = Query(default=None), user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    if user.role not in (Role.administrator, Role.nurse, Role.clinician):
        raise HTTPException(status_code=403, detail="Not permitted to view nursing notes.")
    return store.list_rows("nursing_notes", user.hospital_id, {"patient_id": patient_id} if patient_id else None)


@hms_router.post("/nursing-notes", status_code=status.HTTP_201_CREATED)
def create_nursing_note(payload: CreateNursingNoteRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    if user.role not in (Role.nurse, Role.clinician):
        raise HTTPException(status_code=403, detail="Only Nurse or Clinician may author nursing notes.")
    return store.insert_row(
        "nursing_notes",
        {
            "hospital_id": user.hospital_id,
            "patient_id": payload.patient_id,
            "admission_id": payload.admission_id,
            "note": payload.note.strip(),
            "shift": payload.shift,
            "created_by": user.user_id,
            "created_by_name": user.name,
        },
    )


@hms_router.get("/mar")
def list_mar(patient_id: Optional[str] = Query(default=None), user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "e_prescriptions", "view")
    if user.role == Role.patient:
        patient_id = user.linked_patient_id
    return _filter_for_patient(store.list_rows("medication_administration_records", user.hospital_id, {"patient_id": patient_id} if patient_id else None), user)


@hms_router.patch("/mar/{mar_id}")
def update_mar(mar_id: str, payload: UpdateMARRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    if user.role != Role.nurse:
        raise HTTPException(status_code=403, detail="Only authorized Nurses may record medication administration.")
    mar = store.get_row("medication_administration_records", user.hospital_id, mar_id)
    if not mar:
        raise HTTPException(status_code=404, detail="MAR entry not found.")
    updates = {
        "admin_status": payload.admin_status,
        "notes": payload.notes.strip(),
        "administered_by": user.user_id,
        "administered_by_name": user.name,
        "administered_at": utc_now_iso(),
    }
    updated = store.update_row("medication_administration_records", user.hospital_id, mar_id, updates)
    store.emit_event_and_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="MedicationAdministered",
        entity_id=mar_id,
        summary=f"MAR updated to {payload.admin_status} for {mar['medicine_name']}",
    )
    return updated


# ===================== CLINICAL: ENCOUNTERS, ORDERS, PRESCRIPTIONS, SUMMARIES =====================
@hms_router.get("/encounters")
def list_encounters(patient_id: Optional[str] = Query(default=None), user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "clinical_notes_diagnosis", "view")
    if user.role == Role.patient:
        patient_id = user.linked_patient_id
    return _filter_for_patient(store.list_rows("encounters", user.hospital_id, {"patient_id": patient_id} if patient_id else None), user)


@hms_router.post("/encounters", status_code=status.HTTP_201_CREATED)
def create_encounter(payload: CreateEncounterRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "clinical_notes_diagnosis", "full")
    row = store.insert_row(
        "encounters",
        {
            "hospital_id": user.hospital_id,
            "patient_id": payload.patient_id,
            "admission_id": payload.admission_id,
            "appointment_id": payload.appointment_id,
            "clinician_id": user.user_id,
            "clinician_name": user.name,
            "chief_complaint": payload.chief_complaint.strip(),
            "clinical_notes": payload.clinical_notes.strip(),
            "diagnosis_code": payload.diagnosis_code,
            "diagnosis_label": payload.diagnosis_label,
            "signed_at": utc_now_iso() if payload.sign else None,
        },
    )
    if payload.appointment_id:
        store.update_row("appointments", user.hospital_id, payload.appointment_id, {"status": "COMPLETED" if payload.sign else "IN_CONSULTATION"})
    return row


@hms_router.get("/orders")
def list_orders(order_type: Optional[str] = Query(default=None), user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "clinical_notes_diagnosis", "view")
    filters = {"order_type": order_type} if order_type else {}
    if user.role == Role.patient:
        filters["patient_id"] = user.linked_patient_id
    return _filter_for_patient(store.list_rows("lab_radiology_orders", user.hospital_id, filters), user)


@hms_router.post("/orders", status_code=status.HTTP_201_CREATED)
def create_order(payload: CreateOrderRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "clinical_notes_diagnosis", "full")
    return store.insert_row(
        "lab_radiology_orders",
        {
            "hospital_id": user.hospital_id,
            "patient_id": payload.patient_id,
            "admission_id": payload.admission_id,
            "encounter_id": payload.encounter_id,
            "order_type": payload.order_type,
            "test_name": payload.test_name.strip(),
            "priority": payload.priority,
            "ordered_by": user.user_id,
            "ordered_by_name": user.name,
        },
    )


@hms_router.patch("/orders/{order_id}")
def update_order(order_id: str, payload: UpdateOrderRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "clinical_notes_diagnosis", "full")
    updated = store.update_row(
        "lab_radiology_orders",
        user.hospital_id,
        order_id,
        {
            "status": payload.status,
            "result_summary": payload.result_summary,
            "report_url": payload.report_url,
        },
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Order not found.")
    return updated


@hms_router.get("/prescriptions")
def list_prescriptions(patient_id: Optional[str] = Query(default=None), user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "e_prescriptions", "view")
    if user.role == Role.patient:
        patient_id = user.linked_patient_id
    rxs = _filter_for_patient(store.list_rows("prescriptions", user.hospital_id, {"patient_id": patient_id} if patient_id else None), user)
    items = store.list_rows("prescription_items", user.hospital_id, order_by="id", desc=False)
    items_by_rx: dict[str, list[dict]] = {}
    for it in items:
        items_by_rx.setdefault(it["prescription_id"], []).append(it)
    return [{**rx, "items": items_by_rx.get(rx["id"], [])} for rx in rxs]


@hms_router.post("/prescriptions", status_code=status.HTTP_201_CREATED)
def create_prescription(payload: CreatePrescriptionRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "e_prescriptions", "create")
    return workflow_create_prescription(store, user, payload)


@hms_router.post("/prescriptions/{prescription_id}/dispense")
def dispense_prescription(prescription_id: str, payload: DispenseRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "e_prescriptions", "dispense")
    return workflow_dispense_prescription(store, user, prescription_id, payload)


@hms_router.post("/prescriptions/{prescription_id}/clarify")
def clarify_prescription(prescription_id: str, payload: ClarifyPrescriptionRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "e_prescriptions", "dispense")
    rx = store.get_row("prescriptions", user.hospital_id, prescription_id)
    if not rx:
        raise HTTPException(status_code=404, detail="Prescription not found.")
    updated = store.update_row("prescriptions", user.hospital_id, prescription_id, {"status": "CLARIFICATION_NEEDED", "notes": payload.note.strip()})
    store.create_alert(
        hospital_id=user.hospital_id,
        target_roles=["clinician"],
        severity="warning",
        alert_type="PrescriptionClarification",
        title=f"Clarification Needed: {rx['prescription_code']}",
        message=payload.note.strip(),
        patient_id=rx["patient_id"],
        entity_id=rx["id"],
    )
    return updated


@hms_router.get("/discharge-summaries")
def list_discharge_summaries(user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    rows = store.list_rows("discharge_summaries", user.hospital_id)
    if user.role == Role.patient:
        return [r for r in rows if r.get("patient_id") == user.linked_patient_id and r.get("released_to_patient")]
    require_hms_permission(user, "clinical_notes_diagnosis", "view")
    return rows


# ===================== PHARMACY INVENTORY =====================
@hms_router.get("/medicines")
def list_medicines(user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "pharmacy_inventory", "view")
    return store.list_rows("medicines", user.hospital_id, order_by="name", desc=False)


@hms_router.post("/medicines", status_code=status.HTTP_201_CREATED)
def create_medicine(payload: CreateMedicineRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "pharmacy_inventory", "full")
    return store.insert_row(
        "medicines",
        {
            "hospital_id": user.hospital_id,
            "sku": payload.sku.strip().upper(),
            "name": payload.name.strip(),
            "generic_name": payload.generic_name.strip(),
            "unit": payload.unit.strip(),
            "unit_price_inr": payload.unit_price_inr,
            "reorder_threshold": payload.reorder_threshold,
        },
    )


@hms_router.get("/inventory/batches")
def list_batches(medicine_id: Optional[str] = Query(default=None), user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "pharmacy_inventory", "view")
    return store.list_rows("inventory_batches", user.hospital_id, {"medicine_id": medicine_id} if medicine_id else None, order_by="expiry_date", desc=False)


@hms_router.post("/inventory/batches", status_code=status.HTTP_201_CREATED)
def create_batch(payload: CreateBatchRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "pharmacy_inventory", "full")
    batch = store.insert_row(
        "inventory_batches",
        {
            "hospital_id": user.hospital_id,
            "medicine_id": payload.medicine_id,
            "batch_number": payload.batch_number.strip(),
            "quantity_available": payload.quantity_available,
            "expiry_date": payload.expiry_date,
            "unit_cost_inr": payload.unit_cost_inr,
        },
    )
    store.insert_row(
        "inventory_movements",
        {
            "hospital_id": user.hospital_id,
            "medicine_id": payload.medicine_id,
            "batch_id": batch["id"],
            "movement_type": "RESTOCK",
            "quantity_delta": payload.quantity_available,
            "reference_id": payload.batch_number,
            "performed_by": user.user_id,
            "performed_by_name": user.name,
        },
    )
    return batch


@hms_router.get("/inventory/movements")
def list_movements(user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "pharmacy_inventory", "view")
    return store.list_rows("inventory_movements", user.hospital_id)


@hms_router.post("/inventory/returns")
def return_medicine(payload: MedicineReturnRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "pharmacy_inventory", "full")
    return workflow_return_medicine(store, user, payload)


# ===================== BILLING & PAYMENTS =====================
@hms_router.get("/invoices")
def list_invoices(user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "invoices_insurance", "view")
    return _filter_for_patient(store.list_rows("invoices", user.hospital_id), user)


@hms_router.get("/invoices/{invoice_id}")
def get_invoice_detail(invoice_id: str, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "invoices_insurance", "view")
    inv = store.get_row("invoices", user.hospital_id, invoice_id)
    if not inv:
        raise HTTPException(status_code=404, detail="Invoice not found.")
    _ensure_patient_access(user, inv["patient_id"])
    items = store.list_rows("invoice_items", user.hospital_id, {"invoice_id": invoice_id}, order_by="created_at", desc=False)
    payments = store.list_rows("payment_records", user.hospital_id, {"invoice_id": invoice_id})
    return {"invoice": inv, "items": items, "payments": payments}


@hms_router.post("/invoices/{invoice_id}/charges")
def add_invoice_charge(invoice_id: str, payload: AddInvoiceChargeRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "invoices_insurance", "full")
    return workflow_add_invoice_charge(store, user, invoice_id, payload)


@hms_router.patch("/invoices/{invoice_id}/insurance")
def update_invoice_insurance(invoice_id: str, payload: UpdateInsuranceRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "invoices_insurance", "full")
    updated = store.update_row(
        "invoices",
        user.hospital_id,
        invoice_id,
        {
            "insurance_provider": payload.insurance_provider.strip(),
            "insurance_claim_status": payload.insurance_claim_status,
        },
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Invoice not found.")
    return updated


@hms_router.post("/invoices/{invoice_id}/settle")
def settle_invoice(invoice_id: str, payload: SettleInvoiceRequest, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "invoices_insurance", "pay")
    return workflow_settle_invoice(store, user, invoice_id, payload)


@hms_router.get("/payments")
def list_payments(user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "invoices_insurance", "view")
    payments = store.list_rows("payment_records", user.hospital_id)
    if user.role == Role.patient:
        own_invs = {i["id"] for i in store.list_rows("invoices", user.hospital_id, {"patient_id": user.linked_patient_id})}
        return [p for p in payments if p["invoice_id"] in own_invs]
    return payments


@hms_router.get("/receipts")
def list_receipts(user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    require_hms_permission(user, "invoices_insurance", "view")
    invs = _filter_for_patient(store.list_rows("invoices", user.hospital_id), user)
    return [i for i in invs if i["status"] == "PAID" and i.get("receipt_number")]


# ===================== ALERTS =====================
@hms_router.get("/alerts")
def list_alerts(user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    rows = store.list_rows("hms_alerts", user.hospital_id)
    if user.role == Role.administrator:
        return rows
    if user.role == Role.patient:
        return [r for r in rows if r.get("patient_id") == user.linked_patient_id]
    return [r for r in rows if user.role.value in (r.get("target_roles") or [])]


@hms_router.post("/alerts/{alert_id}/acknowledge")
def acknowledge_alert(alert_id: str, user: UserContext = Depends(get_current_user), store: HmsSupabaseStore = Depends(get_hms_store)):
    if user.role == Role.patient:
        raise HTTPException(status_code=403, detail="Patients cannot acknowledge operational alerts.")
    updated = store.update_row_raw(
        "hms_alerts",
        user.hospital_id,
        alert_id,
        {"acknowledged_by": user.user_id, "acknowledged_at": utc_now_iso()},
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Alert not found.")
    return updated
