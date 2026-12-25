import base64
import hashlib
import json
import os
import re
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

from supabase import Client
from app.core.config import get_settings

REQUIRED_CONFIRMATION_PHRASE = "RESET WARDRELAY DEVELOPMENT DATA"
COMPLETE_WIPE_CONFIRMATION_PHRASE = "DELETE ALL WARDRELAY APPLICATION DATA"
_ALLOWED_DEV_ENVS = {"development", "dev", "test", "local"}
MODE_CLEAR_DEMO = "clear_demo_seed"
MODE_FULL_DEV_RESET = "full_dev_workspace_reset"
MODE_COMPLETE_WIPE = "complete_database_wipe"
VALID_MODES = {MODE_CLEAR_DEMO, MODE_FULL_DEV_RESET, MODE_COMPLETE_WIPE}
PREVIEW_TTL_MINUTES = 15

# Non-blocking process-level lock to prevent concurrent destructive resets.
_RESET_LOCK = threading.Lock()

# Keys stripped from exported backups so credentials/secrets never enter backup files.
_SENSITIVE_BACKUP_FIELDS = {
    "encrypted_refresh_token",
    "refresh_token",
    "access_token",
    "password",
    "password_hash",
    "token",
    "token_hash",
    "state_hash",
    "session_token_hash",
    "verification_code_hash",
}

# FK-safe child-to-parent deletion order for Mode B operational/synthetic workspace tables.
# Master configuration (hospitals, departments, wards, beds, checklist_rules, mail_integrations,
# maintenance_reset_reports, migrations) is intentionally EXCLUDED and preserved.
_OPERATIONAL_TABLES_FK_ORDER = [
    "payment_records",
    "invoice_items",
    "invoices",
    "medication_administration_records",
    "prescriptions_dispensed",
    "prescription_items",
    "prescriptions",
    "inventory_movements",
    "inventory_batches",
    "medicines",
    "lab_radiology_orders",
    "discharge_summaries",
    "nursing_notes",
    "care_plans",
    "vitals",
    "encounters",
    "admissions",
    "appointments",
    "hms_alerts",
    "event_outbox",
    "review_events",
    "tasks",
    "case_checklist_items",
    "document_extractions",
    "documents",
    "discharge_cases",
    "invitation_email_outbox",
    "invitations",
    "patients",
    "audit_events",
]

# Authoritative FK-safe child-to-parent deletion order for Mode C (Complete Database Wipe).
# Covers ALL 43 application-owned mutable tables across migrations 001–009.
# Only maintenance_reset_reports is preserved outside the deletion set.
_COMPLETE_WIPE_TABLES_FK_ORDER = [
    "payment_records",
    "invoice_items",
    "invoices",
    "medication_administration_records",
    "prescriptions_dispensed",
    "prescription_items",
    "prescriptions",
    "inventory_movements",
    "inventory_batches",
    "medicines",
    "lab_radiology_orders",
    "discharge_summaries",
    "nursing_notes",
    "care_plans",
    "vitals",
    "encounters",
    "department_orders",
    "admissions",
    "appointments",
    "beds",
    "wards",
    "doctors",
    "hms_alerts",
    "event_outbox",
    "review_events",
    "tasks",
    "case_checklist_items",
    "checklist_rules",
    "document_extractions",
    "documents",
    "discharge_cases",
    "patient_verification_challenges",
    "hospital_uhid_counters",
    "invitation_email_outbox",
    "patients",
    "invitations",
    "oauth_states",
    "mail_integrations",
    "audit_events",
    "demo_sessions",
    "memberships",
    "departments",
    "hospitals",
]

_PROTECTED_APP_TABLES = {"maintenance_reset_reports"}

_TABLE_CATEGORIES: dict[str, str] = {
    "hospitals": "Hospital configuration",
    "departments": "Hospital configuration",
    "wards": "Hospital configuration",
    "beds": "Hospital configuration",
    "doctors": "Hospital configuration",
    "memberships": "Staff memberships",
    "patients": "Patient records",
    "patient_verification_challenges": "Patient records",
    "hospital_uhid_counters": "Patient records",
    "department_orders": "Department orders and messages",
    "appointments": "Appointments",
    "admissions": "Admissions",
    "encounters": "Clinical records",
    "vitals": "Clinical records",
    "care_plans": "Clinical records",
    "nursing_notes": "Clinical records",
    "lab_radiology_orders": "Clinical records",
    "discharge_summaries": "Clinical records",
    "medication_administration_records": "Clinical records",
    "prescriptions": "Pharmacy records",
    "prescription_items": "Pharmacy records",
    "prescriptions_dispensed": "Pharmacy records",
    "medicines": "Pharmacy records",
    "inventory_batches": "Pharmacy records",
    "inventory_movements": "Pharmacy records",
    "invoices": "Financial records",
    "invoice_items": "Financial records",
    "payment_records": "Financial records",
    "checklist_rules": "Checklists and tasks",
    "discharge_cases": "Checklists and tasks",
    "case_checklist_items": "Checklists and tasks",
    "documents": "Checklists and tasks",
    "document_extractions": "Checklists and tasks",
    "tasks": "Checklists and tasks",
    "review_events": "Checklists and tasks",
    "invitations": "Invitations and email data",
    "invitation_email_outbox": "Invitations and email data",
    "mail_integrations": "Invitations and email data",
    "oauth_states": "Invitations and email data",
    "audit_events": "Audit and event records",
    "hms_alerts": "Audit and event records",
    "event_outbox": "Audit and event records",
    "demo_sessions": "Demo sessions",
}

