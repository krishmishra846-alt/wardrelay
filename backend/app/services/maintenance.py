import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional
from supabase import Client
from app.core.config import get_settings

REQUIRED_CONFIRMATION_PHRASE = "RESET WARDRELAY DEVELOPMENT DATA"
_ALLOWED_DEV_ENVS = {"development", "dev", "test", "local"}


def evaluate_factory_reset_guard() -> tuple[bool, Optional[str]]:
    """Fail-closed server-side environment verification for destructive factory reset."""
    settings = get_settings()
    env = settings.app_env.strip().lower()
    if env not in _ALLOWED_DEV_ENVS:
        return False, f"Factory reset is disabled when APP_ENV='{settings.app_env}'. Only development/test environments are permitted."
    if not settings.allow_dev_factory_reset:
        return False, "ALLOW_DEV_FACTORY_RESET is false. Explicitly enable it only in a dedicated development environment."
    actual_ref = settings.supabase_project_ref
    allowed_ref = settings.allowed_dev_supabase_ref.strip()
    if settings.supabase_configured and (not allowed_ref or actual_ref != allowed_ref):
        return (
            False,
            "Supabase project reference does not match ALLOWED_DEV_SUPABASE_REF. Reset aborted for safety.",
        )
    return True, None


def _is_test_auth_user(sb_user, protected_user_id: str) -> bool:
    uid = str(getattr(sb_user, "id", ""))
    if not uid or uid == protected_user_id:
        return False
    email = (getattr(sb_user, "email", None) or "").strip().lower()
    app_meta = getattr(sb_user, "app_metadata", None) or {}
    if app_meta.get("is_test_account") is True:
        return True
    if email.endswith("@demo.wardrelay") or email.endswith("@test.wardrelay"):
        return True
    return False


def build_factory_reset_preview(sb: Client, current_admin_id: str) -> dict:
    """Dry-run preview counting ONLY synthetic/demo/test records — deletes nothing."""
    settings = get_settings()
    allowed, reason = evaluate_factory_reset_guard()

    demo_hosps = sb.table("hospitals").select("id, name, is_demo").eq("is_demo", True).execute().data or []
    demo_hosp_ids = [h["id"] for h in demo_hosps]
    demo_sessions = sb.table("demo_sessions").select("id").execute().data or []

    demo_cases = 0
    demo_tasks = 0
    demo_documents = 0
    demo_patients = 0
    if demo_hosp_ids:
        demo_cases = len(sb.table("discharge_cases").select("id").in_("hospital_id", demo_hosp_ids).execute().data or [])
        demo_tasks = len(sb.table("tasks").select("id").in_("hospital_id", demo_hosp_ids).execute().data or [])
        demo_documents = len(sb.table("documents").select("id").in_("hospital_id", demo_hosp_ids).execute().data or [])
        demo_patients = len(sb.table("patients").select("id").in_("hospital_id", demo_hosp_ids).execute().data or [])

    stale_invs = (
        sb.table("invitations")
        .select("id, status")
        .in_("status", ["expired", "revoked"])
        .execute()
        .data
        or []
    )

    test_users = []
    try:
        for u in sb.auth.admin.list_users():
            if _is_test_auth_user(u, current_admin_id):
                test_users.append({"id": str(u.id), "email": getattr(u, "email", "")})
    except Exception:
        pass

    return {
        "environment": settings.app_env,
        "supabase_project_ref": settings.supabase_project_ref or "unconfigured",
        "allowed_for_reset": allowed,
        "refusal_reason": reason,
        "required_confirmation_phrase": REQUIRED_CONFIRMATION_PHRASE,
        "counts": {
            "demo_hospitals": len(demo_hosps),
            "demo_sessions": len(demo_sessions),
            "synthetic_patients": demo_patients,
            "synthetic_cases": demo_cases,
            "demo_tasks": demo_tasks,
            "demo_documents": demo_documents,
            "expired_or_revoked_invitations": len(stale_invs),
            "test_auth_users": len(test_users),
        },
        "test_auth_user_emails": [u["email"] for u in test_users],
        "preserved_guarantee": "Real hospitals (is_demo=false), active staff, real patients, current Administrator, and applied SQL migrations are never removed.",
    }


