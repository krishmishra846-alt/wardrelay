import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.core.config import get_settings
from app.services.maintenance import (
    MODE_CLEAR_DEMO,
    MODE_FULL_DEV_RESET,
    REQUIRED_CONFIRMATION_PHRASE,
    build_factory_reset_preview,
    execute_factory_reset,
    get_migration_audit,
)


class FakeResetQuery:
    def __init__(self, rows: list[dict], name: str):
        self._rows = rows
        self._name = name
        self._filters = []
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

    def delete(self):
        self._mode = "delete"
        return self

    def eq(self, col, val):
        self._filters.append(lambda r: r.get(col) == val)
        return self

    def neq(self, col, val):
        self._filters.append(lambda r: r.get(col) != val)
        return self

    def in_(self, col, vals):
        s = set(vals)
        self._filters.append(lambda r: r.get(col) in s)
        return self

    def execute(self):
        matched = [r for r in self._rows if all(f(r) for f in self._filters)]
        if self._mode == "select":
            return SimpleNamespace(data=[dict(r) for r in matched])
        if self._mode == "insert":
            row = {"id": str(uuid.uuid4()), **self._payload}
            self._rows.append(row)
            return SimpleNamespace(data=[dict(row)])
        if self._mode == "update":
            for r in matched:
                r.update(self._payload)
            return SimpleNamespace(data=[dict(r) for r in matched])
        if self._mode == "delete":
            removed = list(matched)
            self._rows[:] = [r for r in self._rows if r not in removed]
            return SimpleNamespace(data=removed)
        return SimpleNamespace(data=[])


class FakeResetSb:
    def __init__(self, *, fail_auth_delete: bool = False):
        self.data: dict[str, list[dict]] = {
            "hospitals": [
                {"id": "h-real", "name": "Dev Hospital", "is_demo": False},
                {"id": "h-demo", "name": "Demo Hospital", "is_demo": True},
            ],
            "departments": [{"id": "d1", "hospital_id": "h-real", "name": "Nursing"}],
            "wards": [{"id": "w1", "hospital_id": "h-real", "name": "Ward A"}],
            "beds": [{"id": "b1", "hospital_id": "h-real", "status": "occupied", "current_admission_id": "a1"}],
            "checklist_rules": [{"id": "cr1", "hospital_id": "h-real", "title": "Summary"}],
            "demo_sessions": [{"id": "ds1", "hospital_id": "h-demo"}],
            "patients": [
                {"id": "p-demo", "hospital_id": "h-demo"},
                {"id": "p-dev", "hospital_id": "h-real"},
            ],
            "appointments": [{"id": "ap1", "hospital_id": "h-real"}],
            "admissions": [{"id": "a1", "hospital_id": "h-real"}],
            "invoices": [{"id": "inv1", "hospital_id": "h-real"}],
            "payment_records": [{"id": "pay1", "hospital_id": "h-real"}],
            "prescriptions": [{"id": "rx1", "hospital_id": "h-real"}],
            "documents": [{"id": "doc-demo", "hospital_id": "h-demo", "storage_key": "demo/f1.pdf"}],
            "invitations": [
                {"id": "i-exp", "hospital_id": "h-real", "status": "expired"},
                {"id": "i-pend", "hospital_id": "h-real", "status": "pending"},
            ],
            "audit_events": [{"id": "ae1", "hospital_id": "h-real"}],
            "maintenance_reset_reports": [],
        }
        self.removed_storage = []
        self.auth_users = [
            SimpleNamespace(id="u-boot-admin", email="admin@dev.org", app_metadata={}),
            SimpleNamespace(id="u-unknown", email="other@dev.org", app_metadata={}),
            SimpleNamespace(id="u-test-demo", email="judge@demo.wardrelay", app_metadata={}),
        ]

        class _Admin:
            def __init__(self, outer):
                self.outer = outer

            def list_users(self):
                return list(self.outer.auth_users)

            def delete_user(self, uid):
                if fail_auth_delete:
                    raise RuntimeError("Simulated Auth API failure")
                self.outer.auth_users = [u for u in self.outer.auth_users if str(u.id) != str(uid)]

        class _Bucket:
            def __init__(self, outer):
                self.outer = outer

            def remove(self, keys):
                self.outer.removed_storage.extend(keys)

        self.auth = SimpleNamespace(admin=_Admin(self))
        self.storage = SimpleNamespace(from_=lambda _name: _Bucket(self))

    def table(self, name: str):
        return FakeResetQuery(self.data.setdefault(name, []), name)