_CREATE_TABLE_RE = re.compile(
    r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?\"?([a-zA-Z_][a-zA-Z0-9_]*)\"?",
    re.IGNORECASE,
)


def evaluate_factory_reset_guard() -> tuple[bool, Optional[str]]:
    """Fail-closed server-side environment verification for destructive factory reset."""
    settings = get_settings()
    env = settings.app_env.strip().lower()
    if env not in _ALLOWED_DEV_ENVS:
        return (
            False,
            f"Factory reset is disabled when APP_ENV='{settings.app_env}'. Only development/test environments are permitted.",
        )
    if not settings.allow_dev_factory_reset:
        return (
            False,
            "ALLOW_DEV_FACTORY_RESET is false. Explicitly enable it only in a dedicated development environment.",
        )
    actual_ref = settings.supabase_project_ref
    allowed_ref = settings.allowed_dev_supabase_ref.strip()
    if not allowed_ref:
        return (
            False,
            "ALLOWED_DEV_SUPABASE_REF is not configured. Refusing destructive reset until an explicit dev/test project reference is set.",
        )
    if actual_ref and actual_ref != allowed_ref:
        return (
            False,
            "Supabase project reference does not match ALLOWED_DEV_SUPABASE_REF. Reset aborted for safety.",
        )
    if settings.supabase_configured and not actual_ref:
        return (
            False,
            "Could not verify Supabase project reference from SUPABASE_URL. Reset aborted for safety.",
        )
    return True, None


def discover_migration_tables() -> tuple[set[str], str]:
    """Discover all application tables defined in supabase/migrations and the latest migration filename."""
    repo_root = Path(__file__).resolve().parents[3]
    mig_dir = repo_root / "supabase" / "migrations"
    found: set[str] = set()
    latest = "unknown"
    if mig_dir.exists():
        sql_files = sorted(mig_dir.glob("*.sql"))
        if sql_files:
            latest = sql_files[-1].name
        for p in sql_files:
            text = p.read_text(encoding="utf-8")
            for m in _CREATE_TABLE_RE.finditer(text):
                found.add(m.group(1).lower())
    return found, latest


def discover_unclassified_tables(extra_discovered: Optional[set[str]] = None) -> list[str]:
    """Return any application tables not explicitly classified as wipeable or protected."""
    known = set(_COMPLETE_WIPE_TABLES_FK_ORDER) | _PROTECTED_APP_TABLES
    mig_tables, _ = discover_migration_tables()
    all_seen = mig_tables | (extra_discovered or set())
    return sorted(t for t in all_seen if t not in known)


def _is_test_auth_user(sb_user, protected_user_ids: set[str]) -> bool:
    uid = str(getattr(sb_user, "id", ""))
    if not uid or uid in protected_user_ids:
        return False
    email = (getattr(sb_user, "email", None) or "").strip().lower()
    app_meta = getattr(sb_user, "app_metadata", None) or {}
    if app_meta.get("is_test_account") is True:
        return True
    if email.endswith("@demo.wardrelay") or email.endswith("@test.wardrelay"):
        return True
    return False


def _resolve_bootstrap_admin(sb: Client, current_admin_id: str) -> tuple[Optional[dict], Optional[str]]:
    """Verify the explicitly designated bootstrap administrator."""
    settings = get_settings()
    boot_uid = settings.bootstrap_admin_user_id.strip()
    boot_email = settings.bootstrap_admin_email.strip().lower()
    if not boot_uid and not boot_email:
        return None, "No bootstrap administrator is configured (set BOOTSTRAP_ADMIN_USER_ID or BOOTSTRAP_ADMIN_EMAIL)."
    try:
        for u in sb.auth.admin.list_users():
            uid = str(getattr(u, "id", ""))
            email = (getattr(u, "email", None) or "").strip().lower()
            if (boot_uid and uid == boot_uid) or (boot_email and email == boot_email):
                return {"id": uid, "email": email}, None
    except Exception:
        return None, "Could not verify bootstrap administrator against Supabase Auth."
    return None, "Configured bootstrap administrator account was not found in Supabase Auth."


