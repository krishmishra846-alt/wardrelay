import uuid
from fastapi.testclient import TestClient

from app.core.auth import get_authenticated_identity, get_current_user
from app.main import app
from app.models.schemas import AuthIdentity, DepartmentName, Role, UserContext
from app.repositories.hms_store import get_hms_store, utc_now_iso

client = TestClient(app)


class _MemQuery:
    def __init__(self, rows: list[dict]):
        self._rows = rows
        self._filters = []
        self._order_col = None
        self._order_desc = False
        self._limit = None
        self._mode = "select"
        self._payload = None

    def select(self, *_a, **_kw):
        self._mode = "select"
        return self

    def insert(self, payload):
        self._mode = "insert"
        self._payload = payload
        return self

    def update(self, payload):
        self._mode = "update"
        self._payload = payload
        return self

    def eq(self, col, val):
        self._filters.append((col, val))
        return self

    def order(self, col, desc=False):
        self._order_col = col
        self._order_desc = desc
        return self

    def limit(self, n):
        self._limit = n
        return self

    def execute(self):
        from types import SimpleNamespace
        if self._mode == "insert":
            rec = {"id": str(uuid.uuid4()), "created_at": utc_now_iso(), **self._payload}
            self._rows.append(rec)
            return SimpleNamespace(data=[dict(rec)])
        matched = [r for r in self._rows if all(r.get(c) == v for c, v in self._filters)]
        if self._mode == "update":
            for r in matched:
                r.update(self._payload)
            return SimpleNamespace(data=[dict(r) for r in matched])
        if self._order_col:
            matched.sort(key=lambda r: str(r.get(self._order_col) or ""), reverse=self._order_desc)
        if self._limit is not None:
            matched = matched[: self._limit]
        return SimpleNamespace(data=[dict(r) for r in matched])


class _MemSb:
    def __init__(self, tables: dict[str, list[dict]]):
        self._tables = tables

    def table(self, name: str):
        return _MemQuery(self._tables.setdefault(name, []))


class InMemoryHmsStore:
    def __init__(self):
        self.tables: dict[str, list[dict]] = {}
        self.sb = _MemSb(self.tables)

    def _rows(self, table: str) -> list[dict]:
        return self.tables.setdefault(table, [])

    def list_rows(self, table, hospital_id, filters=None, order_by="created_at", desc=True):
        out = [dict(r) for r in self._rows(table) if r.get("hospital_id") == hospital_id]
        if filters:
            for k, v in filters.items():
                if v is not None:
                    out = [r for r in out if r.get(k) == v]
        out.sort(key=lambda r: str(r.get(order_by) or ""), reverse=desc)
        return out

    def get_row(self, table, hospital_id, row_id):
        for r in self._rows(table):
            if r.get("hospital_id") == hospital_id and r.get("id") == row_id:
                return dict(r)
        return None

    def find_by_idempotency(self, table, hospital_id, key):
        if not key:
            return None
        for r in self._rows(table):
            if r.get("hospital_id") == hospital_id and r.get("idempotency_key") == key:
                return dict(r)
        return None

    def insert_row(self, table, data):
        row = {
            "id": data.get("id") or str(uuid.uuid4()),
            "created_at": data.get("created_at") or utc_now_iso(),
            "updated_at": data.get("updated_at") or utc_now_iso(),
            **data,
        }
        self._rows(table).append(row)
        return dict(row)

    def update_row(self, table, hospital_id, row_id, updates):
        for r in self._rows(table):
            if r.get("hospital_id") == hospital_id and r.get("id") == row_id:
                r.update(updates)
                r["updated_at"] = utc_now_iso()
                return dict(r)
        return None

    def update_row_raw(self, table, hospital_id, row_id, updates):
        return self.update_row(table, hospital_id, row_id, updates)

    def find_patient_by_uhid(self, uhid):
        u = uhid.strip().upper()
        for r in self._rows("patients"):
            if (r.get("uhid") or "").upper() == u:
                return dict(r)
        return None

    def find_slot_conflict(self, hospital_id, doctor_id, slot_key):
        for r in self._rows("appointments"):
            if (
                r.get("hospital_id") == hospital_id
                and r.get("doctor_id") == doctor_id
                and r.get("slot_key") == slot_key
                and r.get("status") != "CANCELLED"
            ):
                return dict(r)
        return None

    def allocate_bed_atomic(self, hospital_id, bed_id, patient_id, admission_id):
        for r in self._rows("beds"):
            if r.get("hospital_id") == hospital_id and r.get("id") == bed_id and r.get("status") == "AVAILABLE":
                r["status"] = "OCCUPIED"
                r["current_patient_id"] = patient_id
                r["current_admission_id"] = admission_id
                return True
        return False

    def deduct_batch_atomic(self, hospital_id, batch_id, qty):
        from fastapi import HTTPException
        for r in self._rows("inventory_batches"):
            if r.get("hospital_id") == hospital_id and r.get("id") == batch_id:
                cur = int(r["quantity_available"])
                if cur < qty:
                    raise HTTPException(status_code=409, detail="Insufficient stock")
                r["quantity_available"] = cur - qty
                return r["quantity_available"]
        raise HTTPException(status_code=404, detail="Batch not found")

    def restock_batch_atomic(self, hospital_id, batch_id, qty):
        for r in self._rows("inventory_batches"):
            if r.get("hospital_id") == hospital_id and r.get("id") == batch_id:
                r["quantity_available"] = int(r["quantity_available"]) + qty
                return r["quantity_available"]
        raise ValueError("Batch not found")

    def emit_event_and_audit(self, **kwargs):
        self.insert_row(
            "event_outbox",
            {
                "hospital_id": kwargs["hospital_id"],
                "event_type": kwargs["event_type"],
                "entity_id": kwargs["entity_id"],
                "payload_json": kwargs.get("payload") or {},
                "status": "processed",
                "idempotency_key": kwargs.get("idempotency_key"),
            },
        )
        self.insert_row(
            "audit_events",
            {
                "hospital_id": kwargs["hospital_id"],
                "actor_id": kwargs["actor_id"],
                "actor_name": kwargs["actor_name"],
                "actor_role": kwargs["actor_role"],
                "event_type": kwargs["event_type"],
                "summary": kwargs["summary"],
            },
        )

    def create_alert(self, **kwargs):
        return self.insert_row("hms_alerts", kwargs)


