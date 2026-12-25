import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.core.auth import get_current_user
from app.main import app
from app.models.schemas import AuthIdentity, DepartmentName, Role, UserContext
from app.repositories.supabase_store import SupabaseStore, get_supabase_store
from app.services.invitation_composer import render_recovery_email
from app.services.staff_provisioning import (
    generate_staff_recovery_link,
    provision_staff_auth_account,
)

client = TestClient(app)


class LifeQuery:
    def __init__(self, rows: list[dict]):
        self._rows = rows
        self._filters = []
        self._mode = "select"
        self._payload = None
        self._limit = None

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
        self._filters.append(lambda r: r.get(col) == val)
        return self

    def ilike(self, col, val):
        self._filters.append(lambda r: str(r.get(col) or "").lower() == str(val).lower())
        return self

    def order(self, *_a, **_kw):
        return self

    def limit(self, n):
        self._limit = n
        return self

    def execute(self):
        matched = [r for r in self._rows if all(f(r) for f in self._filters)]
        if self._mode == "select":
            out = [dict(r) for r in matched]
            return SimpleNamespace(data=out[: self._limit] if self._limit else out)
        if self._mode == "insert":
            row = {"id": str(uuid.uuid4()), "created_at": datetime.now(timezone.utc).isoformat(), **self._payload}
            self._rows.append(row)
            return SimpleNamespace(data=[dict(row)])
        if self._mode == "update":
            for r in matched:
                r.update(self._payload)
            return SimpleNamespace(data=[dict(r) for r in matched])
        return SimpleNamespace(data=[])


class LifeSb:
    def __init__(self, initial_users=None):
        self.auth_users = list(initial_users or [])
        self.tables: dict[str, list[dict]] = {
            "hospitals": [{"id": "h1", "name": "City Care Hospital", "contact_email": "ops@citycare.org", "is_demo": False}],
            "memberships": [],
            "invitations": [],
            "audit_events": [],
            "invitation_email_outbox": [],
            "mail_integrations": [],
        }

        class _Admin:
            def __init__(self, outer):
                self.outer = outer

            def list_users(self):
                return list(self.outer.auth_users)

            def create_user(self, payload):
                u = SimpleNamespace(
                    id=str(uuid.uuid4()),
                    email=payload["email"],
                    password=payload["password"],
                    email_confirmed_at=None if not payload.get("email_confirm") else datetime.now(timezone.utc).isoformat(),
                    last_sign_in_at=None,
                    app_metadata={},
                )
                self.outer.auth_users.append(u)
                return SimpleNamespace(user=u)

            def update_user_by_id(self, uid, payload):
                for u in self.outer.auth_users:
                    if str(u.id) == str(uid):
                        if "password" in payload:
                            u.password = payload["password"]
                        if payload.get("email_confirm"):
                            u.email_confirmed_at = datetime.now(timezone.utc).isoformat()
                return SimpleNamespace(user=None)

            def generate_link(self, params):
                return SimpleNamespace(
                    properties=SimpleNamespace(
                        action_link=f"https://example.supabase.co/auth/v1/verify?token=recovery-secret&type={params['type']}"
                    )
                )

        self.auth = SimpleNamespace(admin=_Admin(self))

    def table(self, name: str):
        return LifeQuery(self.tables.setdefault(name, []))


def test_scenario_b_unconfirmed_old_temp_pw_user_reused_as_needs_setup():
    old_unconfirmed = SimpleNamespace(
        id="u-unconf-1",
        email="nurse.old@citycare.org",
        password="forgotten-random-pw",
        email_confirmed_at=None,
        last_sign_in_at=None,
    )
    sb = LifeSb(initial_users=[old_unconfirmed])
    uid, pw, is_confirmed = provision_staff_auth_account(sb, "nurse.old@citycare.org", "Old Nurse")
    assert uid == "u-unconf-1"
    assert pw is None
    assert is_confirmed is False  # Treated as needing activation/password setup!
    assert len(sb.auth_users) == 1  # No duplicate created


