import hashlib
import json
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

from supabase import Client
from app.core.config import get_settings

REQUIRED_CONFIRMATION_PHRASE = "RESET WARDRELAY DEVELOPMENT DATA"
_ALLOWED_DEV_ENVS = {"development", "dev", "test", "local"}
MODE_CLEAR_DEMO = "clear_demo_seed"
MODE_FULL_DEV_RESET = "full_dev_workspace_reset"
VALID_MODES = {MODE_CLEAR_DEMO, MODE_FULL_DEV_RESET}
PREVIEW_TTL_MINUTES = 15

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
    """Verify the explicitly designated bootstrap administrator for Mode B."""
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
        return None, []


def _compute_preview_hash(mode: str, project_ref: str, counts: dict, test_ids: list[str]) -> str:
    canonical = json.dumps(
        {"mode": mode, "project_ref": project_ref, "counts": counts, "test_ids": sorted(test_ids)},
        sort_keys=True,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:24]


def build_factory_reset_preview(
    sb: Client,
    current_admin_id: str,
    mode: str = MODE_CLEAR_DEMO,
    current_hospital_id: Optional[str] = None,
) -> dict:
    """Dry-run preview counting exact database records to delete vs preserve — deletes nothing."""
    if mode not in VALID_MODES:
        raise ValueError(f"Unsupported reset mode: {mode}")

    settings = get_settings()
    allowed, reason = evaluate_factory_reset_guard()
    warnings: list[str] = []

    demo_hosps = sb.table("hospitals").select("id, name, is_demo").eq("is_demo", True).execute().data or []
    demo_hosp_ids = [str(h["id"]) for h in demo_hosps]
    real_hosps = sb.table("hospitals").select("id, name, is_demo").eq("is_demo", False).execute().data or []
    real_hosp_ids = [str(h["id"]) for h in real_hosps]

    demo_sessions_cnt, _ = _safe_count(sb, "demo_sessions")
    target_hosp_ids = demo_hosp_ids if mode == MODE_CLEAR_DEMO else ([current_hospital_id] if current_hospital_id else real_hosp_ids)

    bootstrap_admin, bootstrap_err = _resolve_bootstrap_admin(sb, current_admin_id)
    if mode == MODE_FULL_DEV_RESET and bootstrap_err:
        allowed = False
        reason = reason or bootstrap_err
        warnings.append(bootstrap_err)

    protected_uids = {current_admin_id}
    if bootstrap_admin:
        protected_uids.add(bootstrap_admin["id"])

    test_users = []
    unclassified_users = 0
    try:
        for u in sb.auth.admin.list_users():
            uid = str(getattr(u, "id", ""))
            if _is_test_auth_user(u, current_admin_id if mode == MODE_CLEAR_DEMO else next(iter(protected_uids))):
                if uid not in protected_uids:
                    test_users.append({"id": uid, "email": getattr(u, "email", "")})
            elif uid not in protected_uids:
                unclassified_users += 1
    except Exception:
        warnings.append("Could not inspect Auth users; Auth cleanup count may be incomplete.")

    if unclassified_users > 0:
        warnings.append(
            f"{unclassified_users} Auth account(s) are not explicitly tagged as test/demo and will be preserved automatically."
        )

    counts: dict[str, int] = {}
    records_to_delete: dict[str, int] = {}
    records_to_preserve: dict[str, object] = {
        "migration_history": "PRESERVED (001–008)",
        "rls_policies": "PRESERVED",
        "database_functions_and_triggers": "PRESERVED",
        "storage_buckets": "PRESERVED",
        "bootstrap_administrator": 1 if bootstrap_admin else 0,
        "hospital_profiles": len(real_hosps),
    }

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
            "test_auth_users": len(test_users),
        }
        records_to_delete = dict(counts)
    else:
        for tbl in _OPERATIONAL_TABLES_FK_ORDER:
            cnt, _ = _safe_count(sb, tbl, hospital_ids=target_hosp_ids)
            if cnt is not None:
                records_to_delete[tbl] = cnt
        records_to_delete["demo_hospitals"] = len(demo_hosps)
        records_to_delete["demo_sessions"] = demo_sessions_cnt or 0
        records_to_delete["test_auth_users"] = len(test_users)
        counts = dict(records_to_delete)

    # Storage object count (best effort — never silently fail unknown ownership)
    storage_objects_count = 0
    if demo_hosp_ids:
        try:
            d_rows = sb.table("documents").select("storage_key").in_("hospital_id", demo_hosp_ids).execute().data or []
            storage_objects_count = len([r for r in d_rows if r.get("storage_key")])
        except Exception:
            warnings.append("Could not inspect demo storage objects.")
    records_to_delete["storage_objects"] = storage_objects_count

    project_ref = settings.supabase_project_ref or "unconfigured"
    preview_hash = _compute_preview_hash(mode, project_ref, counts, [u["id"] for u in test_users])
    preview_expires_at = (datetime.now(timezone.utc) + timedelta(minutes=PREVIEW_TTL_MINUTES)).isoformat()

    return {
        "mode": mode,
        "environment": settings.app_env,
        "supabase_project_ref": project_ref,
        "allowed_for_reset": allowed,
        "refusal_reason": reason,
        "required_confirmation_phrase": REQUIRED_CONFIRMATION_PHRASE,
        "preview_hash": preview_hash,
        "preview_expires_at": preview_expires_at,
        "counts": counts,
        "records_to_delete": records_to_delete,
        "records_to_preserve": records_to_preserve,
        "warnings": warnings,
        "bootstrap_admin": bootstrap_admin,
        "test_auth_user_emails": [u["email"] for u in test_users],
        "preserved_guarantee": (
            "Database schema, applied SQL migrations (001–008), RLS policies, functions, triggers, "
            "storage buckets, real hospital configuration, and the protected administrator account are preserved."
        ),
    }