def execute_factory_reset(
    sb: Client,
    current_admin_id: str,
    current_hospital_id: str,
    admin_name: str,
    confirmation_phrase: str,
    confirm_acknowledged: bool,
    include_test_auth_users: bool = False,
) -> dict:
    """Safely reset ONLY synthetic/demo/test data after backup and double confirmation."""
    allowed, reason = evaluate_factory_reset_guard()
    if not allowed:
        raise PermissionError(reason or "Factory reset is not permitted in this environment.")
    if not confirm_acknowledged or confirmation_phrase.strip() != REQUIRED_CONFIRMATION_PHRASE:
        raise ValueError(f"Confirmation failed. Type exactly: {REQUIRED_CONFIRMATION_PHRASE}")

    preview = build_factory_reset_preview(sb, current_admin_id)
    demo_hosps = sb.table("hospitals").select("id, name, is_demo").eq("is_demo", True).execute().data or []
    demo_hosp_ids = [h["id"] for h in demo_hosps]

    # Step 1: Write and verify readable non-secret backup JSON
    backup_dir = Path(__file__).resolve().parents[2] / ".data" / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup_path = backup_dir / f"factory_reset_{ts}.json"
    backup_payload = {
        "created_at": ts,
        "environment": preview["environment"],
        "supabase_project_ref": preview["supabase_project_ref"],
        "preview_counts": preview["counts"],
        "demo_hospitals": demo_hosps,
    }
    backup_path.write_text(json.dumps(backup_payload, indent=2), encoding="utf-8")
    # Validate readability
    json.loads(backup_path.read_text(encoding="utf-8"))

    removed = {
        "demo_sessions": 0,
        "demo_hospitals": 0,
        "expired_or_revoked_invitations": 0,
        "test_auth_users": 0,
    }

    # Step 2: Remove demo sessions & demo hospitals (ON DELETE CASCADE cleans demo cases/tasks/docs)
    ds_res = sb.table("demo_sessions").delete().neq("id", "00000000-0000-0000-0000-000000000000").execute()
    removed["demo_sessions"] = len(ds_res.data or [])

    if demo_hosp_ids:
        dh_res = sb.table("hospitals").delete().eq("is_demo", True).in_("id", demo_hosp_ids).execute()
        removed["demo_hospitals"] = len(dh_res.data or [])

    # Step 3: Remove expired/revoked invitations (leaves pending/accepted intact)
    inv_res = sb.table("invitations").delete().in_("status", ["expired", "revoked"]).execute()
    removed["expired_or_revoked_invitations"] = len(inv_res.data or [])

    # Step 4: Optionally delete ONLY explicitly tagged test/demo Auth users via Admin API
    if include_test_auth_users:
        for u in sb.auth.admin.list_users():
            if _is_test_auth_user(u, current_admin_id):
                sb.auth.admin.delete_user(str(u.id))
                removed["test_auth_users"] += 1

    # Step 5: Record maintenance audit event on real Admin hospital
    try:
        sb.table("audit_events").insert(
            {
                "hospital_id": current_hospital_id,
                "actor_id": current_admin_id,
                "actor_name": admin_name,
                "actor_role": "administrator",
                "event_type": "factory_reset_executed",
                "summary": f"Development factory reset executed (demo hospitals: {removed['demo_hospitals']}, demo sessions: {removed['demo_sessions']}, test auth users: {removed['test_auth_users']})",
                "is_mock": False,
                "created_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            }
        ).execute()
    except Exception:
        pass

    return {
        "status": "completed",
        "backup_file": backup_path.name,
        "removed": removed,
        "preserved_real_admin": current_admin_id,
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