def test_scenario_c_confirmed_user_never_overwritten_and_recovery_link_generated():
    confirmed = SimpleNamespace(
        id="u-conf-1",
        email="nurse.confirmed@citycare.org",
        password="RealUserPassword1!",
        email_confirmed_at="2026-12-20T00:00:00Z",
        last_sign_in_at="2026-12-21T00:00:00Z",
    )
    sb = LifeSb(initial_users=[confirmed])
    uid, pw, is_confirmed = provision_staff_auth_account(sb, "nurse.confirmed@citycare.org", "Confirmed Nurse")
    assert uid == "u-conf-1"
    assert pw is None
    assert is_confirmed is True
    assert confirmed.password == "RealUserPassword1!"  # Never silently overwritten

    link = generate_staff_recovery_link(sb, "nurse.confirmed@citycare.org", "https://wardrelay.vercel.app/reset-password")
    assert "type=recovery" in link
    subject, text_body, html_body = render_recovery_email(
        full_name="Confirmed Nurse",
        hospital_name="City Care Hospital",
        role_label="Nurse",
        portal_url="https://wardrelay.vercel.app/nurse/login",
        recovery_url=link,
    )
    import html as _html
    assert "Password" in subject
    assert link in text_body
    assert _html.escape(link) in html_body
    assert "/nurse/login" in html_body


def test_scenario_d_stuck_pending_activation_accepted_nurse_repaired_and_accept_updates_pending():
    # Exact replica of the production bug observed on asheetmishra416@gmail.com
    nurse_user = SimpleNamespace(
        id="u-nurse-stuck",
        email="stuck.nurse@citycare.org",
        password="old-temp-password-never-seen",
        email_confirmed_at="2026-12-25T07:00:29Z",
        last_sign_in_at="2026-12-25T07:00:31Z",
    )
    sb = LifeSb(initial_users=[nurse_user])
    store = SupabaseStore(sb)
    sb.tables["memberships"].append(
        {
            "id": "mem-1",
            "hospital_id": "h1",
            "user_id": "u-nurse-stuck",
            "display_name": "Stuck Nurse",
            "email": "stuck.nurse@citycare.org",
            "role": "nurse",
            "department": "Nursing",
            "status": "pending_activation",
            "must_change_password": True,
        }
    )
    sb.tables["invitations"].append(
        {
            "id": "inv-acc-1",
            "hospital_id": "h1",
            "email": "stuck.nurse@citycare.org",
            "full_name": "Stuck Nurse",
            "role": "nurse",
            "department": "Nursing",
            "invited_by_name": "Dr. Admin",
            "token": "tok-hash",
            "status": "accepted",
            "accepted_user_id": "u-nurse-stuck",
            "provisioned_user_id": "u-nurse-stuck",
            "created_at": "2026-12-25T06:57:31Z",
            "accepted_at": "2026-12-25T07:00:39Z",
        }
    )

    # 1. Diagnostics flags needs_membership_repair=True and offers repair_membership + send_recovery
    admin = UserContext(
        user_id="u-admin",
        name="Dr. Admin",
        email="admin@citycare.org",
        role=Role.administrator,
        department=DepartmentName.coordination,
        hospital_id="h1",
        hospital_name="City Care Hospital",
    )
    app.dependency_overrides[get_current_user] = lambda: admin
    app.dependency_overrides[get_supabase_store] = lambda: store
    try:
        r_diag = client.get("/api/v1/settings/staff-diagnostics")
        assert r_diag.status_code == 200
        row = next(x for x in r_diag.json() if x["email"] == "stuck.nurse@citycare.org")
        assert row["auth_identity"] == "found"
        assert row["email_confirmation"] == "confirmed"
        assert row["invitation_status"] == "accepted"
        assert row["membership_status"] == "pending_activation"
        assert row["needs_membership_repair"] is True
        assert "repair_membership" in row["available_actions"]
        assert "send_recovery" in row["available_actions"]
        assert "password" not in str(row).lower() or "must_change_password" in row

        # 2. Repair endpoint activates membership idempotently
        r_rep = client.post("/api/v1/settings/staff-diagnostics/repair-membership", json={"email": "stuck.nurse@citycare.org"})
        assert r_rep.status_code == 200
        assert r_rep.json()["status"] == "repaired"
        assert r_rep.json()["membership_status"] == "active"
        assert sb.tables["memberships"][0]["status"] == "active"
        assert sb.tables["memberships"][0]["must_change_password"] is False

        # Re-running repair is idempotent
        r_rep2 = client.post("/api/v1/settings/staff-diagnostics/repair-membership", json={"email": "stuck.nurse@citycare.org"})
        assert r_rep2.status_code == 200
        assert r_rep2.json()["status"] == "already_active"
    finally:
        app.dependency_overrides.clear()