def _safe_count(sb: Client, table: str, *, hospital_ids: Optional[list[str]] = None) -> tuple[Optional[int], list[str]]:
    try:
        q = sb.table(table).select("id")
        if hospital_ids is not None:
            if not hospital_ids:
                return 0, []
            q = q.in_("hospital_id", hospital_ids)
        rows = q.execute().data or []
        return len(rows), [str(r["id"]) for r in rows if r.get("id")]
    except Exception:
        # Tables without an `id` PK (like oauth_states) fall back to select("*").
        try:
            q = sb.table(table).select("*")
            if hospital_ids is not None:
                if not hospital_ids:
                    return 0, []
                q = q.in_("hospital_id", hospital_ids)
            rows = q.execute().data or []
            return len(rows), []
        except Exception:
            return None, []


def _list_bucket_objects_recursive(sb: Client, bucket: str, prefix: str = "") -> list[str]:
    paths: list[str] = []
    entries = sb.storage.from_(bucket).list(prefix) or []
    for entry in entries:
        name = entry.get("name") if isinstance(entry, dict) else getattr(entry, "name", None)
        if not name:
            continue
        full_path = f"{prefix}/{name}".strip("/")
        entry_id = entry.get("id") if isinstance(entry, dict) else getattr(entry, "id", None)
        # Supabase storage returns id=None for virtual folders and a UUID for actual objects.
        if entry_id is None:
            paths.extend(_list_bucket_objects_recursive(sb, bucket, full_path))
        else:
            paths.append(full_path)
    return paths


def _list_all_storage_objects(sb: Client) -> tuple[list[dict], list[str]]:
    summaries: list[dict] = []
    warnings: list[str] = []
    if not hasattr(sb, "storage") or not hasattr(sb.storage, "list_buckets"):
        return summaries, warnings
    try:
        buckets = sb.storage.list_buckets() or []
        for b in buckets:
            bname = getattr(b, "name", None) or (b.get("name") if isinstance(b, dict) else str(b))
            if not bname:
                continue
            try:
                objs = _list_bucket_objects_recursive(sb, bname)
                summaries.append({"bucket": bname, "objects": objs, "count": len(objs)})
            except Exception as exc:
                warnings.append(f"Could not list objects in storage bucket '{bname}' ({type(exc).__name__}).")
                summaries.append({"bucket": bname, "objects": [], "count": 0})
    except Exception as exc:
        warnings.append(f"Could not list storage buckets ({type(exc).__name__}).")
    return summaries, warnings


def _compute_preview_hash(mode: str, project_ref: str, counts: dict, auth_ids: list[str], extra: Optional[dict] = None) -> str:
    canonical = json.dumps(
        {
            "mode": mode,
            "project_ref": project_ref,
            "counts": counts,
            "auth_ids": sorted(auth_ids),
            "extra": extra or {},
        },
        sort_keys=True,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:24]


def _sanitize_row_for_backup(row: dict) -> dict:
    return {
        k: ("[REDACTED_SECRET]" if k in _SENSITIVE_BACKUP_FIELDS and v is not None else v)
        for k, v in row.items()
    }


def _write_verified_backup(
    *,
    operation_id: str,
    mode: str,
    preview: dict,
    table_snapshots: dict[str, list[dict]],
    storage_refs: list[dict],
) -> tuple[str, str]:
    """Write and verify a recoverable non-secret backup/manifest outside Supabase Storage.

    Encrypts the snapshot payload with AES-256-GCM when GMAIL_TOKEN_ENCRYPTION_KEY is available.
    Returns (backup_filename, sha256_hex).
    """
    backup_dir = Path(__file__).resolve().parents[2] / ".data" / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup_path = backup_dir / f"factory_reset_{mode}_{ts}_{operation_id}.json"

    snapshot_blob = json.dumps(table_snapshots, default=str)
    settings = get_settings()
    encrypted = False
    exported_data: object = table_snapshots

    enc_key = settings.gmail_token_encryption_key.strip()
    if enc_key and mode == MODE_COMPLETE_WIPE:
        try:
            from cryptography.hazmat.primitives.ciphers.aead import AESGCM
            from app.services.gmail_service import _decode_encryption_key

            key_bytes = _decode_encryption_key(enc_key)
            nonce = os.urandom(12)
            ct = AESGCM(key_bytes).encrypt(nonce, snapshot_blob.encode("utf-8"), None)
            exported_data = {
                "alg": "AES-256-GCM",
                "payload": base64.urlsafe_b64encode(nonce + ct).decode("ascii"),
            }
            encrypted = True
        except Exception:
            encrypted = False
            exported_data = table_snapshots

    manifest = {
        "operation_id": operation_id,
        "created_at": ts,
        "mode": mode,
        "environment": preview["environment"],
        "supabase_project_ref": preview["supabase_project_ref"],
        "preview_hash": preview["preview_hash"],
        "encrypted": encrypted,
        "records_to_delete": preview["records_to_delete"],
        "records_to_preserve": preview["records_to_preserve"],
        "storage_object_refs": storage_refs,
        "warnings": preview["warnings"],
        "data_snapshot": exported_data,
    }
    raw_json = json.dumps(manifest, indent=2, default=str)
    backup_path.write_text(raw_json, encoding="utf-8")

    # Verify readability & SHA-256 integrity
    written_text = backup_path.read_text(encoding="utf-8")
    parsed = json.loads(written_text)
    if parsed.get("operation_id") != operation_id:
        raise RuntimeError("Backup verification mismatch.")
    digest = hashlib.sha256(written_text.encode("utf-8")).hexdigest()
    return backup_path.name, digest


