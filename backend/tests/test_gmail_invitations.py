import base64
import email
import json
import os
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.auth import get_current_user
from app.core.config import get_settings
from app.main import app
from app.models.schemas import DepartmentName, Role, UserContext
from app.repositories.supabase_store import get_supabase_store
from app.services.gmail_service import (
    GMAIL_SEND_SCOPE,
    STATUS_FAILED,
    STATUS_NOT_CONFIGURED,
    STATUS_REAUTH_REQUIRED,
    STATUS_SENT,
    build_google_oauth_url,
    build_mime_message,
    consume_oauth_state,
    create_oauth_state,
    decrypt_refresh_token,
    encrypt_refresh_token,
    get_public_gmail_status,
    revoke_gmail_integration,
    save_gmail_connection,
    send_hospital_email,
)
from app.services.invitation_composer import compose_invitation_email

client = TestClient(app)


class FakeQuery:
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

    def delete(self):
        self._mode = "delete"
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
        if self._mode == "delete":
            self._rows[:] = [r for r in self._rows if r not in matched]
            return SimpleNamespace(data=matched)
        return SimpleNamespace(data=[])


class FakeSb:
    def __init__(self):
        self.tables: dict[str, list[dict]] = {
            "mail_integrations": [],
            "oauth_states": [],
            "invitation_email_outbox": [],
            "invitations": [],
            "memberships": [],
            "hospitals": [{"id": "hosp-1", "name": "City Care Hospital", "contact_email": "help@citycare.org", "is_demo": False}],
            "audit_events": [],
            "wards": [],
        }
        self.auth_users = []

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
                    email_confirmed_at=None,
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

        self.auth = SimpleNamespace(admin=_Admin(self))

    def table(self, name: str):
        return FakeQuery(self.tables.setdefault(name, []))


@pytest.fixture
def gmail_env(monkeypatch):
    key = base64.urlsafe_b64encode(os.urandom(32)).decode("ascii")
    s = get_settings()
    monkeypatch.setattr(s, "google_client_id", "test-client-id.apps.googleusercontent.com")
    monkeypatch.setattr(s, "google_client_secret", "test-client-secret")
    monkeypatch.setattr(s, "google_redirect_uri", "https://wardrelay.onrender.com/api/v1/integrations/gmail/callback")
    monkeypatch.setattr(s, "gmail_token_encryption_key", key)
    return key


def test_aes256gcm_refresh_token_encryption_and_roundtrip(gmail_env):
    raw_token = "1//0g_FAKE_REFRESH_TOKEN_FOR_TESTING_ONLY"
    enc = encrypt_refresh_token(raw_token)
    assert enc.startswith("v1:")
    assert raw_token not in enc
    assert decrypt_refresh_token(enc) == raw_token
    # Random nonce guarantees distinct ciphertexts
    assert encrypt_refresh_token(raw_token) != enc


def test_oauth_url_uses_minimal_gmail_send_scope_only(gmail_env):
    url = build_google_oauth_url("state-abc-1234567890")
    assert "gmail.send" in url
    assert "gmail.readonly" not in url
    assert "mail.google.com" not in url
    assert "drive" not in url
    assert "access_type=offline" in url
    assert "include_granted_scopes=false" in url


def test_oauth_state_single_use_and_expiry_protection():
    sb = FakeSb()
    raw_state = create_oauth_state(sb, hospital_id="hosp-1", user_id="admin-1", return_to="/app/settings")
    # Raw state is NEVER stored in DB
    stored_hash = sb.tables["oauth_states"][0]["state_hash"]
    assert stored_hash != raw_state

    # First consumption succeeds
    row = consume_oauth_state(sb, raw_state)
    assert row["hospital_id"] == "hosp-1"

    # Replay fails
    with pytest.raises(ValueError, match="already been used"):
        consume_oauth_state(sb, raw_state)

    # Invalid state fails
    with pytest.raises(ValueError):
        consume_oauth_state(sb, "totally-invalid-state-token-12345")

    # Expired state fails
    expired_raw = create_oauth_state(sb, hospital_id="hosp-1", user_id="admin-1")
    sb.tables["oauth_states"][-1]["expires_at"] = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat()
    with pytest.raises(ValueError, match="expired"):
        consume_oauth_state(sb, expired_raw)


def test_save_status_disconnect_never_exposes_tokens(gmail_env):
    sb = FakeSb()
    st = save_gmail_connection(
        sb,
        hospital_id="hosp-1",
        user_id="admin-1",
        sender_email="hospital.ops@gmail.com",
        refresh_token="1//SECRET_REFRESH_TOK",
        granted_scopes=f"{GMAIL_SEND_SCOPE} openid email",
    )
    assert st["connected"] is True
    assert st["sender_email"] == "hospital.ops@gmail.com"
    assert st["auto_send_invitations"] is False  # OFF until admin enables after self-test
    assert "encrypted_refresh_token" not in st
    assert "SECRET_REFRESH_TOK" not in json.dumps(st)

    # Stored row is encrypted
    stored = sb.tables["mail_integrations"][0]
    assert stored["encrypted_refresh_token"].startswith("v1:")
    assert "SECRET_REFRESH_TOK" not in stored["encrypted_refresh_token"]

    # Disconnect wipes encrypted token
    after = revoke_gmail_integration(sb, "hosp-1")
    assert after["connected"] is False
    assert after["status"] == "disconnected"
    assert sb.tables["mail_integrations"][0]["encrypted_refresh_token"] is None


