import base64
import os
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.core.config import get_settings
from app.services.maintenance import (
    COMPLETE_WIPE_CONFIRMATION_PHRASE,
    MODE_COMPLETE_WIPE,
    _COMPLETE_WIPE_TABLES_FK_ORDER,
    _RESET_LOCK,
    build_factory_reset_preview,
    discover_unclassified_tables,
    execute_factory_reset,
    get_migration_audit,
)


class WipeQuery:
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

    def limit(self, _n):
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


class WipeSb:
    def __init__(self, *, fail_storage: bool = False):
        self.data: dict[str, list[dict]] = {t: [] for t in _COMPLETE_WIPE_TABLES_FK_ORDER}
        self.data["maintenance_reset_reports"] = []
        # Populate representative data across all major domains
        self.data["hospitals"] = [
            {"id": "h-real", "name": "Old Hospital", "is_demo": False},
            {"id": "h-demo", "name": "Demo Hospital", "is_demo": True},
        ]
        self.data["departments"] = [{"id": "d1", "hospital_id": "h-real", "name": "Nursing"}]
        self.data["memberships"] = [
            {"id": "m1", "hospital_id": "h-real", "user_id": "u-boot", "role": "administrator"},
            {"id": "m2", "hospital_id": "h-real", "user_id": "u-nurse", "role": "nurse"},
        ]
        self.data["patients"] = [{"id": "p1", "hospital_id": "h-real"}]
        self.data["invitations"] = [{"id": "i1", "hospital_id": "h-real", "status": "accepted"}]
        self.data["mail_integrations"] = [
            {"id": "mi1", "hospital_id": "h-real", "sender_email": "ops@gmail.com", "encrypted_refresh_token": "v1:secret"}
        ]
        self.data["oauth_states"] = [{"state_hash": "hash1", "hospital_id": "h-real"}]
        self.data["invitation_email_outbox"] = [{"id": "eo1", "hospital_id": "h-real"}]
        self.data["demo_sessions"] = [{"id": "ds1", "hospital_id": "h-demo"}]
        self.data["audit_events"] = [{"id": "ae1", "hospital_id": "h-real"}]
        self.data["beds"] = [{"id": "b1", "hospital_id": "h-real"}]
        self.data["wards"] = [{"id": "w1", "hospital_id": "h-real"}]

        self.auth_users = [
            SimpleNamespace(id="u-boot", email="boot@wardrelay.org", app_metadata={}),
            SimpleNamespace(id="u-nurse", email="nurse@wardrelay.org", app_metadata={}),
            SimpleNamespace(id="u-patient", email="patient@gmail.com", app_metadata={}),
        ]
        self.storage_objects = {
            "case-documents": [
                {"name": "h-real", "id": None},
            ],
            "case-documents/h-real": [
                {"name": "doc1.pdf", "id": "obj-1"},
                {"name": "doc2.pdf", "id": "obj-2"},
            ],
        }
        self.removed_storage = []

        class _Admin:
            def __init__(self, outer):
                self.outer = outer

            def list_users(self):
                return list(self.outer.auth_users)

            def delete_user(self, uid):
                self.outer.auth_users = [u for u in self.outer.auth_users if str(u.id) != str(uid)]

        class _Bucket:
            def __init__(self, outer, name):
                self.outer = outer
                self.name = name

            def list(self, prefix=""):
                key = f"{self.name}/{prefix}".strip("/") if prefix else self.name
                return list(self.outer.storage_objects.get(key, []))

            def remove(self, keys):
                if fail_storage:
                    raise RuntimeError("Simulated storage error")
                self.outer.removed_storage.extend(keys)

        class _Storage:
            def __init__(self, outer):
                self.outer = outer

            def list_buckets(self):
                return [SimpleNamespace(name="case-documents")]

            def from_(self, name):
                return _Bucket(self.outer, name)

        self.auth = SimpleNamespace(admin=_Admin(self))
        self.storage = _Storage(self)

    def table(self, name: str):
        return WipeQuery(self.data.setdefault(name, []), name)


def _enable_dev_wipe(monkeypatch, *, bootstrap_email="boot@wardrelay.org"):
    s = get_settings()
    ref = s.supabase_project_ref or "devwipe-ref"
    monkeypatch.setattr(s, "app_env", "development")
    monkeypatch.setattr(s, "allow_dev_factory_reset", True)
    monkeypatch.setattr(s, "allowed_dev_supabase_ref", ref)
    monkeypatch.setattr(s, "bootstrap_admin_email", bootstrap_email)
    monkeypatch.setattr(s, "bootstrap_admin_user_id", "")
    monkeypatch.setattr(s, "gmail_token_encryption_key", base64.urlsafe_b64encode(os.urandom(32)).decode("ascii"))
    return s


def test_all_migration_tables_are_classified():
    assert discover_unclassified_tables() == []
    assert discover_unclassified_tables({"brand_new_unknown_table"}) == ["brand_new_unknown_table"]