def _enable_dev_guard(monkeypatch, *, bootstrap_email: str = "admin@dev.org"):
    s = get_settings()
    ref = s.supabase_project_ref or "isolatedtestref"
    monkeypatch.setattr(s, "app_env", "development")
    monkeypatch.setattr(s, "allow_dev_factory_reset", True)
    monkeypatch.setattr(s, "allowed_dev_supabase_ref", ref)
    monkeypatch.setattr(s, "bootstrap_admin_email", bootstrap_email)
    monkeypatch.setattr(s, "bootstrap_admin_user_id", "")
    return s


def test_guard_blocks_production_mismatch_and_missing_ref(monkeypatch):
    sb = FakeResetSb()
    s = get_settings()

    # Production blocked
    monkeypatch.setattr(s, "app_env", "production")
    monkeypatch.setattr(s, "allow_dev_factory_reset", True)
    monkeypatch.setattr(s, "allowed_dev_supabase_ref", s.supabase_project_ref or "ref")
    assert build_factory_reset_preview(sb, "u-boot-admin")["allowed_for_reset"] is False

    # Empty allowed_dev_supabase_ref blocked
    monkeypatch.setattr(s, "app_env", "development")
    monkeypatch.setattr(s, "allowed_dev_supabase_ref", "")
    assert build_factory_reset_preview(sb, "u-boot-admin")["allowed_for_reset"] is False

    # Mismatched ref blocked
    monkeypatch.setattr(s, "allowed_dev_supabase_ref", "wrong-project-ref")
    if s.supabase_project_ref:
        assert build_factory_reset_preview(sb, "u-boot-admin")["allowed_for_reset"] is False