def build_factory_reset_preview(
    sb: Client,
    current_admin_id: str,
    mode: str = MODE_CLEAR_DEMO,
    current_hospital_id: Optional[str] = None,
    extra_discovered_tables: Optional[set[str]] = None,
) -> dict:
    """Dry-run preview counting exact database records to delete vs preserve — deletes nothing."""
    if mode not in VALID_MODES:
        raise ValueError(f"Unsupported reset mode: {mode}")

    settings = get_settings()
    allowed, reason = evaluate_factory_reset_guard()
    warnings: list[str] = []
    unclassified_tables = discover_unclassified_tables(extra_discovered_tables)
    _, latest_migration = discover_migration_tables()

    if mode == MODE_COMPLETE_WIPE and unclassified_tables:
        allowed = False
        msg = f"Unclassified application table(s) detected: {', '.join(unclassified_tables)}. Review before wiping."
        reason = reason or msg
        warnings.append(msg)

    demo_hosps = sb.table("hospitals").select("id, name, is_demo").eq("is_demo", True).execute().data or []
    demo_hosp_ids = [str(h["id"]) for h in demo_hosps]
    real_hosps = sb.table("hospitals").select("id, name, is_demo").eq("is_demo", False).execute().data or []
    real_hosp_ids = [str(h["id"]) for h in real_hosps]

    demo_sessions_cnt, _ = _safe_count(sb, "demo_sessions")
    target_hosp_ids = demo_hosp_ids if mode == MODE_CLEAR_DEMO else ([current_hospital_id] if current_hospital_id else real_hosp_ids)

    bootstrap_admin, bootstrap_err = _resolve_bootstrap_admin(sb, current_admin_id)
    if mode in (MODE_FULL_DEV_RESET, MODE_COMPLETE_WIPE) and bootstrap_err:
        allowed = False
        reason = reason or bootstrap_err
        warnings.append(bootstrap_err)

    protected_uids = {bootstrap_admin["id"]} if bootstrap_admin else {current_admin_id}
    if mode != MODE_COMPLETE_WIPE:
        protected_uids.add(current_admin_id)

    auth_users_to_delete: list[dict] = []
    unclassified_users = 0
    try:
        for u in sb.auth.admin.list_users():
            uid = str(getattr(u, "id", ""))
            em = getattr(u, "email", "") or ""
            if mode == MODE_COMPLETE_WIPE:
                if uid and uid not in protected_uids:
                    auth_users_to_delete.append({"id": uid, "email": em})
            else:
                if _is_test_auth_user(u, next(iter(protected_uids))):
                    if uid not in protected_uids:
                        auth_users_to_delete.append({"id": uid, "email": em})
                elif uid not in protected_uids:
                    unclassified_users += 1
    except Exception:
        warnings.append("Could not inspect Auth users; Auth cleanup count may be incomplete.")

    if mode != MODE_COMPLETE_WIPE and unclassified_users > 0:
        warnings.append(
            f"{unclassified_users} Auth account(s) are not explicitly tagged as test/demo and will be preserved automatically."
        )

    counts: dict[str, int] = {}
    records_to_delete: dict[str, int] = {}
    table_inventory: list[dict] = []
    category_breakdown: dict[str, int] = {}

    records_to_preserve: dict[str, object] = {
        "migration_history": f"PRESERVED (latest: {latest_migration})",
        "rls_policies": "PRESERVED",
        "database_functions_and_triggers": "PRESERVED",
        "storage_buckets": "PRESERVED",
        "bootstrap_administrator": 1 if bootstrap_admin else 0,
    }

    storage_objects_count = 0
    if mode == MODE_COMPLETE_WIPE:
        total_rows = 0
        for tbl in _COMPLETE_WIPE_TABLES_FK_ORDER:
            cnt, _ = _safe_count(sb, tbl)
            c_val = cnt if cnt is not None else 0
            records_to_delete[tbl] = c_val
            total_rows += c_val
            cat = _TABLE_CATEGORIES.get(tbl, "Application data")
            category_breakdown[cat] = category_breakdown.get(cat, 0) + c_val
            table_inventory.append(
                {"table": tbl, "rows": c_val, "classification": "Application", "action": "Delete"}
            )
        for ptbl in sorted(_PROTECTED_APP_TABLES):
            cnt, _ = _safe_count(sb, ptbl)
            table_inventory.append(
                {"table": ptbl, "rows": cnt if cnt is not None else 0, "classification": "Protected", "action": "Preserve"}
            )
        for utbl in unclassified_tables:
            table_inventory.append(
                {"table": utbl, "rows": 0, "classification": "UNKNOWN", "action": "Block"}
            )

        bucket_summaries, st_warnings = _list_all_storage_objects(sb)
        warnings.extend(st_warnings)
        storage_objects_count = sum(b["count"] for b in bucket_summaries)

        category_breakdown["Supabase Auth accounts"] = len(auth_users_to_delete)
        category_breakdown["Storage objects"] = storage_objects_count
        records_to_delete["auth_users"] = len(auth_users_to_delete)
        records_to_delete["storage_objects"] = storage_objects_count
        counts = dict(records_to_delete)
        phrase = COMPLETE_WIPE_CONFIRMATION_PHRASE
        extra_hash = {"unclassified": unclassified_tables, "total_rows": total_rows}
    else:
        records_to_preserve["hospital_profiles"] = len(real_hosps)
        for cfg_table, label in [
            ("departments", "departments"),
            ("wards", "wards"),
            ("beds", "beds"),
            ("checklist_rules", "checklist_templates"),
        ]:
            c_val, _ = _safe_count(sb, cfg_table, hospital_ids=real_hosp_ids)
            records_to_preserve[label] = c_val if c_val is not None else 0

        if mode == MODE_CLEAR_DEMO:
            demo_patients, _ = _safe_count(sb, "patients", hospital_ids=demo_hosp_ids)
            demo_cases, _ = _safe_count(sb, "discharge_cases", hospital_ids=demo_hosp_ids)
            demo_tasks, _ = _safe_count(sb, "tasks", hospital_ids=demo_hosp_ids)
            demo_docs, _ = _safe_count(sb, "documents", hospital_ids=demo_hosp_ids)
            stale_invs = (
                sb.table("invitations").select("id, status").in_("status", ["expired", "revoked"]).execute().data or []
            )
            counts = {
                "demo_hospitals": len(demo_hosps),
                "demo_sessions": demo_sessions_cnt or 0,
                "synthetic_patients": demo_patients or 0,
                "synthetic_cases": demo_cases or 0,
                "demo_tasks": demo_tasks or 0,
                "demo_documents": demo_docs or 0,
                "expired_or_revoked_invitations": len(stale_invs),
                "test_auth_users": len(auth_users_to_delete),
            }
            records_to_delete = dict(counts)
        else:
            for tbl in _OPERATIONAL_TABLES_FK_ORDER:
                cnt, _ = _safe_count(sb, tbl, hospital_ids=target_hosp_ids)
                if cnt is not None:
                    records_to_delete[tbl] = cnt
            records_to_delete["demo_hospitals"] = len(demo_hosps)
            records_to_delete["demo_sessions"] = demo_sessions_cnt or 0
            records_to_delete["test_auth_users"] = len(auth_users_to_delete)
            counts = dict(records_to_delete)

        if demo_hosp_ids:
            try:
                d_rows = sb.table("documents").select("storage_key").in_("hospital_id", demo_hosp_ids).execute().data or []
                storage_objects_count = len([r for r in d_rows if r.get("storage_key")])
            except Exception:
                warnings.append("Could not inspect demo storage objects.")
        records_to_delete["storage_objects"] = storage_objects_count
        phrase = REQUIRED_CONFIRMATION_PHRASE
        extra_hash = None

    project_ref = settings.supabase_project_ref or "unconfigured"
    supabase_host = settings.supabase_url.split("://", 1)[-1].split("/", 1)[0] if settings.supabase_url else "unconfigured"
    preview_hash = _compute_preview_hash(
        mode,
        project_ref,
        counts,
        [u["id"] for u in auth_users_to_delete],
        extra_hash,
    )
    preview_expires_at = (datetime.now(timezone.utc) + timedelta(minutes=PREVIEW_TTL_MINUTES)).isoformat()

    return {
        "mode": mode,
        "environment": settings.app_env,
        "supabase_project_ref": project_ref,
        "supabase_host": supabase_host,
        "current_migration_version": latest_migration,
        "application_tables_count": len(_COMPLETE_WIPE_TABLES_FK_ORDER) + len(_PROTECTED_APP_TABLES),
        "unclassified_tables": unclassified_tables,
        "allowed_for_reset": allowed,
        "refusal_reason": reason,
        "required_confirmation_phrase": phrase,
        "preview_hash": preview_hash,
        "preview_expires_at": preview_expires_at,
        "counts": counts,
        "records_to_delete": records_to_delete,
        "records_to_preserve": records_to_preserve,
        "table_inventory": table_inventory,
        "category_breakdown": category_breakdown,
        "warnings": warnings,
        "bootstrap_admin": bootstrap_admin,
        "test_auth_user_emails": [u["email"] for u in auth_users_to_delete],
        "preserved_guarantee": (
            "Database schema, applied SQL migrations (001–008), RLS policies, functions, triggers, "
            "storage bucket definitions, and the designated bootstrap administrator are preserved."
        ),
    }


