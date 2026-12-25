import threading
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.hms_routes import hms_router
from app.core.auth import get_authenticated_identity, get_current_user
from app.models.schemas import AuthIdentity, DepartmentName, OnboardingRequest, Role, UserContext
from app.repositories.hms_store import HmsSupabaseStore, get_hms_store
from app.repositories.supabase_store import SupabaseStore
from app.services import gmail_service
from app.services.patient_activation_service import (
    build_patient_activation_email,
    generate_8_digit_code,
    hash_verification_code,
    verify_verification_code,
)


class FakeQuery:
    def __init__(self, table_name: str, db: dict[str, list[dict]]):
        self._table = table_name
        self._db = db
        self._filters = []
        self._ne_filters = []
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

    def neq(self, col, val):
        self._ne_filters.append((col, val))
        return self

    def order(self, col, desc=False):
        self._order_col = col
        self._order_desc = desc
        return self

    def limit(self, n):
        self._limit = n
        return self

    def _match(self, row: dict) -> bool:
        for col, val in self._filters:
            if row.get(col) != val:
                return False
        for col, val in self._ne_filters:
            if row.get(col) == val:
                return False
        return True

    def execute(self):
        rows = self._db.setdefault(self._table, [])
        if self._mode == "insert":
            now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            rec = {"id": str(uuid.uuid4()), "created_at": now, **self._payload}
            if self._table == "beds":
                norm = " ".join(str(rec.get("bed_number") or "").strip().split()).upper()
                for existing in rows:
                    if existing.get("hospital_id") == rec.get("hospital_id") and existing.get("normalized_bed_number") == norm:
                        raise Exception("23505 duplicate key value violates unique constraint idx_beds_hospital_normalized_number")
                rec["normalized_bed_number"] = norm
            rows.append(rec)
            return SimpleNamespace(data=[dict(rec)])
        matched = [r for r in rows if self._match(r)]
        if self._mode == "update":
            updated = []
            for r in matched:
                if self._table == "beds" and "bed_number" in self._payload:
                    norm = " ".join(str(self._payload["bed_number"]).strip().split()).upper()
                    for other in rows:
                        if other is not r and other.get("hospital_id") == r.get("hospital_id") and other.get("normalized_bed_number") == norm:
                            raise Exception("23505 duplicate key value violates unique constraint idx_beds_hospital_normalized_number")
                r.update(self._payload)
                updated.append(dict(r))
            return SimpleNamespace(data=updated)
        if self._order_col:
            matched.sort(key=lambda r: str(r.get(self._order_col) or ""), reverse=self._order_desc)
        if self._limit is not None:
            matched = matched[: self._limit]
        return SimpleNamespace(data=[dict(r) for r in matched])


class FakeRpc:
    def __init__(self, db: dict[str, list[dict]], fn_name: str, params: dict, lock: threading.Lock):
        self._db = db
        self._fn_name = fn_name
        self._params = params
        self._lock = lock

    def execute(self):
        if self._fn_name == "generate_next_uhid":
            hid = self._params["p_hospital_id"]
            with self._lock:
                counters = self._db.setdefault("_uhid_seq", [])
                entry = next((c for c in counters if c["hospital_id"] == hid), None)
                if not entry:
                    entry = {"hospital_id": hid, "last_seq": 0}
                    counters.append(entry)
                entry["last_seq"] += 1
                return SimpleNamespace(data=f"WR-UHID-{entry['last_seq']:04d}")
        return SimpleNamespace(data=None)