def test_accept_invitation_transitions_existing_pending_activation_membership():
    sb = LifeSb()
    store = SupabaseStore(sb)
    inv = store.create_invitation(
        hospital_id="h1",
        invited_by="u-admin",
        invited_by_name="Admin",
        email="nurse2@citycare.org",
        role=Role.nurse,
        department=DepartmentName.nursing,
        full_name="Nurse Two",
        provisioned_user_id="u-nurse-2",
        existing_account=False,
    )
    store.upsert_pending_membership(
        hospital_id="h1",
        user_id="u-nurse-2",
        display_name="Nurse Two",
        email="nurse2@citycare.org",
        role=Role.nurse,
        department=DepartmentName.nursing,
        must_change_password=True,
    )

    # Wrong email cannot accept
    wrong_ident = AuthIdentity(
        user_id="u-other",
        email="other@citycare.org",
        name="Other",
        email_verified=True,
    )
    with pytest.raises(PermissionError):
        store.accept_invitation(inv.token, wrong_ident)

    # Correct email accepts AND transitions pending_activation -> active, must_change_password -> False
    ident = AuthIdentity(
        user_id="u-nurse-2",
        email="nurse2@citycare.org",
        name="Nurse Two",
        email_verified=True,
    )
    store.accept_invitation(inv.token, ident)
    mem = sb.tables["memberships"][0]
    assert mem["status"] == "active"
    assert mem["must_change_password"] is False
    assert mem["role"] == "nurse"
    assert sb.tables["invitations"][0]["status"] == "accepted"
    assert sb.tables["invitations"][0]["delivery_status"] == "accepted"


def test_complete_activation_works_for_legacy_pending_activation_existing_account_flag():
    u = SimpleNamespace(
        id="u-legacy",
        email="legacy@citycare.org",
        password="forgotten-temp-password",
        email_confirmed_at=None,
        last_sign_in_at=None,
    )
    sb = LifeSb(initial_users=[u])
    store = SupabaseStore(sb)
    inv = store.create_invitation(
        hospital_id="h1",
        invited_by="u-admin",
        invited_by_name="Admin",
        email="legacy@citycare.org",
        role=Role.nurse,
        department=DepartmentName.nursing,
        full_name="Legacy Nurse",
        provisioned_user_id="u-legacy",
        existing_account=True,  # Simulates old misclassification bug
    )
    store.upsert_pending_membership(
        hospital_id="h1",
        user_id="u-legacy",
        display_name="Legacy Nurse",
        email="legacy@citycare.org",
        role=Role.nurse,
        department=DepartmentName.nursing,
        must_change_password=True,
    )
    res = store.complete_provisioned_invitation(inv.token, "NewSecurePass1", "NewSecurePass1")
    assert res["status"] == "activated"
    assert u.password == "NewSecurePass1"
    assert u.email_confirmed_at is not None
    assert sb.tables["memberships"][0]["status"] == "active"
    assert sb.tables["memberships"][0]["must_change_password"] is False