def test_send_hospital_email_success_failure_and_revoked(gmail_env):
    sb = FakeSb()
    # Not configured returns NOT_CONFIGURED
    unconf = send_hospital_email(
        sb,
        hospital_id="hosp-1",
        recipient_email="nurse@citycare.org",
        subject="Invite",
        text_body="Hello",
    )
    assert unconf["status"] == STATUS_NOT_CONFIGURED

    save_gmail_connection(
        sb,
        hospital_id="hosp-1",
        user_id="admin-1",
        sender_email="ops@citycare.org",
        refresh_token="1//MOCK_REFRESH",
        granted_scopes=f"{GMAIL_SEND_SCOPE} openid email",
    )

    # 1. Successful Gmail API send returns SENT + gmail_message_id
    def ok_handler(request: httpx.Request) -> httpx.Response:
        if "oauth2.googleapis.com/token" in str(request.url):
            return httpx.Response(200, json={"access_token": "mock-access-tok"})
        if "gmail.googleapis.com" in str(request.url):
            body = json.loads(request.content.decode("utf-8"))
            decoded = base64.urlsafe_b64decode(body["raw"] + "==").decode("utf-8")
            parsed = email.message_from_string(decoded)
            assert parsed["To"] == "nurse@citycare.org"
            assert parsed["From"] == "ops@citycare.org"
            return httpx.Response(200, json={"id": "gmail-msg-987654"})
        return httpx.Response(404)

    with httpx.Client(transport=httpx.MockTransport(ok_handler)) as hc:
        res_ok = send_hospital_email(
            sb,
            hospital_id="hosp-1",
            recipient_email="nurse@citycare.org",
            subject="WardRelay Invitation",
            text_body="Activate link here",
            html_body="<p>Activate link here</p>",
            http_client=hc,
        )
    assert res_ok["status"] == STATUS_SENT
    assert res_ok["gmail_message_id"] == "gmail-msg-987654"
    assert sb.tables["mail_integrations"][0]["last_used_at"] is not None

    # 2. Gmail 500 returns FAILED without marking SENT
    def fail_handler(request: httpx.Request) -> httpx.Response:
        if "oauth2.googleapis.com/token" in str(request.url):
            return httpx.Response(200, json={"access_token": "mock-access-tok"})
        return httpx.Response(500, json={"error": "backendError"})

    with httpx.Client(transport=httpx.MockTransport(fail_handler)) as hc:
        res_fail = send_hospital_email(
            sb,
            hospital_id="hosp-1",
            recipient_email="nurse@citycare.org",
            subject="WardRelay Invitation",
            text_body="Activate link here",
            http_client=hc,
        )
    assert res_fail["status"] == STATUS_FAILED
    assert res_fail["gmail_message_id"] is None

    # 3. Revoked token (invalid_grant) marks REAUTH_REQUIRED
    def revoked_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(400, json={"error": "invalid_grant"})

    with httpx.Client(transport=httpx.MockTransport(revoked_handler)) as hc:
        res_rev = send_hospital_email(
            sb,
            hospital_id="hosp-1",
            recipient_email="nurse@citycare.org",
            subject="WardRelay Invitation",
            text_body="Activate link here",
            http_client=hc,
        )
    assert res_rev["status"] == STATUS_REAUTH_REQUIRED
    assert sb.tables["mail_integrations"][0]["status"] == "reauth_required"


def test_invitation_email_has_activation_link_no_password_and_gemini_fallback_works():
    class FailingModels:
        def generate_content(self, **_kw):
            raise RuntimeError("Gemini temporarily down")

    res = compose_invitation_email(
        full_name="Riya Sharma",
        login_id="riya.nurse@citycare.org",
        hospital_name="City Care Hospital",
        role_value="nurse",
        department="Nursing",
        ward_name="Ward A",
        inviter_name="Dr. Admin",
        expires_at="2026-12-28T00:00:00Z",
        raw_token="tok-secure-activation-001",
        is_new_account=True,
        hospital_contact_email="help@citycare.org",
        gemini_client=SimpleNamespace(models=FailingModels()),
    )
    assert res["generated_by"] == "standard_template_fallback"
    assert "tok-secure-activation-001" in res["email_body"]
    assert "tok-secure-activation-001" in res["html_body"]
    assert "/nurse/login" in res["html_body"]
    assert "Riya Sharma" in res["html_body"]
    assert "Ward A" in res["html_body"]
    assert "help@citycare.org" in res["html_body"]
    # NEVER includes temporary passwords or Gemini errors in recipient email
    assert "Temporary Password:" not in res["email_body"]
    assert "Temporary Password:" not in res["html_body"]
    assert "Gemini temporarily down" not in res["email_body"]
    assert "Gemini temporarily down" not in res["html_body"]
    assert "{{TEMP_PASSWORD}}" not in res["body_template"]