def test_complete_wipe_blocks_production_unclassified_and_missing_checkboxes(monkeypatch):
    sb = WipeSb()
    s = get_settings()
    # Production blocked
    monkeypatch.setattr(s, "app_env", "production")
    monkeypatch.setattr(s, "allow_dev_factory_reset", True)
    prev_prod = build_factory_reset_preview(sb, "u-boot", mode=MODE_COMPLETE_WIPE)
    assert prev_prod["allowed_for_reset"] is False

    # Dev enabled, but unclassified table blocks wipe
    _enable_dev_wipe(monkeypatch)
    prev_unk = build_factory_reset_preview(
        sb,
        "u-boot",
        mode=MODE_COMPLETE_WIPE,
        extra_discovered_tables={"mystery_table"},
    )
    assert prev_unk["allowed_for_reset"] is False
    assert "mystery_table" in prev_unk["unclassified_tables"]

    # Missing 4th checkbox blocked
    with pytest.raises(ValueError, match="All four confirmation checkboxes"):
        execute_factory_reset(
            sb,
            current_admin_id="u-boot",
            current_hospital_id="h-real",
            admin_name="Boot Admin",
            confirmation_phrase=COMPLETE_WIPE_CONFIRMATION_PHRASE,
            confirm_dev_project=True,
            confirm_records_deletion=True,
            confirm_backup_verified=True,
            confirm_remove_staff_and_config=False,
            mode=MODE_COMPLETE_WIPE,
        )

    # Wrong phrase blocked
    with pytest.raises(ValueError):
        execute_factory_reset(
            sb,
            current_admin_id="u-boot",
            current_hospital_id="h-real",
            admin_name="Boot Admin",
            confirmation_phrase="RESET WARDRELAY DEVELOPMENT DATA",
            confirm_dev_project=True,
            confirm_records_deletion=True,
            confirm_backup_verified=True,
            confirm_remove_staff_and_config=True,
            mode=MODE_COMPLETE_WIPE,
        )

    # Expired preview blocked
    with pytest.raises(ValueError, match="expired"):
        execute_factory_reset(
            sb,
            current_admin_id="u-boot",
            current_hospital_id="h-real",
            admin_name="Boot Admin",
            confirmation_phrase=COMPLETE_WIPE_CONFIRMATION_PHRASE,
            confirm_dev_project=True,
            confirm_records_deletion=True,
            confirm_backup_verified=True,
            confirm_remove_staff_and_config=True,
            mode=MODE_COMPLETE_WIPE,
            preview_expires_at=(datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat(),
        )


def test_complete_wipe_concurrent_lock_blocks_second_reset(monkeypatch):
    sb = WipeSb()
    _enable_dev_wipe(monkeypatch)
    assert _RESET_LOCK.acquire(blocking=False)
    try:
        with pytest.raises(RuntimeError, match="RESET_IN_PROGRESS"):
            execute_factory_reset(
                sb,
                current_admin_id="u-boot",
                current_hospital_id="h-real",
                admin_name="Boot Admin",
                confirmation_phrase=COMPLETE_WIPE_CONFIRMATION_PHRASE,
                confirm_dev_project=True,
                confirm_records_deletion=True,
                confirm_backup_verified=True,
                confirm_remove_staff_and_config=True,
                mode=MODE_COMPLETE_WIPE,
            )
    finally:
        _RESET_LOCK.release()


def test_complete_wipe_clears_all_app_data_auth_and_storage_while_preserving_bootstrap_and_migrations(monkeypatch):
    sb = WipeSb()
    _enable_dev_wipe(monkeypatch)
    prev = build_factory_reset_preview(sb, "u-boot", mode=MODE_COMPLETE_WIPE)
    assert prev["allowed_for_reset"] is True
    assert prev["application_tables_count"] == 41
    assert prev["records_to_delete"]["storage_objects"] == 2
    assert prev["records_to_delete"]["auth_users"] == 2

    res = execute_factory_reset(
        sb,
        current_admin_id="u-boot",
        current_hospital_id="h-real",
        admin_name="Boot Admin",
        confirmation_phrase=COMPLETE_WIPE_CONFIRMATION_PHRASE,
        confirm_dev_project=True,
        confirm_records_deletion=True,
        confirm_backup_verified=True,
        confirm_remove_staff_and_config=True,
        mode=MODE_COMPLETE_WIPE,
        preview_hash=prev["preview_hash"],
        preview_expires_at=prev["preview_expires_at"],
    )
    assert res["status"] == "completed"
    assert res["remaining_rows"] == {}
    assert res["storage_objects_removed"] == 2
    assert sorted(sb.removed_storage) == ["h-real/doc1.pdf", "h-real/doc2.pdf"]
    assert res["auth_users_handled"]["deleted"] == 2

    # All 40 application tables are completely empty
    for tbl in _COMPLETE_WIPE_TABLES_FK_ORDER:
        assert sb.data[tbl] == [], f"Expected {tbl} to be empty"

    # Bootstrap Auth identity survives; all other users removed
    assert [u.email for u in sb.auth_users] == ["boot@wardrelay.org"]

    # Persistent report survives outside wiped tables
    assert len(sb.data["maintenance_reset_reports"]) == 1
    assert sb.data["maintenance_reset_reports"][0]["final_status"] == "completed"

    # All 8 SQL migrations intact
    assert get_migration_audit()["total_migrations"] == 8


def test_complete_wipe_reports_partial_failure_on_storage_error(monkeypatch):
    sb = WipeSb(fail_storage=True)
    _enable_dev_wipe(monkeypatch)
    res = execute_factory_reset(
        sb,
        current_admin_id="u-boot",
        current_hospital_id="h-real",
        admin_name="Boot Admin",
        confirmation_phrase=COMPLETE_WIPE_CONFIRMATION_PHRASE,
        confirm_dev_project=True,
        confirm_records_deletion=True,
        confirm_backup_verified=True,
        confirm_remove_staff_and_config=True,
        mode=MODE_COMPLETE_WIPE,
    )
    assert res["status"] == "partial_failure"
    assert any(f["step"] == "storage:case-documents" for f in res["failed_operations"])
    assert sb.data["maintenance_reset_reports"][0]["final_status"] == "partial_failure"