class FakeSb:
    def __init__(self):
        self.db: dict[str, list[dict]] = {
            "hospitals": [
                {"id": "h-1", "name": "CogniX Hospital"},
                {"id": "h-2", "name": "Other Hospital"},
            ],
            "departments": [
                {"id": "d-nurs", "hospital_id": "h-1", "name": "Nursing"},
                {"id": "d-pharm", "hospital_id": "h-1", "name": "Pharmacy"},
                {"id": "d-coord", "hospital_id": "h-1", "name": "Coordination"},
            ],
            "memberships": [
                {"id": "m-admin", "hospital_id": "h-1", "user_id": "u-admin", "display_name": "Admin One", "email": "admin@cognix.org", "role": "administrator", "department": "Coordination", "status": "active"},
                {"id": "m-nurse1", "hospital_id": "h-1", "user_id": "u-nurse1", "display_name": "Nurse Asha", "email": "asha@cognix.org", "role": "nurse", "department": "Nursing", "status": "active"},
                {"id": "m-nurse2", "hospital_id": "h-1", "user_id": "u-nurse2", "display_name": "Nurse Kavya", "email": "kavya@cognix.org", "role": "nurse", "department": "Nursing", "status": "active"},
                {"id": "m-pharm", "hospital_id": "h-1", "user_id": "u-pharm", "display_name": "Pharm Ravi", "email": "ravi@cognix.org", "role": "pharmacy", "department": "Pharmacy", "status": "active"},
                {"id": "m-other", "hospital_id": "h-2", "user_id": "u-other", "display_name": "Other Nurse", "email": "other@hosp2.org", "role": "nurse", "department": "Nursing", "status": "active"},
                {"id": "m-disabled", "hospital_id": "h-1", "user_id": "u-disabled", "display_name": "Old Staff", "email": "old@cognix.org", "role": "nurse", "department": "Nursing", "status": "disabled"},
            ],
            "wards": [
                {"id": "w-1", "hospital_id": "h-1", "name": "General Ward", "code": "GW", "ward_type": "General", "floor": "1", "daily_rate_inr": 2500, "active": True},
                {"id": "w-2", "hospital_id": "h-1", "name": "ICU Ward", "code": "ICU", "ward_type": "ICU", "floor": "2", "daily_rate_inr": 8000, "active": True},
                {"id": "w-h2", "hospital_id": "h-2", "name": "H2 Ward", "code": "H2W", "ward_type": "General", "floor": "1", "daily_rate_inr": 2000, "active": True},
            ],
            "beds": [],
            "patients": [],
            "patient_verification_challenges": [],
            "invitation_email_outbox": [],
            "mail_integrations": [],
            "department_orders": [],
            "hms_alerts": [],
            "event_outbox": [],
            "audit_events": [],
        }
        self._lock = threading.Lock()

    def table(self, name: str):
        return FakeQuery(name, self.db)

    def rpc(self, fn_name: str, params: dict):
        return FakeRpc(self.db, fn_name, params, self._lock)


def _make_user(uid="u-admin", role=Role.administrator, hid="h-1", dept=DepartmentName.coordination, name="Admin One", email="admin@cognix.org") -> UserContext:
    return UserContext(
        user_id=uid,
        name=name,
        email=email,
        role=role,
        department=dept,
        hospital_id=hid,
        hospital_name="CogniX Hospital",
    )


def _build_client(sb: FakeSb, active_user: dict):
    app = FastAPI()
    app.include_router(hms_router, prefix="/api/v1/hms")
    store = HmsSupabaseStore(sb)  # type: ignore[arg-type]

    app.dependency_overrides[get_hms_store] = lambda: store
    app.dependency_overrides[get_current_user] = lambda: active_user["user"]
    app.dependency_overrides[get_authenticated_identity] = lambda: active_user.get(
        "identity",
        AuthIdentity(
            user_id=active_user["user"].user_id,
            email=active_user["user"].email,
            name=active_user["user"].name,
            email_verified=True,
            onboarded=True,
            hospital_id=active_user["user"].hospital_id,
            role=active_user["user"].role,
            department=active_user["user"].department,
        ),
    )
    return TestClient(app)


def test_patient_activation_email_contains_no_clinical_data_or_password():
    subject, text_body, html_body = build_patient_activation_email(
        hospital_name="CogniX Hospital",
        patient_name="Aarav Mehta",
        uhid="WR-UHID-0001",
        verification_code="12345678",
        activation_url="https://wardrelay.vercel.app/patient/activate?uhid=WR-UHID-0001",
    )
    assert "CogniX Hospital" in subject
    assert "WR-UHID-0001" in text_body and "12345678" in text_body
    assert "WR-UHID-0001" in html_body and "12345678" in html_body
    for forbidden in ("diagnosis", "prescription", "medication", "temp password", "temporary password"):
        assert forbidden not in text_body.lower()