def test_mime_message_contains_plain_and_html_parts():
    raw = build_mime_message(
        sender_email="ops@citycare.org",
        recipient_email="doc@citycare.org",
        subject="Welcome",
        text_body="Plain body",
        html_body="<p>HTML body</p>",
    )
    decoded = base64.urlsafe_b64decode(raw + "==").decode("utf-8")
    msg = email.message_from_string(decoded)
    parts = {part.get_content_type(): part.get_payload(decode=True).decode("utf-8") for part in msg.walk() if not part.is_multipart()}
    assert parts["text/plain"] == "Plain body"
    assert parts["text/html"] == "<p>HTML body</p>"


def test_complete_activation_sets_user_password_and_rbac_blocks_non_admin(gmail_env):
    from app.repositories.supabase_store import SupabaseStore

    sb = FakeSb()
    store = SupabaseStore(sb)
    # Create provisioned new user
    uid = str(uuid.uuid4())
    sb.auth_users.append(
        SimpleNamespace(id=uid, email="new.nurse@citycare.org", password="internal-random-pw", email_confirmed_at=None)
    )
    inv = store.create_invitation(
        hospital_id="hosp-1",
        invited_by="admin-1",
        invited_by_name="Dr. Admin",
        email="new.nurse@citycare.org",
        role=Role.nurse,
        department=DepartmentName.nursing,
        full_name="New Nurse",
        provisioned_user_id=uid,
        existing_account=False,
    )
    store.upsert_pending_membership(
        hospital_id="hosp-1",
        user_id=uid,
        display_name="New Nurse",
        email="new.nurse@citycare.org",
        role=Role.nurse,
        department=DepartmentName.nursing,
    )

    # Complete activation lets nurse set her own password and activates membership
    res = store.complete_provisioned_invitation(inv.token, "MyStrongPass1", "MyStrongPass1")
    assert res["status"] == "activated"
    assert res["role"] == "nurse"
    u = next(x for x in sb.auth_users if x.id == uid)
    assert u.password == "MyStrongPass1"
    assert u.email_confirmed_at is not None
    assert sb.tables["memberships"][0]["status"] == "active"

    # Reusing the same activation token fails
    with pytest.raises(ValueError, match="already been activated"):
        store.complete_provisioned_invitation(inv.token, "AnotherPass1", "AnotherPass1")

    # Non-admin cannot connect Gmail or send invitations
    nurse_user = UserContext(
        user_id=uid,
        name="New Nurse",
        email="new.nurse@citycare.org",
        role=Role.nurse,
        department=DepartmentName.nursing,
        hospital_id="hosp-1",
        hospital_name="City Care Hospital",
    )
    app.dependency_overrides[get_current_user] = lambda: nurse_user
    app.dependency_overrides[get_supabase_store] = lambda: store
    try:
        assert client.get("/api/v1/integrations/gmail/connect").status_code == 403
        assert client.post("/api/v1/integrations/gmail/disconnect").status_code == 403
        assert client.get("/api/v1/invitations/email-activity").status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_idempotent_dispatch_prevents_duplicate_sends(gmail_env, monkeypatch):
    import app.api.routes as routes_mod
    from app.repositories.supabase_store import SupabaseStore

    sb = FakeSb()
    store = SupabaseStore(sb)
    save_gmail_connection(
        sb,
        hospital_id="hosp-1",
        user_id="admin-1",
        sender_email="ops@citycare.org",
        refresh_token="1//MOCK_REF",
        granted_scopes=f"{GMAIL_SEND_SCOPE} openid email",
    )
    admin = UserContext(
        user_id="admin-1",
        name="Admin",
        email="admin@citycare.org",
        role=Role.administrator,
        department=DepartmentName.coordination,
        hospital_id="hosp-1",
        hospital_name="City Care Hospital",
    )
    inv = store.create_invitation(
        hospital_id="hosp-1",
        invited_by="admin-1",
        invited_by_name="Admin",
        email="staff1@citycare.org",
        role=Role.billing,
        department=DepartmentName.billing,
    )
    send_calls = {"n": 0}

    def fake_send(*_a, **_kw):
        send_calls["n"] += 1
        return {
            "status": STATUS_SENT,
            "sender_email": "ops@citycare.org",
            "gmail_message_id": "msg-idem-1",
            "error_code": None,
            "error_message": None,
        }

    monkeypatch.setattr(routes_mod, "send_hospital_email", fake_send)
    composed = {"subject": "Invite", "email_body": "Body", "html_body": "<p>Body</p>"}
    r1 = routes_mod._dispatch_invitation_email(
        store=store, user=admin, inv=inv, composed=composed, idempotency_key="same-key-1"
    )
    r2 = routes_mod._dispatch_invitation_email(
        store=store, user=admin, inv=inv, composed=composed, idempotency_key="same-key-1"
    )
    assert r1["status"] == STATUS_SENT
    assert r2["status"] == STATUS_SENT
    assert r2.get("deduplicated") is True
    assert send_calls["n"] == 1