def _user(role: Role, dept: DepartmentName, uid: str = None, hosp: str = "hosp-1", **extra) -> UserContext:
    return UserContext(
        user_id=uid or f"u-{role.value}",
        name=f"Test {role.value.title()}",
        email=f"{role.value}@hosp.org",
        role=role,
        department=dept,
        hospital_id=hosp,
        hospital_name="City Care Hospital",
        **extra,
    )


def test_full_seven_cross_role_workflows_and_rbac(monkeypatch):
    import re
    sent_emails: list[dict] = []

    def fake_send(_sb, *, hospital_id, recipient_email, subject, text_body, html_body=None, http_client=None):
        sent_emails.append({"recipient": recipient_email, "text": text_body})
        return {
            "status": "SENT",
            "sender_email": "ops@hospital.org",
            "gmail_message_id": f"msg-{len(sent_emails)}",
            "error_code": None,
            "error_message": None,
        }

    monkeypatch.setattr("app.services.patient_activation_service.send_hospital_email", fake_send)
    store = InMemoryHmsStore()
    app.dependency_overrides[get_hms_store] = lambda: store

    admin = _user(Role.administrator, DepartmentName.coordination)
    coord = _user(Role.ward_coordinator, DepartmentName.coordination)
    nurse = _user(Role.nurse, DepartmentName.nursing)
    clin = _user(Role.clinician, DepartmentName.clinician)
    pharm = _user(Role.pharmacy, DepartmentName.pharmacy)
    bill = _user(Role.billing, DepartmentName.billing)

    def as_role(u: UserContext):
        app.dependency_overrides[get_current_user] = lambda: u
        app.dependency_overrides[get_authenticated_identity] = lambda: AuthIdentity(
            user_id=u.user_id,
            email=u.email,
            name=u.name,
            email_verified=True,
            onboarded=True,
            hospital_id=u.hospital_id,
            hospital_name=u.hospital_name,
            role=u.role,
            department=u.department,
            linked_patient_id=u.linked_patient_id,
        )

    try:
        # Setup by Admin: Ward, Bed, Doctor, Medicine, Batch, Patient
        as_role(admin)
        ward = client.post("/api/v1/hms/wards", json={"name": "General Ward A", "code": "GWA", "daily_rate_inr": 3000}).json()
        bed = client.post("/api/v1/hms/beds", json={"ward_id": ward["id"], "bed_number": "A-101"}).json()
        doctor = client.post("/api/v1/hms/doctors", json={"full_name": "Dr. Meera Iyer", "specialty": "Internal Medicine"}).json()
        med = client.post("/api/v1/hms/medicines", json={"sku": "AMX500", "name": "Amoxicillin 500mg", "unit_price_inr": 50.0, "reorder_threshold": 10}).json()
        batch = client.post("/api/v1/hms/inventory/batches", json={"medicine_id": med["id"], "batch_number": "B-001", "quantity_available": 15, "expiry_date": "2027-12-31"}).json()
        pat = client.post("/api/v1/hms/patients", json={"display_name": "Aarav Sharma", "email": "aarav@gmail.com"}).json()
        pat2 = client.post("/api/v1/hms/patients", json={"display_name": "Other Patient", "email": "other@gmail.com"}).json()

        # TEST 3: Secure Patient Linking (automated UHID + emailed 8-digit code, never returned in API)
        link_code_resp = client.post(f"/api/v1/hms/patients/{pat['id']}/generate-link-code").json()
        assert "verification_code" not in link_code_resp
        assert link_code_resp["status"] == "SENT"
        m = re.search(r"One-Time Verification Code:\s*(\d{8})", sent_emails[-1]["text"])
        assert m is not None
        emailed_code = m.group(1)

        pat_identity = AuthIdentity(user_id="u-pat-1", email="aarav@gmail.com", name="Aarav", email_verified=True, onboarded=False)
        app.dependency_overrides[get_authenticated_identity] = lambda: pat_identity
        assert client.post("/api/v1/hms/patient-portal/link", json={"uhid": pat["uhid"], "verification_code": "WRONG123"}).status_code == 403
        r_link = client.post("/api/v1/hms/patient-portal/link", json={"uhid": pat["uhid"], "verification_code": emailed_code})
        assert r_link.status_code == 200
        assert r_link.json()["linked"] is True

        patient_user = _user(Role.patient, DepartmentName.patient, uid="u-pat-1", linked_patient_id=pat["id"])
        as_role(patient_user)
        # Cross-patient access blocked (403)
        assert client.get(f"/api/v1/hms/patients/{pat2['id']}").status_code == 403

        # WORKFLOW 1: Patient books appointment -> reflects on Clinician & Admin
        today_slot = f"{utc_now_iso()[:10]}T10:30:00Z"
        r_apt = client.post("/api/v1/hms/appointments", json={"doctor_id": doctor["id"], "department": "Internal Medicine", "scheduled_at": today_slot, "reason": "Follow up"})
        assert r_apt.status_code == 201
        # Double booking same slot rejected (409)
        assert client.post("/api/v1/hms/appointments", json={"doctor_id": doctor["id"], "department": "Internal Medicine", "scheduled_at": today_slot, "reason": "Dup"}).status_code == 409

        as_role(clin)
        assert client.get("/api/v1/hms/dashboard/clinician").json()["kpis"]["todays_opd_queue"] == 1
        as_role(admin)
        assert client.get("/api/v1/hms/dashboard/admin").json()["kpis"]["todays_appointments"] == 1

        # WORKFLOW 2: Coordinator admits patient & allocates bed -> atomic bed protection
        as_role(coord)
        r_adm = client.post("/api/v1/hms/admissions", json={"patient_id": pat["id"], "ward_id": ward["id"], "bed_id": bed["id"]})
        assert r_adm.status_code == 201
        adm = r_adm.json()
        # Concurrency check: second admission to same bed fails (409)
        assert client.post("/api/v1/hms/admissions", json={"patient_id": pat2["id"], "ward_id": ward["id"], "bed_id": bed["id"]}).status_code == 409

        as_role(admin)
        adm_dash = client.get("/api/v1/hms/dashboard/admin").json()["kpis"]
        assert adm_dash["occupied_beds"] == 1
        assert adm_dash["available_beds"] == 0

        # WORKFLOW 3: Nurse logs abnormal vitals -> threshold alert for Clinician & Patient chart updated
        as_role(nurse)
        r_vit = client.post("/api/v1/hms/vitals", json={"patient_id": pat["id"], "admission_id": adm["id"], "bp_systolic": 168, "bp_diastolic": 95, "temperature_c": 38.9, "spo2": 89, "pulse_bpm": 124})
        assert r_vit.status_code == 201
        assert r_vit.json()["threshold_breached"] is True
        as_role(clin)
        assert client.get("/api/v1/hms/dashboard/clinician").json()["kpis"]["vital_alerts"] == 1
        as_role(patient_user)
        assert len(client.get("/api/v1/hms/dashboard/patient").json()["latest_vitals"]) == 1

        # WORKFLOW 4: Clinician writes E-Prescription (idempotent)
        as_role(clin)
        rx_payload = {
            "patient_id": pat["id"],
            "admission_id": adm["id"],
            "idempotency_key": "rx-idem-001",
            "items": [{"medicine_id": med["id"], "medicine_name": "Amoxicillin 500mg", "dose": "500mg", "quantity_requested": 10}],
        }
        r_rx = client.post("/api/v1/hms/prescriptions", json=rx_payload)
        assert r_rx.status_code == 201
        rx = r_rx.json()
        # Replay creates no duplicate
        assert client.post("/api/v1/hms/prescriptions", json=rx_payload).json()["id"] == rx["id"]

        as_role(pharm)
        assert client.get("/api/v1/hms/dashboard/pharmacy").json()["kpis"]["pending_prescriptions"] == 1
        as_role(nurse)
        mar_rows = client.get(f"/api/v1/hms/mar?patient_id={pat['id']}").json()
        assert mar_rows[0]["pharmacy_status"] == "PENDING_DISPENSE"
        assert mar_rows[0]["admin_status"] == "SCHEDULED"

        # WORKFLOW 5: Pharmacy dispenses 10 units (leaves 5 <= threshold 10 -> low stock alert!)
        as_role(pharm)
        disp_payload = {"batch_id": batch["id"], "quantity": 10, "idempotency_key": "disp-idem-001"}
        r_disp = client.post(f"/api/v1/hms/prescriptions/{rx['id']}/dispense", json=disp_payload)
        assert r_disp.status_code == 200
        assert r_disp.json()["remaining_batch_quantity"] == 5
        # Replay does NOT deduct stock twice!
        r_disp2 = client.post(f"/api/v1/hms/prescriptions/{rx['id']}/dispense", json=disp_payload)
        assert r_disp2.json()["replayed"] is True
        # Insufficient stock rejected (409)
        assert client.post(f"/api/v1/hms/prescriptions/{rx['id']}/dispense", json={"batch_id": batch["id"], "quantity": 50, "idempotency_key": "disp-too-many"}).status_code == 409

        # Nursing MAR is READY_FOR_ADMINISTRATION (NOT auto-ADMINISTERED!)
        as_role(nurse)
        mar_after = client.get(f"/api/v1/hms/mar?patient_id={pat['id']}").json()
        assert mar_after[0]["pharmacy_status"] == "READY_FOR_ADMINISTRATION"
        assert mar_after[0]["admin_status"] == "SCHEDULED"
        # Nurse explicitly administers
        assert client.patch(f"/api/v1/hms/mar/{mar_after[0]['id']}", json={"admin_status": "ADMINISTERED"}).status_code == 200

        # Billing invoice includes room (3000) + pharmacy (10*50=500) = 3500
        as_role(bill)
        invs = client.get("/api/v1/hms/invoices").json()
        assert invs[0]["total_inr"] == 3500.0
        # Admin sees low-stock alert
        as_role(admin)
        assert client.get("/api/v1/hms/dashboard/admin").json()["kpis"]["low_stock_count"] == 1

        # WORKFLOW 6: Clinician approves discharge (Billing cannot!)
        as_role(bill)
        assert client.post(f"/api/v1/hms/admissions/{adm['id']}/approve-discharge", json={"summary_text": "Unauthorized"}).status_code == 403
        as_role(clin)
        r_dis = client.post(f"/api/v1/hms/admissions/{adm['id']}/approve-discharge", json={"summary_text": "Cleared clinically for discharge.", "follow_up_instructions": "Review in 7 days."})
        assert r_dis.status_code == 200
        assert r_dis.json()["admission"]["status"] == "DISCHARGE_INITIATED"

        # Billing invoice is now PENDING_FINAL
        as_role(bill)
        assert client.get("/api/v1/hms/dashboard/billing").json()["kpis"]["pending_final_invoices"] == 1

        # Coordinator cannot release discharge pass while invoice unpaid (409)
        as_role(coord)
        assert client.post(f"/api/v1/hms/admissions/{adm['id']}/release-discharge-pass").status_code == 409
        # Record departure -> bed moves to PENDING_CLEANING (never AVAILABLE directly!)
        client.post(f"/api/v1/hms/admissions/{adm['id']}/record-departure")
        assert client.get("/api/v1/hms/beds").json()[0]["status"] == "PENDING_CLEANING"
        client.post(f"/api/v1/hms/beds/{bed['id']}/mark-clean")
        assert client.get("/api/v1/hms/beds").json()[0]["status"] == "AVAILABLE"

        # WORKFLOW 7: Patient online payment blocked when gateway unconfigured (503)
        as_role(patient_user)
        assert client.post(f"/api/v1/hms/invoices/{invs[0]['id']}/settle", json={"amount_inr": 3500.0, "payment_method": "online_gateway", "payment_reference": "PG-1", "idempotency_key": "pay-pat-1"}).status_code == 503

        # Billing settles invoice (idempotent) -> unlocks discharge pass & receipt
        as_role(bill)
        pay_payload = {"amount_inr": 3500.0, "payment_method": "upi", "payment_reference": "UPI-9988", "idempotency_key": "pay-bill-1"}
        r_pay = client.post(f"/api/v1/hms/invoices/{invs[0]['id']}/settle", json=pay_payload)
        assert r_pay.status_code == 200
        assert r_pay.json()["invoice"]["status"] == "PAID"
        assert r_pay.json()["invoice"]["receipt_number"].startswith("RCP-")
        assert client.post(f"/api/v1/hms/invoices/{invs[0]['id']}/settle", json=pay_payload).json()["replayed"] is True

        # Coordinator releases final discharge pass -> Patient downloads summary & sees receipt
        as_role(coord)
        assert client.post(f"/api/v1/hms/admissions/{adm['id']}/release-discharge-pass").status_code == 200
        as_role(patient_user)
        pat_dash = client.get("/api/v1/hms/dashboard/patient").json()
        assert len(pat_dash["discharge_summaries"]) == 1
        assert pat_dash["invoices"][0]["status"] == "PAID"

        # TEST 11: Strict RBAC negative checks
        as_role(nurse)
        assert client.get("/api/v1/hms/dashboard/admin").status_code == 403
        assert client.post("/api/v1/hms/medicines", json={"sku": "XX", "name": "TestMed", "unit_price_inr": 1}).status_code == 403
        as_role(pharm)
        assert client.post("/api/v1/hms/vitals", json={"patient_id": pat["id"], "spo2": 98}).status_code == 403
        assert client.post("/api/v1/hms/prescriptions", json=rx_payload).status_code == 403
        as_role(bill)
        assert client.get("/api/v1/hms/vitals").status_code == 403
        assert client.get("/api/v1/hms/prescriptions").status_code == 403
        as_role(coord)
        assert client.get("/api/v1/hms/dashboard/admin").status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_coordinator_delegated_invite_permissions():
    from app.core.hms_permissions import require_can_invite_role
    from fastapi import HTTPException
    import pytest

    coord_no_del = _user(Role.ward_coordinator, DepartmentName.coordination, can_invite_operational_staff=False)
    with pytest.raises(HTTPException) as exc:
        require_can_invite_role(coord_no_del, Role.nurse)
    assert exc.value.status_code == 403

    coord_del = _user(Role.ward_coordinator, DepartmentName.coordination, can_invite_operational_staff=True)
    # Allowed operational roles
    for allowed in (Role.nurse, Role.billing, Role.pharmacy, Role.clinician):
        require_can_invite_role(coord_del, allowed)
    # Forbidden elevated roles
    for forbidden in (Role.administrator, Role.ward_coordinator):
        with pytest.raises(HTTPException) as exc:
            require_can_invite_role(coord_del, forbidden)
        assert exc.value.status_code == 403