def test_patient_registration_auto_uhid_gmail_sent_and_retry_and_hashed_challenge(monkeypatch):
    sb = FakeSb()
    sent_payloads = []

    def fake_send(_sb, *, hospital_id, recipient_email, subject, text_body, html_body=None, http_client=None):
        sent_payloads.append({"recipient": recipient_email, "text": text_body, "html": html_body})
        return {
            "status": "SENT",
            "sender_email": "ops@hospital.org",
            "gmail_message_id": "msg-123",
            "error_code": None,
            "error_message": None,
        }

    monkeypatch.setattr("app.services.patient_activation_service.send_hospital_email", fake_send)

    state = {"user": _make_user()}
    client = _build_client(sb, state)

    # 1. Invalid email rejected
    bad = client.post("/api/v1/hms/patients", json={"display_name": "Bad Email", "email": "not-an-email"})
    assert bad.status_code == 422

    # 2. Valid registration auto-generates UHID & sends email WITHOUT exposing plaintext code
    res = client.post("/api/v1/hms/patients", json={"display_name": "Krish Patient", "email": "krish.pat@gmail.com"})
    assert res.status_code == 201
    body = res.json()
    assert body["uhid"] == "WR-UHID-0001"
    assert body["activation_email"]["status"] == "SENT"
    assert "verification_code" not in body
    assert "verification_code" not in body["activation_email"]
    assert "link_verification_code" not in body

    # Challenge stored hashed only
    ch = sb.db["patient_verification_challenges"][0]
    assert len(ch["code_hash"]) == 64
    assert ch["code_salt"]
    sent_text = sent_payloads[0]["text"]
    assert "WR-UHID-0001" in sent_text
    # Extract the 8-digit code from the fake outgoing email
    import re
    m = re.search(r"One-Time Verification Code:\s*(\d{8})", sent_text)
    assert m is not None
    raw_code = m.group(1)
    assert raw_code not in ch["code_hash"]
    assert verify_verification_code(raw_code, ch["code_salt"], ch["code_hash"]) is True

    # 3. Duplicate email rejected in same hospital
    dup = client.post("/api/v1/hms/patients", json={"display_name": "Krish Two", "email": "KRISH.PAT@gmail.com"})
    assert dup.status_code == 409

    # 4. Wrong-email patient sign-in rejected
    state["identity"] = AuthIdentity(
        user_id="u-pat-wrong",
        email="someone.else@gmail.com",
        name="Wrong",
        email_verified=True,
        onboarded=False,
        role=Role.patient,
    )
    wrong_email = client.post("/api/v1/hms/patient-portal/link", json={"uhid": "WR-UHID-0001", "verification_code": raw_code})
    assert wrong_email.status_code == 403

    # 5. Wrong code increments failed_attempts
    state["identity"] = AuthIdentity(
        user_id="u-pat-1",
        email="krish.pat@gmail.com",
        name="Krish Patient",
        email_verified=True,
        onboarded=False,
        role=Role.patient,
    )
    bad_code = client.post("/api/v1/hms/patient-portal/link", json={"uhid": "WR-UHID-0001", "verification_code": "00000000"})
    assert bad_code.status_code == 403
    assert sb.db["patient_verification_challenges"][0]["failed_attempts"] == 1

    # 6. Correct code activates & consumes challenge
    ok = client.post("/api/v1/hms/patient-portal/link", json={"uhid": "WR-UHID-0001", "verification_code": raw_code})
    assert ok.status_code == 200
    assert ok.json()["linked"] is True
    assert sb.db["patient_verification_challenges"][0]["consumed_at"] is not None

    # 7. Already linked to another account -> 409
    state["identity"] = AuthIdentity(
        user_id="u-pat-other",
        email="krish.pat@gmail.com",
        name="Other",
        email_verified=True,
        onboarded=False,
        role=Role.patient,
    )
    already = client.post("/api/v1/hms/patient-portal/link", json={"uhid": "WR-UHID-0001", "verification_code": raw_code})
    assert already.status_code == 409


def test_patient_gmail_failure_keeps_patient_and_allows_idempotent_retry(monkeypatch):
    sb = FakeSb()

    def fail_send(*_a, **_kw):
        return {
            "status": "NOT_CONFIGURED",
            "sender_email": None,
            "gmail_message_id": None,
            "error_code": "NOT_CONFIGURED",
            "error_message": "Gmail is not connected.",
        }

    monkeypatch.setattr("app.services.patient_activation_service.send_hospital_email", fail_send)
    state = {"user": _make_user()}
    client = _build_client(sb, state)

    res = client.post("/api/v1/hms/patients", json={"display_name": "Meera Nair", "email": "meera@gmail.com"})
    assert res.status_code == 201
    pat = res.json()
    assert pat["uhid"] == "WR-UHID-0001"
    assert pat["activation_email"]["status"] == "NOT_CONFIGURED"
    assert len(sb.db["patients"]) == 1

    # Retry when Gmail succeeds does NOT duplicate patient or UHID
    monkeypatch.setattr(
        "app.services.patient_activation_service.send_hospital_email",
        lambda *_a, **_kw: {
            "status": "SENT",
            "sender_email": "ops@hospital.org",
            "gmail_message_id": "msg-retry-1",
            "error_code": None,
            "error_message": None,
        },
    )
    retry = client.post(f"/api/v1/hms/patients/{pat['id']}/retry-email")
    assert retry.status_code == 200
    assert retry.json()["status"] == "SENT"
    assert retry.json()["uhid"] == "WR-UHID-0001"
    assert len(sb.db["patients"]) == 1