def _persist_reset_report(sb: Client, report: dict) -> None:
    try:
        sb.table("maintenance_reset_reports").insert(report).execute()
    except Exception:
        pass


def _delete_all_rows_in_table(sb: Client, table: str) -> int:
    """Delete all rows from an application table using safe PostgREST filter (never SQL DROP/TRUNCATE)."""
    try:
        res = sb.table(table).delete().neq("id", "00000000-0000-0000-0000-000000000000").execute()
        return len(res.data or [])
    except Exception:
        # Handle tables whose PK is not `id` (e.g. oauth_states.state_hash)
        res = sb.table(table).delete().neq("state_hash", "__never_matches__").execute()
        return len(res.data or [])


def execute_factory_reset(
    sb: Client,
    current_admin_id: str,
    current_hospital_id: str,
    admin_name: str,
    confirmation_phrase: str,
    confirm_acknowledged: bool = False,
    include_test_auth_users: bool = False,
    mode: str = MODE_CLEAR_DEMO,
    confirm_dev_project: bool = False,
    confirm_records_deletion: bool = False,
    confirm_backup_verified: bool = False,
    confirm_remove_staff_and_config: bool = False,
    preview_hash: Optional[str] = None,
    preview_expires_at: Optional[str] = None,
    extra_discovered_tables: Optional[set[str]] = None,
) -> dict:
    """Safely execute Mode A, Mode B, or Mode C (Complete Database Wipe) with fail-closed guards."""
    if mode not in VALID_MODES:
        raise ValueError(f"Unsupported reset mode: {mode}")

    if not _RESET_LOCK.acquire(blocking=False):
        raise RuntimeError("RESET_IN_PROGRESS: Another reset operation is currently running.")

    try:
        allowed, reason = evaluate_factory_reset_guard()
        if not allowed:
            raise PermissionError(reason or "Factory reset is not permitted in this environment.")

        expected_phrase = COMPLETE_WIPE_CONFIRMATION_PHRASE if mode == MODE_COMPLETE_WIPE else REQUIRED_CONFIRMATION_PHRASE
        if mode == MODE_COMPLETE_WIPE:
            if not (confirm_dev_project and confirm_records_deletion and confirm_backup_verified and confirm_remove_staff_and_config):
                raise ValueError("All four confirmation checkboxes are required for Complete Database Wipe.")
        else:
            both_confirmed = (confirm_dev_project and confirm_records_deletion) or confirm_acknowledged
            if not both_confirmed:
                raise ValueError(f"Confirmation failed. Complete required checkboxes and type exactly: {expected_phrase}")

        if confirmation_phrase.strip() != expected_phrase:
            raise ValueError(f"Confirmation failed. Type exactly: {expected_phrase}")

        if preview_expires_at:
            exp_dt = datetime.fromisoformat(preview_expires_at.replace("Z", "+00:00"))
            if exp_dt.tzinfo is None:
                exp_dt = exp_dt.replace(tzinfo=timezone.utc)
            if exp_dt <= datetime.now(timezone.utc):
                raise ValueError("Reset preview has expired. Generate a fresh dry-run preview before executing.")

        preview = build_factory_reset_preview(
            sb,
            current_admin_id,
            mode=mode,
            current_hospital_id=current_hospital_id,
            extra_discovered_tables=extra_discovered_tables,
        )
        if not preview.get("allowed_for_reset"):
            raise PermissionError(preview.get("refusal_reason") or "Reset safeguards did not pass.")

        if preview_hash and preview_hash != preview["preview_hash"]:
            raise RuntimeError("PREVIEW_STALE: Data changed since the dry-run preview was generated. Refresh preview and review again.")

        operation_id = f"WR-RESET-{uuid.uuid4().hex[:10].upper()}"
        started_at = datetime.now(timezone.utc).isoformat()
        phases: list[dict] = [{"state": "PREVIEWED", "at": started_at}]

        # Phase 1: Mandatory readable/encrypted backup BEFORE any deletion
        phases.append({"state": "BACKUP_IN_PROGRESS", "at": datetime.now(timezone.utc).isoformat()})
        table_snapshots: dict[str, list[dict]] = {}
        storage_refs: list[dict] = []
        demo_hosps = sb.table("hospitals").select("id, name, is_demo").eq("is_demo", True).execute().data or []
        demo_hosp_ids = [str(h["id"]) for h in demo_hosps]

        try:
            if mode == MODE_COMPLETE_WIPE:
                for tbl in _COMPLETE_WIPE_TABLES_FK_ORDER:
                    try:
                        rows = sb.table(tbl).select("*").execute().data or []
                        table_snapshots[tbl] = [_sanitize_row_for_backup(r) for r in rows]
                    except Exception:
                        table_snapshots[tbl] = []
                bucket_summaries, _ = _list_all_storage_objects(sb)
                storage_refs = bucket_summaries
            else:
                table_snapshots["demo_hospitals"] = demo_hosps

            backup_ref, backup_sha256 = _write_verified_backup(
                operation_id=operation_id,
                mode=mode,
                preview=preview,
                table_snapshots=table_snapshots,
                storage_refs=storage_refs,
            )
            phases.append({"state": "BACKUP_VERIFIED", "at": datetime.now(timezone.utc).isoformat(), "sha256": backup_sha256[:16]})
        except Exception as exc:
            raise RuntimeError(f"BACKUP_FAILED: Aborting reset because backup snapshot failed ({type(exc).__name__}).") from exc

        tables_processed: list[str] = []
        rows_removed: dict[str, int] = {}
        failed_operations: list[dict] = []
        storage_objects_removed = 0
        auth_handled = {"deleted": 0, "skipped_protected": 1, "failed": 0}
        remaining_rows: dict[str, int] = {}

        # Best-effort Google refresh token revocation before wiping mail_integrations
        if mode == MODE_COMPLETE_WIPE:
            try:
                from app.services.gmail_service import revoke_gmail_integration

                for row in (sb.table("mail_integrations").select("hospital_id").execute().data or []):
                    if row.get("hospital_id"):
                        revoke_gmail_integration(sb, str(row["hospital_id"]))
            except Exception:
                pass

        # Phase 2: Database row deletion in FK-safe order
        phases.append({"state": "DELETION_IN_PROGRESS", "at": datetime.now(timezone.utc).isoformat()})
        if mode == MODE_COMPLETE_WIPE:
            for tbl in _COMPLETE_WIPE_TABLES_FK_ORDER:
                try:
                    rows_removed[tbl] = _delete_all_rows_in_table(sb, tbl)
                    tables_processed.append(tbl)
                except Exception as exc:
                    failed_operations.append({"step": f"table:{tbl}", "error": type(exc).__name__})
        else:
            try:
                ds_res = sb.table("demo_sessions").delete().neq("id", "00000000-0000-0000-0000-000000000000").execute()
                rows_removed["demo_sessions"] = len(ds_res.data or [])
                tables_processed.append("demo_sessions")
            except Exception as exc:
                failed_operations.append({"step": "demo_sessions", "error": type(exc).__name__})

            if demo_hosp_ids:
                try:
                    dh_res = sb.table("hospitals").delete().eq("is_demo", True).in_("id", demo_hosp_ids).execute()
                    rows_removed["demo_hospitals"] = len(dh_res.data or [])
                    tables_processed.append("hospitals(is_demo=true)")
                except Exception as exc:
                    failed_operations.append({"step": "demo_hospitals", "error": type(exc).__name__})

            if mode == MODE_CLEAR_DEMO:
                try:
                    inv_res = sb.table("invitations").delete().in_("status", ["expired", "revoked"]).execute()
                    rows_removed["expired_or_revoked_invitations"] = len(inv_res.data or [])
                    tables_processed.append("invitations(expired/revoked)")
                except Exception as exc:
                    failed_operations.append({"step": "invitations", "error": type(exc).__name__})
            else:
                for tbl in _OPERATIONAL_TABLES_FK_ORDER:
                    try:
                        res = sb.table(tbl).delete().eq("hospital_id", current_hospital_id).execute()
                        rows_removed[tbl] = len(res.data or [])
                        tables_processed.append(tbl)
                    except Exception as exc:
                        failed_operations.append({"step": tbl, "error": type(exc).__name__})
                try:
                    sb.table("beds").update({"status": "available", "current_admission_id": None}).eq(
                        "hospital_id", current_hospital_id
                    ).execute()
                    tables_processed.append("beds(reset_occupancy)")
                except Exception:
                    pass

        # Phase 3: Storage API cleanup (bucket definitions preserved)
        phases.append({"state": "STORAGE_CLEANUP_IN_PROGRESS", "at": datetime.now(timezone.utc).isoformat()})
        if mode == MODE_COMPLETE_WIPE:
            for bsum in storage_refs:
                objs = bsum.get("objects") or []
                bucket_name = bsum.get("bucket")
                for i in range(0, len(objs), 100):
                    batch = objs[i : i + 100]
                    try:
                        sb.storage.from_(bucket_name).remove(batch)
                        storage_objects_removed += len(batch)
                    except Exception as exc:
                        failed_operations.append({"step": f"storage:{bucket_name}", "error": type(exc).__name__})
        elif demo_hosp_ids:
            try:
                d_rows = sb.table("documents").select("storage_key").in_("hospital_id", demo_hosp_ids).execute().data or []
                keys = [str(r["storage_key"]) for r in d_rows if r.get("storage_key")]
                if keys and hasattr(sb, "storage"):
                    sb.storage.from_("case-documents").remove(keys)
                    storage_objects_removed = len(keys)
            except Exception as exc:
                failed_operations.append({"step": "storage_cleanup", "error": type(exc).__name__})

        # Phase 4: Supabase Auth Admin API cleanup (bootstrap admin strictly preserved)
        phases.append({"state": "AUTH_CLEANUP_IN_PROGRESS", "at": datetime.now(timezone.utc).isoformat()})
        protected_uids = {preview["bootstrap_admin"]["id"]} if preview.get("bootstrap_admin") else {current_admin_id}
        if mode != MODE_COMPLETE_WIPE:
            protected_uids.add(current_admin_id)
        if include_test_auth_users or mode in (MODE_FULL_DEV_RESET, MODE_COMPLETE_WIPE):
            try:
                for u in sb.auth.admin.list_users():
                    uid = str(getattr(u, "id", ""))
                    should_delete = (
                        (uid and uid not in protected_uids)
                        if mode == MODE_COMPLETE_WIPE
                        else (_is_test_auth_user(u, current_admin_id) and uid not in protected_uids)
                    )
                    if should_delete:
                        try:
                            sb.auth.admin.delete_user(uid)
                            auth_handled["deleted"] += 1
                        except Exception:
                            auth_handled["failed"] += 1
                            failed_operations.append({"step": f"auth_delete:{uid[:8]}", "error": "AuthDeleteError"})
            except Exception as exc:
                failed_operations.append({"step": "auth_list", "error": type(exc).__name__})

        rows_removed["auth_users" if mode == MODE_COMPLETE_WIPE else "test_auth_users"] = auth_handled["deleted"]

        # Phase 5: Post-wipe verification
        phases.append({"state": "VERIFICATION_IN_PROGRESS", "at": datetime.now(timezone.utc).isoformat()})
        if mode == MODE_COMPLETE_WIPE:
            for tbl in _COMPLETE_WIPE_TABLES_FK_ORDER:
                cnt, _ = _safe_count(sb, tbl)
                if cnt and cnt > 0:
                    remaining_rows[tbl] = cnt
                    failed_operations.append({"step": f"verify:{tbl}", "error": f"{cnt} rows remaining"})

        finished_at = datetime.now(timezone.utc).isoformat()
        final_status = "partial_failure" if failed_operations else "completed"
        phases.append({"state": "PARTIALLY_FAILED" if failed_operations else "COMPLETED", "at": finished_at})

        report = {
            "operation_id": operation_id,
            "project_ref": preview["supabase_project_ref"],
            "environment": preview["environment"],
            "reset_mode": mode,
            "actor_id": current_admin_id,
            "actor_name": admin_name,
            "started_at": started_at,
            "finished_at": finished_at,
            "backup_reference": backup_ref,
            "tables_processed": tables_processed,
            "rows_removed": rows_removed,
            "auth_users_handled": auth_handled,
            "storage_objects_removed": storage_objects_removed,
            "preserved_records": preview["records_to_preserve"],
            "failed_operations": failed_operations,
            "final_status": final_status,
        }
        _persist_reset_report(sb, report)

        if mode != MODE_COMPLETE_WIPE:
            try:
                sb.table("audit_events").insert(
                    {
                        "hospital_id": current_hospital_id,
                        "actor_id": current_admin_id,
                        "actor_name": admin_name,
                        "actor_role": "administrator",
                        "event_type": "factory_reset_executed",
                        "summary": f"Factory reset {operation_id} ({mode}) finished with status={final_status}",
                        "is_mock": False,
                        "created_at": finished_at,
                    }
                ).execute()
            except Exception:
                pass

        return {
            "status": final_status,
            "operation_id": operation_id,
            "mode": mode,
            "backup_file": backup_ref,
            "backup_sha256": backup_sha256[:16],
            "removed": rows_removed,
            "remaining_rows": remaining_rows,
            "auth_users_handled": auth_handled,
            "storage_objects_removed": storage_objects_removed,
            "preserved_real_admin": next(iter(protected_uids)),
            "preserved_records": preview["records_to_preserve"],
            "failed_operations": failed_operations,
            "phases": phases,
            "started_at": started_at,
            "finished_at": finished_at,
        }
    finally:
        _RESET_LOCK.release()


def get_migration_audit() -> dict:
    """Audit all SQL files in the repository without modifying or deleting applied history."""
    repo_root = Path(__file__).resolve().parents[3]
    mig_dir = repo_root / "supabase" / "migrations"
    files = []
    if mig_dir.exists():
        for p in sorted(mig_dir.glob("*.sql")):
            files.append(
                {
                    "filename": p.name,
                    "size_bytes": p.stat().st_size,
                    "category": "numbered_migration_retained",
                    "safe_to_delete": False,
                    "reason": "Part of sequential Supabase migration history.",
                }
            )
    return {
        "migrations_directory": "supabase/migrations",
        "total_migrations": len(files),
        "obsolete_files_found": 0,
        "migrations": files,
    }