def test_mode_b_requires_bootstrap_admin_and_blocks_stale_or_expired_preview(monkeypatch):
    sb = FakeResetSb()
    _enable_dev_guard(monkeypatch, bootstrap_email="")

    # Missing bootstrap admin blocks Mode B
    prev = build_factory_reset_preview(sb, "u-boot-admin", mode=MODE_FULL_DEV_RESET, current_hospital_id="h-real")
    assert prev["allowed_for_reset"] is False
    with pytest.raises(PermissionError):
        execute_factory_reset(
            sb,
            current_admin_id="u-boot-admin",
            current_hospital_id="h-real",
            admin_name="Admin",
            confirmation_phrase=REQUIRED_CONFIRMATION_PHRASE,
            confirm_dev_project=True,
            confirm_records_deletion=True,
            mode=MODE_FULL_DEV_RESET,
        )

    # Enable bootstrap admin
    _enable_dev_guard(monkeypatch, bootstrap_email="admin@dev.org")
    prev_ok = build_factory_reset_preview(sb, "u-boot-admin", mode=MODE_FULL_DEV_RESET, current_hospital_id="h-real")
    assert prev_ok["allowed_for_reset"] is True
    # Unknown account flagged and NOT in deletion set
    assert any("not explicitly tagged" in w for w in prev_ok["warnings"])

    # Wrong confirmation phrase rejected
    with pytest.raises(ValueError):
        execute_factory_reset(
            sb,
            current_admin_id="u-boot-admin",
            current_hospital_id="h-real",
            admin_name="Admin",
            confirmation_phrase="WRONG PHRASE",
            confirm_dev_project=True,
            confirm_records_deletion=True,
            mode=MODE_FULL_DEV_RESET,
        )

    # Expired preview rejected
    with pytest.raises(ValueError, match="expired"):
        execute_factory_reset(
            sb,
            current_admin_id="u-boot-admin",
            current_hospital_id="h-real",
            admin_name="Admin",
            confirmation_phrase=REQUIRED_CONFIRMATION_PHRASE,
            confirm_dev_project=True,
            confirm_records_deletion=True,
            mode=MODE_FULL_DEV_RESET,
            preview_hash=prev_ok["preview_hash"],
            preview_expires_at=(datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat(),
        )

    # Stale preview hash rejected
    sb.data["patients"].append({"id": "p-new", "hospital_id": "h-real"})
    with pytest.raises(RuntimeError, match="PREVIEW_STALE"):
        execute_factory_reset(
            sb,
            current_admin_id="u-boot-admin",
            current_hospital_id="h-real",
            admin_name="Admin",
            confirmation_phrase=REQUIRED_CONFIRMATION_PHRASE,
            confirm_dev_project=True,
            confirm_records_deletion=True,
            mode=MODE_FULL_DEV_RESET,
            preview_hash=prev_ok["preview_hash"],
        )


def test_mode_b_full_reset_preserves_config_unknown_users_and_reports_results(monkeypatch):
    sb = FakeResetSb()
    _enable_dev_guard(monkeypatch, bootstrap_email="admin@dev.org")
    prev = build_factory_reset_preview(sb, "u-boot-admin", mode=MODE_FULL_DEV_RESET, current_hospital_id="h-real")

    res = execute_factory_reset(
        sb,
        current_admin_id="u-boot-admin",
        current_hospital_id="h-real",
        admin_name="Admin",
        confirmation_phrase=REQUIRED_CONFIRMATION_PHRASE,
        confirm_dev_project=True,
        confirm_records_deletion=True,
        mode=MODE_FULL_DEV_RESET,
        preview_hash=prev["preview_hash"],
        preview_expires_at=prev["preview_expires_at"],
    )
    assert res["status"] == "completed"
    assert res["storage_objects_removed"] == 1
    assert sb.removed_storage == ["demo/f1.pdf"]

    # Operational tables cleared cleanly for the dev workspace (and demo rows cascaded in real Postgres)
    for tbl in ["appointments", "admissions", "invoices", "payment_records", "prescriptions", "invitations", "demo_sessions"]:
        assert sb.data[tbl] == []
    assert [p for p in sb.data["patients"] if p["hospital_id"] == "h-real"] == []

    # Master config, bed definitions, bootstrap admin & unknown auth user ALL preserved
    assert [h["id"] for h in sb.data["hospitals"]] == ["h-real"]
    assert len(sb.data["departments"]) == 1
    assert len(sb.data["wards"]) == 1
    assert len(sb.data["beds"]) == 1
    assert sb.data["beds"][0]["status"] == "available"
    assert sb.data["beds"][0]["current_admission_id"] is None
    assert len(sb.data["checklist_rules"]) == 1
    remaining_emails = {u.email for u in sb.auth_users}
    assert "admin@dev.org" in remaining_emails
    assert "other@dev.org" in remaining_emails
    assert "judge@demo.wardrelay" not in remaining_emails

    # Persistent reset report saved outside target data
    assert len(sb.data["maintenance_reset_reports"]) == 1
    assert sb.data["maintenance_reset_reports"][0]["final_status"] == "completed"

    # Migrations 001..009 preserved
    mig = get_migration_audit()
    assert mig["total_migrations"] == 9


def test_mode_b_reports_partial_failure_accurately(monkeypatch):
    sb = FakeResetSb(fail_auth_delete=True)
    _enable_dev_guard(monkeypatch, bootstrap_email="admin@dev.org")
    res = execute_factory_reset(
        sb,
        current_admin_id="u-boot-admin",
        current_hospital_id="h-real",
        admin_name="Admin",
        confirmation_phrase=REQUIRED_CONFIRMATION_PHRASE,
        confirm_dev_project=True,
        confirm_records_deletion=True,
        mode=MODE_FULL_DEV_RESET,
    )
    assert res["status"] == "partial_failure"
    assert res["auth_users_handled"]["failed"] == 1
    assert len(res["failed_operations"]) == 1
    assert sb.data["maintenance_reset_reports"][0]["final_status"] == "partial_failure"


def test_mode_a_preserves_real_operational_data(monkeypatch):
    sb = FakeResetSb()
    _enable_dev_guard(monkeypatch)
    res = execute_factory_reset(
        sb,
        current_admin_id="u-boot-admin",
        current_hospital_id="h-real",
        admin_name="Admin",
        confirmation_phrase=REQUIRED_CONFIRMATION_PHRASE,
        confirm_dev_project=True,
        confirm_records_deletion=True,
        mode=MODE_CLEAR_DEMO,
        include_test_auth_users=True,
    )
    assert res["status"] == "completed"
    # Real dev hospital operational data stays untouched in Mode A
    assert any(p["id"] == "p-dev" for p in sb.data["patients"])
    assert len(sb.data["appointments"]) == 1
    assert [i["id"] for i in sb.data["invitations"]] == ["i-pend"]
    # Demo hospital & sessions deleted
    assert [h["id"] for h in sb.data["hospitals"]] == ["h-real"]
    assert sb.data["demo_sessions"] == []