def test_patient_verification_expiry_and_attempt_lockout():
    sb = FakeSb()
    state = {"user": _make_user()}
    client = _build_client(sb, state)

    # Seed patient + expired challenge
    pat = {"id": "p-exp", "hospital_id": "h-1", "synthetic_display_name": "Exp", "uhid": "WR-UHID-0099", "email": "exp@gmail.com"}
    sb.db["patients"].append(pat)
    salt = "abc123"
    code = "87654321"
    sb.db["patient_verification_challenges"].append(
        {
            "id": "ch-exp",
            "hospital_id": "h-1",
            "patient_id": "p-exp",
            "email": "exp@gmail.com",
            "code_salt": salt,
            "code_hash": hash_verification_code(code, salt),
            "expires_at": (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat(),
            "failed_attempts": 0,
            "max_attempts": 5,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
    )
    state["identity"] = AuthIdentity(user_id="u-exp", email="exp@gmail.com", name="Exp", email_verified=True, onboarded=False, role=Role.patient)
    r_exp = client.post("/api/v1/hms/patient-portal/link", json={"uhid": "WR-UHID-0099", "verification_code": code})
    assert r_exp.status_code == 410

    # Lockout after max attempts
    sb.db["patient_verification_challenges"][0]["expires_at"] = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
    sb.db["patient_verification_challenges"][0]["failed_attempts"] = 5
    r_lock = client.post("/api/v1/hms/patient-portal/link", json={"uhid": "WR-UHID-0099", "verification_code": code})
    assert r_lock.status_code == 429


def test_unique_bed_numbers_across_wards_normalization_and_edit():
    sb = FakeSb()
    state = {"user": _make_user()}
    client = _build_client(sb, state)

    # Create A-101 in Ward 1
    r1 = client.post("/api/v1/hms/beds", json={"ward_id": "w-1", "bed_number": "A-101"})
    assert r1.status_code == 201
    bed1_id = r1.json()["id"]

    # Same ward duplicate -> 409
    r2 = client.post("/api/v1/hms/beds", json={"ward_id": "w-1", "bed_number": "A-101"})
    assert r2.status_code == 409
    assert "already exists in this hospital" in r2.json()["detail"].lower()

    # Different ward in same hospital, with whitespace/case difference -> 409
    r3 = client.post("/api/v1/hms/beds", json={"ward_id": "w-2", "bed_number": "  a-101  "})
    assert r3.status_code == 409

    # Whitespace-only bed number rejected -> 422
    r_empty = client.post("/api/v1/hms/beds", json={"ward_id": "w-1", "bed_number": "   "})
    assert r_empty.status_code == 422

    # Create A-102 in Ward 2 -> 201
    r4 = client.post("/api/v1/hms/beds", json={"ward_id": "w-2", "bed_number": "A-102"})
    assert r4.status_code == 201
    bed2_id = r4.json()["id"]

    # Edit bed 1 keeping its own number -> 200
    r_same = client.patch(f"/api/v1/hms/beds/{bed1_id}", json={"bed_number": "a-101"})
    assert r_same.status_code == 200

    # Edit bed 2 to collide with bed 1 -> 409
    r_coll = client.patch(f"/api/v1/hms/beds/{bed2_id}", json={"bed_number": "A-101"})
    assert r_coll.status_code == 409

    # Same bed number in ANOTHER hospital -> 201
    state["user"] = _make_user(hid="h-2")
    r_h2 = client.post("/api/v1/hms/beds", json={"ward_id": "w-h2", "bed_number": "A-101"})
    assert r_h2.status_code == 201


def test_departments_and_department_orders_privacy_and_lifecycle():
    sb = FakeSb()
    state = {"user": _make_user()}
    client = _build_client(sb, state)

    # Create department & duplicate protection
    d_ok = client.post("/api/v1/hms/departments", json={"name": "Radiology"})
    assert d_ok.status_code == 201
    d_dup = client.post("/api/v1/hms/departments", json={"name": "radiology"})
    assert d_dup.status_code == 409

    # List departments includes active staff count
    depts = client.get("/api/v1/hms/departments").json()
    nursing = next(d for d in depts if d["name"] == "Nursing")
    assert nursing["staff_count"] == 2  # disabled & other-hospital users excluded

    # Cannot send to disabled user, wrong department, or another hospital
    bad_dept = client.post(
        "/api/v1/hms/department-orders",
        json={"recipient_department": "Pharmacy", "recipient_user_id": "u-nurse1", "subject": "Wrong dept", "message_body": "Check"},
    )
    assert bad_dept.status_code == 400
    bad_hosp = client.post(
        "/api/v1/hms/department-orders",
        json={"recipient_department": "Nursing", "recipient_user_id": "u-other", "subject": "Cross tenant", "message_body": "Check"},
    )
    assert bad_hosp.status_code == 404
    bad_disabled = client.post(
        "/api/v1/hms/department-orders",
        json={"recipient_department": "Nursing", "recipient_user_id": "u-disabled", "subject": "Disabled", "message_body": "Check"},
    )
    assert bad_disabled.status_code == 400

    # Send order to Nurse Asha
    sent = client.post(
        "/api/v1/hms/department-orders",
        json={
            "recipient_department": "Nursing",
            "recipient_user_id": "u-nurse1",
            "subject": "Prepare discharge handoff",
            "message_body": "Verify vitals sheet before 4 PM.",
            "priority": "high",
        },
    )
    assert sent.status_code == 201
    order_id = sent.json()["id"]
    assert sent.json()["status"] == "DELIVERED_TO_INBOX"

    # Nurse Kavya (same department) CANNOT see Asha's private order
    state["user"] = _make_user(uid="u-nurse2", role=Role.nurse, dept=DepartmentName.nursing, name="Nurse Kavya")
    kavya_inbox = client.get("/api/v1/hms/department-orders/inbox").json()
    assert kavya_inbox["unread_count"] == 0
    assert kavya_inbox["orders"] == []

    # Nurse Kavya CANNOT update Asha's order
    kavya_patch = client.patch(f"/api/v1/hms/department-orders/{order_id}/status", json={"status": "COMPLETED"})
    assert kavya_patch.status_code == 403

    # Nurse Asha sees unread=1 and progresses through lifecycle
    state["user"] = _make_user(uid="u-nurse1", role=Role.nurse, dept=DepartmentName.nursing, name="Nurse Asha")
    asha_inbox = client.get("/api/v1/hms/department-orders/inbox").json()
    assert asha_inbox["unread_count"] == 1
    assert asha_inbox["orders"][0]["id"] == order_id

    for next_st in ("READ", "ACKNOWLEDGED", "IN_PROGRESS", "COMPLETED"):
        upd = client.patch(f"/api/v1/hms/department-orders/{order_id}/status", json={"status": next_st})
        assert upd.status_code == 200
        assert upd.json()["status"] == next_st

    # Completed order cannot be modified again
    re_upd = client.patch(f"/api/v1/hms/department-orders/{order_id}/status", json={"status": "READ"})
    assert re_upd.status_code == 409

    # Admin sees updated unread=0 for Asha & completed order in hospital sent orders
    state["user"] = _make_user()
    admin_sent = client.get("/api/v1/hms/department-orders/sent?scope=all").json()
    assert admin_sent[0]["status"] == "COMPLETED"
    assert admin_sent[0]["completed_at"] is not None


def test_single_initial_owner_onboarding_guard():
    sb = FakeSb()
    sb.db["memberships"] = []  # fresh user
    store = SupabaseStore(client=sb)  # type: ignore[arg-type]
    identity = AuthIdentity(user_id="u-owner", email="owner@newhosp.org", name="Owner", email_verified=True, onboarded=False)
    payload = OnboardingRequest(
        hospital_name="New Care Hospital",
        organization_type="General Hospital",
        location="Pune",
        contact_email="owner@newhosp.org",
        timezone="Asia/Kolkata",
        admin_full_name="Owner Admin",
        designation="Administrator",
        contact_phone="9999999999",
        use_default_checklist=True,
    )
    created = store.onboard_hospital(identity, payload)
    hosp = next(h for h in sb.db["hospitals"] if h["id"] == created["hospital_id"])
    assert hosp["owner_user_id"] == "u-owner"

    # Second onboarding call by same user is blocked
    with pytest.raises(ValueError, match="already belongs"):
        store.onboard_hospital(identity, payload)