def _persist_reset_report(sb: Client, report: dict) -> None:
    try:
        sb.table("maintenance_reset_reports").insert(report).execute()
    except Exception:
        pass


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
    preview_hash: Optional[str] = None,
    preview_expires_at: Optional[str] = None,
) -> dict:
    """Safely execute Mode A (demo/seed) or Mode B (full dev workspace) reset after backup and double confirmation."""
    if mode not in VALID_MODES:
        raise ValueError(f"Unsupported reset mode: {mode}")

    allowed, reason = evaluate_factory_reset_guard()
    if not allowed:
        raise PermissionError(reason or "Factory reset is not permitted in this environment.")

    both_confirmed = (confirm_dev_project and confirm_records_deletion) or confirm_acknowledged
    if not both_confirmed or confirmation_phrase.strip() != REQUIRED_CONFIRMATION_PHRASE:
        raise ValueError(f"Confirmation failed. Complete both checkboxes and type exactly: {REQUIRED_CONFIRMATION_PHRASE}")

    if preview_expires_at:
        exp_dt = datetime.fromisoformat(preview_expires_at.replace("Z", "+00:00"))
        if exp_dt.tzinfo is None:
            exp_dt = exp_dt.replace(tzinfo=timezone.utc)
        if exp_dt <= datetime.now(timezone.utc):
            raise ValueError("Reset preview has expired. Run a fresh dry-run preview before executing.")

    preview = build_factory_reset_preview(
        sb,
        current_admin_id,
        mode=mode,
        current_hospital_id=current_hospital_id,
    )
    if mode == MODE_FULL_DEV_RESET and not preview.get("allowed_for_reset"):
        raise PermissionError(preview.get("refusal_reason") or "Bootstrap administrator verification failed.")

    if preview_hash and preview_hash != preview["preview_hash"]:
        raise RuntimeError("PREVIEW_STALE: Data changed since the dry-run preview was generated. Refresh preview and review again.")

    operation_id = f"WR-RESET-{uuid.uuid4().hex[:10].upper()}"
    started_at = datetime.now(timezone.utc).isoformat()
    demo_hosps = sb.table("hospitals").select("id, name, is_demo").eq("is_demo", True).execute().data or []
    demo_hosp_ids = [str(h["id"]) for h in demo_hosps]

    # Step 1: Mandatory readable non-secret backup/manifest BEFORE any deletion
    backup_dir = Path(__file__).resolve().parents[2] / ".data" / "backups"
    try:
        backup_dir.mkdir(parents=True, exist_ok=True)
        ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        backup_path = backup_dir / f"factory_reset_{mode}_{ts}_{operation_id}.json"
        backup_payload = {
            "operation_id": operation_id,
            "created_at": ts,
            "mode": mode,
            "environment": preview["environment"],
            "supabase_project_ref": preview["supabase_project_ref"],
            "preview_hash": preview["preview_hash"],
            "records_to_delete": preview["records_to_delete"],
            "records_to_preserve": preview["records_to_preserve"],
            "demo_hospitals": demo_hosps,
            "warnings": preview["warnings"],
        }
        backup_path.write_text(json.dumps(backup_payload, indent=2), encoding="utf-8")
        # Validate written backup is readable JSON
        json.loads(backup_path.read_text(encoding="utf-8"))
        backup_ref = backup_path.name
    except Exception as exc:
        raise RuntimeError(f"BACKUP_FAILED: Aborting reset because backup snapshot failed ({type(exc).__name__}).") from exc

    tables_processed: list[str] = []
    rows_removed: dict[str, int] = {}
    failed_operations: list[dict] = []
    storage_objects_removed = 0
    auth_handled = {"deleted": 0, "skipped_protected": 1, "failed": 0}

    # Step 2: Best-effort Storage API cleanup for demo documents
    if demo_hosp_ids:
        try:
            d_rows = sb.table("documents").select("storage_key").in_("hospital_id", demo_hosp_ids).execute().data or []
            keys = [str(r["storage_key"]) for r in d_rows if r.get("storage_key")]
            if keys and hasattr(sb, "storage"):
                sb.storage.from_("wardrelay-documents").remove(keys)
                storage_objects_removed = len(keys)
        except Exception as exc:
            failed_operations.append({"step": "storage_cleanup", "error": type(exc).__name__})

    # Step 3: Remove demo sessions & demo hospitals (always included in both Mode A and Mode B)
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
        # Mode B: FK-safe operational cleanup for the development workspace ONLY (preserves master config)
        for tbl in _OPERATIONAL_TABLES_FK_ORDER:
            try:
                res = sb.table(tbl).delete().eq("hospital_id", current_hospital_id).execute()
                rows_removed[tbl] = len(res.data or [])
                tables_processed.append(tbl)
            except Exception as exc:
                failed_operations.append({"step": tbl, "error": type(exc).__name__})
        # Reset bed master occupancy without deleting bed definitions
        try:
            sb.table("beds").update({"status": "available", "current_admission_id": None}).eq(
                "hospital_id", current_hospital_id
            ).execute()
            tables_processed.append("beds(reset_occupancy)")
        except Exception:
            pass

    # Step 4: Remove ONLY explicitly tagged test/demo Auth accounts via Admin Auth API
    protected_uids = {current_admin_id}
    if preview.get("bootstrap_admin"):
        protected_uids.add(str(preview["bootstrap_admin"]["id"]))
    if include_test_auth_users or mode == MODE_FULL_DEV_RESET:
        try:
            for u in sb.auth.admin.list_users():
                uid = str(getattr(u, "id", ""))
                if _is_test_auth_user(u, current_admin_id) and uid not in protected_uids:
                    try:
                        sb.auth.admin.delete_user(uid)
                        auth_handled["deleted"] += 1
                    except Exception:
                        auth_handled["failed"] += 1
                        failed_operations.append({"step": f"auth_delete:{uid[:8]}", "error": "AuthDeleteError"})
        except Exception as exc:
            failed_operations.append({"step": "auth_list", "error": type(exc).__name__})

    rows_removed["test_auth_users"] = auth_handled["deleted"]
    finished_at = datetime.now(timezone.utc).isoformat()
    final_status = "partial_failure" if failed_operations else "completed"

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
        "backup_file": backup_ref,
        "removed": rows_removed,
        "auth_users_handled": auth_handled,
        "storage_objects_removed": storage_objects_removed,
        "preserved_real_admin": current_admin_id,
        "preserved_records": preview["records_to_preserve"],
        "failed_operations": failed_operations,
        "started_at": started_at,
        "finished_at": finished_at,
    }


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
