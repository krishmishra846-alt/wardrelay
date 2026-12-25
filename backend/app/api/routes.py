import logging
import re
import secrets
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import List, Optional
from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Query, Request, Response as FastAPIResponse, UploadFile, status
from fastapi.responses import Response

from app.core.auth import (
    DEMO_COOKIE_NAME,
    DEMO_ROLE_LABELS,
    get_authenticated_identity,
    get_current_user,
    get_supabase_admin,
    hash_demo_token,
)
from app.core.config import get_settings
from app.core.date_ranges import DEFAULT_HOSPITAL_TIMEZONE, resolve_date_range
from app.core.permissions import (
    require_admin,
    require_case_creation,
    require_checklist_confirmation,
    require_clinician_review,
    require_document_upload,
    require_roles,
    require_task_assignment,
    require_task_update,
)
from app.models.schemas import (
    AIAssistRequest,
    AssignTaskRequest,
    AuthIdentity,
    CaseChecklistItem,
    CaseDocument,
    CaseStatus,
    ChecklistItemStatus,
    ChecklistRule,
    ConfirmChecklistItemRequest,
    CreateCaseRequest,
    CreateInvitationRequest,
    CreateReviewEventRequest,
    CreateTaskRequest,
    DemoRoleSwitchRequest,
    DepartmentName,
    DischargeCase,
    DocumentExtraction,
    DocumentProcessingStatus,
    ExtractionReviewRequest,
    HospitalProfile,
    HospitalProfileUpdateRequest,
    InvitationItem,
    OnboardingRequest,
    PublicContactRequest,
    ReviewEvent,
    Role,
    TaskItem,
    TaskStatus,
    UpdateChecklistRuleRequest,
    UpdateMemberRoleRequest,
    UpdateTaskRequest,
    UserContext,
)
from app.repositories.supabase_store import SupabaseStore, get_supabase_store, utc_now_iso
from app.services.ai_extractor import AIConfigurationError, compute_document_warnings, run_ai_assist, run_gemini_extraction
from app.services.checklist_engine import build_readiness_explanation, evaluate_case_readiness, recommend_missing_tasks
from app.services.demo_seeder import (
    cleanup_expired_demo_sessions,
    clear_demo_business_data,
    seed_demo_workspace,
)
from app.core.hms_permissions import require_can_invite_role
from app.models.schemas import (
    ChangeInitialPasswordRequest,
    CompleteInvitationActivationRequest,
    PrepareInvitationEmailRequest,
    SendInvitationEmailRequest,
    StaffRecoveryRequest,
    StaffRepairRequest,
)
from app.services.gmail_service import (
    STATUS_NOT_CONFIGURED,
    STATUS_SENT,
    get_public_gmail_status,
    send_hospital_email,
)
from app.services.invitation_composer import (
    compose_invitation_email,
    get_activation_url,
    get_portal_login_url,
    render_recovery_email,
    substitute_placeholders,
)
from app.services.staff_provisioning import (
    generate_staff_recovery_link,
    provision_staff_auth_account,
    rotate_staff_temp_password,
    update_staff_password,
    validate_new_password,
)
from app.services.pdf_parser import compute_sha256, extract_pdf_pages, validate_magic_bytes

router = APIRouter()
logger = logging.getLogger("wardrelay.api")
_demo_rate_limit: dict[str, list[float]] = {}
_idempotency_lock = threading.Lock()
_idempotency_cache: dict[str, tuple[float, dict]] = {}
_workspace_locks_guard = threading.Lock()
_workspace_locks: dict[str, threading.Lock] = {}
_IDEMPOTENCY_KEY_RE = re.compile(r"^[A-Za-z0-9_-]{8,128}$")

ALLOWED_EXTENSIONS = {".pdf", ".jpg", ".jpeg", ".png"}
ALLOWED_CONTENT_TYPES = {"application/pdf", "image/jpeg", "image/png"}


def _get_workspace_lock(hospital_id: str) -> threading.Lock:
    with _workspace_locks_guard:
        lock = _workspace_locks.get(hospital_id)
        if lock is None:
            lock = threading.Lock()
            _workspace_locks[hospital_id] = lock
        return lock


def _recompute_case(store: SupabaseStore, hospital_id: str, case_id: str) -> tuple[DischargeCase, List[CaseChecklistItem]]:
    case = store.get_case(hospital_id, case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    items = store.list_checklist_items(hospital_id, case.id)
    orig_by_id = {i.id: i for i in items}
    docs = store.list_documents(hospital_id, case.id)
    exts = store.list_extractions(hospital_id, case.id)
    tasks = store.list_tasks(hospital_id, case.id)

    updated_items, new_status = evaluate_case_readiness(case.status, items, docs, exts, tasks)
    for item in updated_items:
        orig = orig_by_id.get(item.id)
        if (
            orig is None
            or orig.status != item.status
            or orig.evidence_document_id != item.evidence_document_id
            or orig.evidence_label != item.evidence_label
            or orig.evidence_page != item.evidence_page
            or orig.evidence_snippet != item.evidence_snippet
            or orig.blocker_reason != item.blocker_reason
        ):
            store.update_checklist_item(
                hospital_id,
                item.id,
                {
                    "status": item.status.value,
                    "evidence_document_id": item.evidence_document_id,
                    "evidence_label": item.evidence_label,
                    "evidence_page": item.evidence_page,
                    "evidence_snippet": item.evidence_snippet,
                    "blocker_reason": item.blocker_reason,
                },
            )
    if new_status != case.status:
        store.update_case_status(hospital_id, case.id, new_status)
        case.status = new_status
        case.updated_at = utc_now_iso()
    return case, updated_items


# ---------- Judge Demo Session Lifecycle ----------
def _set_demo_cookie(response: FastAPIResponse, request: Request, raw_token: str) -> None:
    is_https = request.url.scheme == "https" or "onrender.com" in str(request.base_url)
    response.set_cookie(
        key=DEMO_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        secure=is_https,
        samesite="none" if is_https else "lax",
        max_age=12 * 3600,
        path="/",
    )


def _bg_cleanup_expired_demo_sessions() -> None:
    try:
        sb = get_supabase_admin()
        cleanup_expired_demo_sessions(sb)
    except Exception:
        pass


@router.post("/judge-demo/sessions")
def create_judge_demo_session(
    request: Request,
    response: FastAPIResponse,
    background_tasks: BackgroundTasks,
):
    request_id = getattr(request.state, "request_id", uuid.uuid4().hex[:12])
    started = time.perf_counter()

    raw_idem = request.headers.get("X-Idempotency-Key") or request.headers.get("Idempotency-Key")
    idempotency_key: Optional[str] = None
    if raw_idem is not None and raw_idem.strip():
        idempotency_key = raw_idem.strip()
        if not _IDEMPOTENCY_KEY_RE.match(idempotency_key):
            raise HTTPException(
                status_code=400,
                detail="Invalid X-Idempotency-Key format. Use 8-128 alphanumeric, hyphen, or underscore characters.",
            )

    sb = get_supabase_admin()
    now_ts = time.time()

    with _idempotency_lock:
        # Prune expired in-memory idempotency entries (> 15 min)
        expired_keys = [k for k, (ts, _) in _idempotency_cache.items() if now_ts - ts > 900.0]
        for k in expired_keys:
            _idempotency_cache.pop(k, None)

        if idempotency_key and idempotency_key in _idempotency_cache:
            _, cached = _idempotency_cache[idempotency_key]
            # Verify the cached session is still active & unrevoked, and rotate a fresh token
            now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            existing = (
                sb.table("demo_sessions")
                .select("id, hospital_id, demo_role, demo_department, expires_at")
                .eq("id", cached["session_id"])
                .eq("revoked", False)
                .gt("expires_at", now_iso)
                .limit(1)
                .execute()
            )
            if existing.data:
                ds = existing.data[0]
                fresh_token = secrets.token_urlsafe(32)
                sb.table("demo_sessions").update(
                    {"session_token_hash": hash_demo_token(fresh_token), "last_seen_at": utc_now_iso()}
                ).eq("id", ds["id"]).execute()
                _set_demo_cookie(response, request, fresh_token)
                duration_ms = int((time.perf_counter() - started) * 1000)
                logger.info(
                    "request_id=%s operation=demo_session_replay demo_mode=true resource_type=demo_session duration_ms=%d",
                    request_id,
                    duration_ms,
                )
                return {
                    **cached,
                    "role": ds["demo_role"],
                    "department": ds["demo_department"],
                    "expires_at": ds["expires_at"],
                    "demo_token": fresh_token,
                    "idempotent_replay": True,
                }

        # Check database idempotency_key column if migration 004 has been applied
        if idempotency_key:
            try:
                now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
                db_existing = (
                    sb.table("demo_sessions")
                    .select("id, hospital_id, demo_role, demo_department, expires_at")
                    .eq("idempotency_key", idempotency_key)
                    .eq("revoked", False)
                    .gt("expires_at", now_iso)
                    .limit(1)
                    .execute()
                )
                if db_existing.data:
                    ds = db_existing.data[0]
                    fresh_token = secrets.token_urlsafe(32)
                    sb.table("demo_sessions").update(
                        {"session_token_hash": hash_demo_token(fresh_token), "last_seen_at": utc_now_iso()}
                    ).eq("id", ds["id"]).execute()
                    _set_demo_cookie(response, request, fresh_token)
                    result_payload = {
                        "session_id": ds["id"],
                        "hospital_id": ds["hospital_id"],
                        "hospital_name": "Northside General (Demo)",
                        "role": ds["demo_role"],
                        "department": ds["demo_department"],
                        "expires_at": ds["expires_at"],
                        "demo_token": fresh_token,
                        "idempotent_replay": True,
                    }
                    _idempotency_cache[idempotency_key] = (now_ts, {k: v for k, v in result_payload.items() if k != "demo_token"})
                    return result_payload
            except Exception:
                # Migration 004 not yet applied; proceed with in-memory idempotency + normal creation
                pass

        client_ip = request.client.host if request.client else "unknown"
        recent = [t for t in _demo_rate_limit.get(client_ip, []) if now_ts - t < 60.0]
        if len(recent) >= 10:
            raise HTTPException(
                status_code=429,
                detail="Too many demo sessions created recently. Please wait a minute and retry.",
            )
        recent.append(now_ts)
        _demo_rate_limit[client_ip] = recent

        hosp_id = str(uuid.uuid4())
        session_id = str(uuid.uuid4())
        raw_token = secrets.token_urlsafe(32)
        token_hash = hash_demo_token(raw_token)
        expires_at = (datetime.now(timezone.utc) + timedelta(hours=12)).strftime("%Y-%m-%dT%H:%M:%SZ")

        try:
            sb.table("hospitals").insert(
                {
                    "id": hosp_id,
                    "name": "Northside General (Demo)",
                    "slug": f"demo-{uuid.uuid4().hex[:8]}",
                    "organization_type": "General Hospital (Synthetic Demo)",
                    "location": "Demo Workspace",
                    "contact_email": "demo@wardrelay.local",
                    "timezone": "Asia/Kolkata",
                    "is_demo": True,
                }
            ).execute()

            session_row = {
                "id": session_id,
                "hospital_id": hosp_id,
                "session_token_hash": token_hash,
                "demo_role": Role.administrator.value,
                "demo_department": DepartmentName.coordination.value,
                "revoked": False,
                "expires_at": expires_at,
            }
            if idempotency_key:
                try:
                    sb.table("demo_sessions").insert({**session_row, "idempotency_key": idempotency_key}).execute()
                except Exception:
                    sb.table("demo_sessions").insert(session_row).execute()
            else:
                sb.table("demo_sessions").insert(session_row).execute()

            seed_demo_workspace(sb, hosp_id, session_id)
        except Exception as exc:
            try:
                clear_demo_business_data(sb, hosp_id, session_id)
                sb.table("hospitals").delete().eq("id", hosp_id).eq("is_demo", True).execute()
            except Exception:
                pass
            logger.exception(
                "request_id=%s operation=demo_session_create_failed demo_mode=true resource_type=demo_session",
                request_id,
            )
            raise HTTPException(status_code=500, detail=f"Failed to initialize demo workspace: {exc}")

        if idempotency_key:
            _idempotency_cache[idempotency_key] = (
                now_ts,
                {
                    "session_id": session_id,
                    "hospital_id": hosp_id,
                    "hospital_name": "Northside General (Demo)",
                    "role": Role.administrator.value,
                    "department": DepartmentName.coordination.value,
                    "expires_at": expires_at,
                },
            )

    _set_demo_cookie(response, request, raw_token)
    background_tasks.add_task(_bg_cleanup_expired_demo_sessions)
    duration_ms = int((time.perf_counter() - started) * 1000)
    logger.info(
        "request_id=%s operation=demo_session_created demo_mode=true resource_type=demo_session duration_ms=%d",
        request_id,
        duration_ms,
    )

    return {
        "session_id": session_id,
        "hospital_id": hosp_id,
        "hospital_name": "Northside General (Demo)",
        "role": Role.administrator.value,
        "department": DepartmentName.coordination.value,
        "expires_at": expires_at,
        "demo_token": raw_token,
        "idempotent_replay": False,
    }


@router.get("/judge-demo/session")
def get_judge_demo_session(identity: AuthIdentity = Depends(get_authenticated_identity)):
    if not identity.is_demo:
        raise HTTPException(status_code=403, detail="Not a judge demo session.")
    return {
        "active": True,
        "session_id": identity.demo_session_id,
        "hospital_id": identity.hospital_id,
        "hospital_name": identity.hospital_name,
        "role": identity.role.value if identity.role else "administrator",
        "department": identity.department.value if identity.department else "Coordination",
        "expires_at": identity.demo_expires_at,
    }


@router.post("/judge-demo/role")
def switch_judge_demo_role(
    payload: DemoRoleSwitchRequest,
    user: UserContext = Depends(get_current_user),
):
    if not user.is_demo or not user.demo_session_id:
        raise HTTPException(
            status_code=403,
            detail="Role switching is strictly restricted to isolated Judge Demo sessions.",
        )
    sb = get_supabase_admin()
    demo_name, dept = DEMO_ROLE_LABELS[payload.role]
    sb.table("demo_sessions").update(
        {
            "demo_role": payload.role.value,
            "demo_department": dept.value,
            "last_seen_at": utc_now_iso(),
        }
    ).eq("id", user.demo_session_id).execute()
    return {
        "role": payload.role.value,
        "department": dept.value,
        "name": demo_name,
    }


@router.post("/judge-demo/reset")
def reset_judge_demo_session(request: Request, user: UserContext = Depends(get_current_user)):
    if not user.is_demo or not user.demo_session_id:
        raise HTTPException(status_code=403, detail="Reset is restricted to Judge Demo sessions.")
    request_id = getattr(request.state, "request_id", uuid.uuid4().hex[:12])
    started = time.perf_counter()
    sb = get_supabase_admin()
    with _get_workspace_lock(user.hospital_id):
        clear_demo_business_data(sb, user.hospital_id, user.demo_session_id)
        seed_demo_workspace(sb, user.hospital_id, user.demo_session_id)
    duration_ms = int((time.perf_counter() - started) * 1000)
    logger.info(
        "request_id=%s operation=demo_workspace_reset demo_mode=true resource_type=demo_workspace duration_ms=%d",
        request_id,
        duration_ms,
    )
    return {"status": "reset", "message": "Current judge demo workspace restored to initial seed state."}


@router.post("/judge-demo/exit")
def exit_judge_demo_session(
    request: Request,
    response: FastAPIResponse,
    user: UserContext = Depends(get_current_user),
):
    if not user.is_demo or not user.demo_session_id:
        raise HTTPException(status_code=403, detail="Exit demo is restricted to Judge Demo sessions.")
    request_id = getattr(request.state, "request_id", uuid.uuid4().hex[:12])
    sb = get_supabase_admin()
    with _get_workspace_lock(user.hospital_id):
        sb.table("demo_sessions").update({"revoked": True}).eq("id", user.demo_session_id).execute()
        clear_demo_business_data(sb, user.hospital_id, user.demo_session_id)
        sb.table("hospitals").delete().eq("id", user.hospital_id).eq("is_demo", True).execute()
    response.delete_cookie(key=DEMO_COOKIE_NAME, path="/")
    logger.info(
        "request_id=%s operation=demo_session_exit demo_mode=true resource_type=demo_session",
        request_id,
    )
    return {"status": "exited"}


# ---------- Auth & Onboarding ----------
@router.get("/me", response_model=AuthIdentity)
def get_me(identity: AuthIdentity = Depends(get_authenticated_identity)):
    return identity


@router.get("/invitations/pending", response_model=List[InvitationItem])
def get_my_pending_invitations(
    identity: AuthIdentity = Depends(get_authenticated_identity),
    store: SupabaseStore = Depends(get_supabase_store),
):
    if identity.is_demo:
        return []
    return store.get_pending_invitations_for_email(identity.email)


@router.post("/onboarding")
def complete_onboarding(
    payload: OnboardingRequest,
    identity: AuthIdentity = Depends(get_authenticated_identity),
    store: SupabaseStore = Depends(get_supabase_store),
):
    if identity.is_demo:
        raise HTTPException(status_code=403, detail="Onboarding is disabled inside Judge Demo sessions.")
    try:
        return store.onboard_hospital(identity, payload)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))


@router.get("/invitations/inspect")
def inspect_invitation(
    token: str = Query(..., min_length=1),
    store: SupabaseStore = Depends(get_supabase_store),
):
    return store.inspect_invitation(token)


@router.post("/invitations/{token}/accept")
def accept_invitation(
    token: str,
    identity: AuthIdentity = Depends(get_authenticated_identity),
    store: SupabaseStore = Depends(get_supabase_store),
):
    if identity.is_demo:
        raise HTTPException(status_code=403, detail="Invitations cannot be accepted from a demo session.")
    try:
        return store.accept_invitation(token, identity)
    except ValueError as exc:
        msg = str(exc).lower()
        code = 410 if ("expired" in msg or "revoked" in msg) else 409 if "already" in msg else 404
        raise HTTPException(status_code=code, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


# ---------- Dashboard ----------
def _get_hospital_timezone(store: SupabaseStore, hospital_id: str) -> str:
    if hasattr(store, "get_hospital"):
        try:
            hosp = store.get_hospital(hospital_id)
            if hosp and getattr(hosp, "timezone", None):
                return hosp.timezone
        except Exception:
            pass
    return DEFAULT_HOSPITAL_TIMEZONE


@router.get("/dashboard/summary")
def get_dashboard_summary(
    range_days: str = Query(default="today", pattern="^(today|7d|30d)$"),
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    cases = store.list_cases(user.hospital_id)
    tasks = store.list_tasks(user.hospital_id)
    docs = store.list_documents(user.hospital_id)
    audits = store.list_audit_events(user.hospital_id)
    reviews = store.list_review_events(user.hospital_id) if hasattr(store, "list_review_events") else []

    tz_name = _get_hospital_timezone(store, user.hospital_id)
    window = resolve_date_range(range_days, tz_name)

    # Current snapshot metrics (independent of date filter)
    active_count = len([c for c in cases if c.status != CaseStatus.review_acknowledged])
    blocked_count = len([c for c in cases if c.status == CaseStatus.blocked])
    ready_count = len([c for c in cases if c.status == CaseStatus.ready_for_human_review])
    overdue_tasks = [t for t in tasks if t.overdue and t.status != TaskStatus.done]
    docs_needing_review = [
        d
        for d in docs
        if d.processing_status
        in (DocumentProcessingStatus.needs_review, DocumentProcessingStatus.manual_review_required)
    ]

    # Period-filtered metrics (strict half-open [start_utc, end_utc) in hospital timezone)
    cases_created_in_period = [c for c in cases if window.contains(c.created_at)]
    tasks_completed_in_period = [
        t for t in tasks if t.status == TaskStatus.done and window.contains(t.completed_at)
    ]
    docs_uploaded_in_period = [d for d in docs if window.contains(d.created_at)]
    reviews_ack_in_period = [
        r for r in reviews if r.action == "acknowledged" and window.contains(r.created_at)
    ]
    scoped_audits = [a for a in audits if window.contains(a.created_at)]

    dept_workload = []
    for dept in (
        DepartmentName.nursing,
        DepartmentName.pharmacy,
        DepartmentName.billing,
        DepartmentName.coordination,
    ):
        dept_tasks = [t for t in tasks if t.department == dept]
        open_tasks = [t for t in dept_tasks if t.status != TaskStatus.done]
        completed_period = [t for t in tasks_completed_in_period if t.department == dept]
        dept_workload.append(
            {
                "department": dept.value,
                "open": len(open_tasks),
                "total": len(dept_tasks),
                "completed_in_period": len(completed_period),
            }
        )

    # Period-scoped activity series grouped by hospital-local calendar date
    buckets: dict[str, dict[str, int]] = {}
    for c in cases_created_in_period:
        day_str = window.local_date_str(c.created_at)
        if not day_str:
            continue
        bucket = buckets.setdefault(day_str, {"moved": 0, "blocked": 0, "completed": 0})
        if c.status in (CaseStatus.ready_for_human_review, CaseStatus.review_acknowledged):
            bucket["moved"] += 1
        elif c.status == CaseStatus.blocked:
            bucket["blocked"] += 1
    for t in tasks_completed_in_period:
        day_str = window.local_date_str(t.completed_at)
        if not day_str:
            continue
        bucket = buckets.setdefault(day_str, {"moved": 0, "blocked": 0, "completed": 0})
        bucket["completed"] += 1

    activity_series = [
        {"day": k[5:], "moved": v["moved"], "blocked": v["blocked"], "completed": v["completed"]}
        for k, v in sorted(buckets.items())
    ]

    if not cases:
        insight_text = "Your workspace is ready. Create your first discharge case or configure checklist rules to begin."
    else:
        highest_dept = max(
            dept_workload, key=lambda d: d["open"], default={"department": "Coordination", "open": 0}
        )
        insight_text = (
            f"Current snapshot: {blocked_count} case(s) blocked; {highest_dept['department']} has "
            f"{highest_dept['open']} open task(s). {window.range_label}: {len(cases_created_in_period)} "
            f"case(s) opened and {len(tasks_completed_in_period)} task(s) completed."
        )

    return {
        "range_days": range_days,
        "range_label": window.range_label,
        "timezone": window.timezone_name,
        "window": {
            "start_utc": window.start_iso,
            "end_utc": window.end_iso,
        },
        "kpis": {
            "active_cases": active_count,
            "blocked": blocked_count,
            "ready_for_human_review": ready_count,
            "overdue_tasks": len(overdue_tasks),
        },
        "period_metrics": {
            "cases_created": len(cases_created_in_period),
            "tasks_completed": len(tasks_completed_in_period),
            "documents_uploaded": len(docs_uploaded_in_period),
            "reviews_acknowledged": len(reviews_ack_in_period),
        },
        "department_focus": {
            "department": user.department.value,
            "open_tasks": len([t for t in tasks if t.department == user.department and t.status != TaskStatus.done]),
            "overdue_tasks": len([t for t in tasks if t.department == user.department and t.status != TaskStatus.done and t.overdue]),
        },
        "activity_series": activity_series,
        "insight": insight_text,
        "needs_attention": {
            "overdue_tasks": len(overdue_tasks),
            "documents_needing_review": len(docs_needing_review),
            "overdue_items": [
                {"id": t.id, "title": t.title, "case_code": t.case_code, "department": t.department.value}
                for t in overdue_tasks[:3]
            ],
            "review_docs": [
                {"id": d.id, "filename": d.filename, "case_id": d.case_id}
                for d in docs_needing_review[:3]
            ],
        },
        "recent_cases": cases[:5],
        "department_workload": dept_workload,
        "upcoming_tasks": [t for t in tasks if t.status != TaskStatus.done][:4],
        "recent_updates": scoped_audits[:4],
    }


# ---------- Cases ----------
@router.get("/cases")
def list_cases(
    status_filter: Optional[CaseStatus] = Query(default=None, alias="status"),
    department: Optional[DepartmentName] = Query(default=None),
    sort: str = Query(default="updated_desc", pattern="^(updated_desc|case_asc|status_asc)$"),
    q: Optional[str] = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=50),
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    filtered = store.list_cases(user.hospital_id)
    if status_filter:
        filtered = [c for c in filtered if c.status == status_filter]
    if department:
        filtered = [c for c in filtered if c.owner_department == department]
    if q and q.strip():
        needle = q.strip().lower()
        filtered = [
            c
            for c in filtered
            if needle in c.case_code.lower()
            or needle in c.patient_display_name.lower()
            or needle in c.patient_code.lower()
            or needle in c.ward.lower()
            or needle in c.assigned_coordinator.lower()
        ]
    if sort == "case_asc":
        filtered = sorted(filtered, key=lambda c: c.case_code)
    elif sort == "status_asc":
        filtered = sorted(filtered, key=lambda c: c.status.value)
    else:
        filtered = sorted(filtered, key=lambda c: c.updated_at, reverse=True)
    total = len(filtered)
    start = (page - 1) * page_size
    return {
        "items": filtered[start : start + page_size],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("/cases", response_model=DischargeCase, status_code=status.HTTP_201_CREATED)
def create_case(
    payload: CreateCaseRequest,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    require_case_creation(user)
    existing = store.list_cases(user.hospital_id)
    if any(c.admission_reference.lower() == payload.admission_reference.strip().lower() for c in existing):
        raise HTTPException(status_code=409, detail="Admission reference already exists in this hospital.")

    next_num = 1001 + len(existing)
    case_code = f"WR-{next_num}"
    case_id = str(uuid.uuid4())
    now = utc_now_iso()

    new_case = store.create_case(
        user.hospital_id,
        {
            "id": case_id,
            "hospital_id": user.hospital_id,
            "case_code": case_code,
            "patient_display_name": payload.patient_display_name.strip(),
            "patient_code": payload.patient_code.strip(),
            "ward": payload.ward.strip(),
            "bed": payload.bed.strip(),
            "admission_reference": payload.admission_reference.strip(),
            "assigned_coordinator": payload.assigned_coordinator.strip(),
            "status": CaseStatus.pending.value,
            "owner_department": DepartmentName.coordination.value,
            "created_at": now,
            "updated_at": now,
        },
    )

    rules = [r for r in store.list_rules(user.hospital_id) if r.active]
    for rule in rules:
        store.insert_checklist_item(
            {
                "id": str(uuid.uuid4()),
                "hospital_id": user.hospital_id,
                "case_id": case_id,
                "rule_id": rule.id,
                "title": rule.title,
                "description": rule.description,
                "requirement_type": rule.requirement_type,
                "document_type": rule.document_type.value if rule.document_type else None,
                "owner_department": rule.owner_department.value,
                "required": rule.required,
                "status": ChecklistItemStatus.not_found.value,
            }
        )

    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="case_created",
        summary=f"Created discharge case {case_code}",
        case_id=case_id,
        case_code=case_code,
    )
    return new_case


@router.get("/cases/{case_id}")
def get_case_detail(
    case_id: str,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    case = store.get_case(user.hospital_id, case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    items = store.list_checklist_items(user.hospital_id, case.id)
    tasks = store.list_tasks(user.hospital_id, case.id)
    return {
        "case": case,
        "documents": store.list_documents(user.hospital_id, case.id),
        "checklist_items": items,
        "tasks": tasks,
        "timeline": store.list_audit_events(user.hospital_id, case.id),
        "review_events": store.list_review_events(user.hospital_id, case.id),
        "readiness_explanation": build_readiness_explanation(case.status, items, tasks),
        "recommended_tasks": recommend_missing_tasks(case, items, tasks),
    }


# ---------- Documents ----------
@router.get("/documents")
def list_all_documents(
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    docs = store.list_documents(user.hospital_id)
    cases = store.list_cases(user.hospital_id)
    case_map = {c.id: c.case_code for c in cases}
    return [{**d.model_dump(), "case_code": case_map.get(d.case_id, "")} for d in docs]


@router.get("/cases/{case_id}/documents")
def list_case_documents(
    case_id: str,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    case = store.get_case(user.hospital_id, case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    return store.list_documents(user.hospital_id, case.id)


@router.post("/cases/{case_id}/documents", response_model=CaseDocument, status_code=status.HTTP_201_CREATED)
async def upload_case_document(
    case_id: str,
    file: UploadFile = File(...),
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    require_document_upload(user)
    settings = get_settings()
    case = store.get_case(user.hospital_id, case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")

    filename = Path(file.filename or "document.pdf").name
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Only PDF, JPG, and PNG files are allowed.")

    raw = await file.read()
    max_bytes = settings.max_upload_mb * 1024 * 1024
    if len(raw) == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(raw) > max_bytes:
        raise HTTPException(status_code=400, detail=f"File exceeds maximum size of {settings.max_upload_mb} MB.")

    content_type = file.content_type or "application/pdf"
    if content_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(status_code=400, detail="Unsupported content type. Use PDF, JPG, or PNG.")

    if not validate_magic_bytes(raw, content_type, filename):
        raise HTTPException(status_code=400, detail="File signature does not match declared file type.")

    file_hash = compute_sha256(raw)
    existing_docs = store.list_documents(user.hospital_id, case.id)
    existing_dup = next((d for d in existing_docs if d.file_hash == file_hash), None)

    pages = []
    proc_status = DocumentProcessingStatus.not_extracted
    if ext == ".pdf":
        pages, is_readable = extract_pdf_pages(raw)
        if not is_readable:
            proc_status = DocumentProcessingStatus.manual_review_required
    else:
        pages = [{"page": 1, "text": "", "char_count": 0}]
        proc_status = DocumentProcessingStatus.manual_review_required

    doc_id = str(uuid.uuid4())
    storage_key = (
        f"demo/{user.demo_session_id}/documents/{doc_id}{ext}"
        if user.is_demo and user.demo_session_id
        else f"{user.hospital_id}/{case.id}/{uuid.uuid4().hex}{ext}"
    )
    store.upload_document_bytes(storage_key, raw, content_type)
    now = utc_now_iso()

    doc = store.insert_document(
        {
            "id": doc_id,
            "hospital_id": user.hospital_id,
            "case_id": case.id,
            "filename": filename,
            "content_type": content_type,
            "size_bytes": len(raw),
            "file_hash": file_hash,
            "storage_key": storage_key,
            "uploaded_by": user.name,
            "uploaded_by_role": user.role.value,
            "processing_status": proc_status.value,
            "is_duplicate": existing_dup is not None,
            "duplicate_of_filename": existing_dup.filename if existing_dup else None,
            "page_count": max(len(pages), 1),
            "extracted_pages": pages,
            "created_at": now,
            "updated_at": now,
        }
    )

    dup_note = f" (Duplicate hash of {existing_dup.filename})" if existing_dup else ""
    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="document_uploaded",
        summary=f"Uploaded {filename}{dup_note}",
        case_id=case.id,
        case_code=case.case_code,
    )
    return doc


@router.get("/documents/{document_id}")
def get_document_detail(
    document_id: str,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    doc = store.get_document(user.hospital_id, document_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    ext = store.get_extraction_by_doc(user.hospital_id, doc.id)
    case = store.get_case(user.hospital_id, doc.case_id)
    sibling_docs = store.list_documents(user.hospital_id, doc.case_id)
    warnings = compute_document_warnings(doc, case, ext, sibling_docs)
    return {"document": doc, "extraction": ext, "case": case, "warnings": warnings}


@router.get("/documents/{document_id}/content")
def get_document_content(
    document_id: str,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    doc = store.get_document(user.hospital_id, document_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    raw = store.download_document_bytes(doc.storage_key)
    return Response(
        content=raw,
        media_type=doc.content_type,
        headers={"Content-Disposition": f'inline; filename="{doc.filename}"'},
    )


@router.delete("/documents/{document_id}")
def delete_document(
    document_id: str,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    require_case_creation(user)
    doc = store.get_document(user.hospital_id, document_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    case = store.get_case(user.hospital_id, doc.case_id)
    store.delete_document(user.hospital_id, doc)
    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="document_deleted",
        summary=f"Deleted document {doc.filename}",
        case_id=doc.case_id,
        case_code=case.case_code if case else None,
    )
    return {"status": "deleted"}


@router.post("/documents/{document_id}/extract", response_model=DocumentExtraction)
def extract_document(
    document_id: str,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    require_document_upload(user)
    doc = store.get_document(user.hospital_id, document_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    case = store.get_case(user.hospital_id, doc.case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")

    try:
        payload, model_used, is_mock = run_gemini_extraction(
            doc.filename,
            case.case_code,
            doc.extracted_pages,
            allow_demo_fallback=user.is_demo,
        )
    except AIConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except Exception as exc:
        store.update_document(
            user.hospital_id,
            doc.id,
            {
                "processing_status": DocumentProcessingStatus.extraction_failed.value,
                "extraction_error": str(exc),
                "updated_at": utc_now_iso(),
            },
        )
        raise HTTPException(
            status_code=502,
            detail=f"AI extraction unavailable; manual review path available. ({exc})",
        )

    now = utc_now_iso()
    ext_id = doc.extraction_id or str(uuid.uuid4())
    extraction = store.upsert_extraction(
        {
            "id": ext_id,
            "document_id": doc.id,
            "case_id": case.id,
            "hospital_id": user.hospital_id,
            "document_type": payload.document_type.value,
            "case_reference": payload.case_reference,
            "document_date": payload.document_date,
            "facility_name": payload.facility_name,
            "signature_marker": payload.signature_marker.value,
            "fields_json": [f.model_dump() for f in payload.fields],
            "is_mock": is_mock,
            "model_used": model_used,
            "human_reviewed": False,
            "updated_at": now,
        }
    )

    store.update_document(
        user.hospital_id,
        doc.id,
        {
            "extraction_id": extraction.id,
            "detected_type": payload.document_type.value,
            "processing_status": DocumentProcessingStatus.needs_review.value,
            "extraction_error": None,
            "updated_at": now,
        },
    )

    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id="system-ai",
        actor_name="WardRelay AI",
        actor_role="ai_extractor",
        event_type="extraction_completed",
        summary=f"Extracted {doc.filename} as {payload.document_type.value} ({model_used})",
        case_id=case.id,
        case_code=case.case_code,
        is_mock=is_mock,
    )

    _recompute_case(store, user.hospital_id, case.id)
    return extraction


@router.patch("/extractions/{extraction_id}/review", response_model=DocumentExtraction)
def review_extraction(
    extraction_id: str,
    payload: ExtractionReviewRequest,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    require_document_upload(user)
    ext = store.get_extraction(user.hospital_id, extraction_id)
    if not ext:
        raise HTTPException(status_code=404, detail="Extraction not found")
    doc = store.get_document(user.hospital_id, ext.document_id)
    case = store.get_case(user.hospital_id, ext.case_id)

    now = utc_now_iso()
    updated = store.upsert_extraction(
        {
            "hospital_id": user.hospital_id,
            "document_id": ext.document_id,
            "case_id": ext.case_id,
            "document_type": (payload.document_type or ext.document_type).value,
            "case_reference": payload.case_reference if payload.case_reference is not None else ext.case_reference,
            "document_date": payload.document_date if payload.document_date is not None else ext.document_date,
            "signature_marker": (payload.signature_marker or ext.signature_marker).value,
            "fields_json": [f.model_dump() for f in payload.fields],
            "human_reviewed": payload.action == "confirm",
            "reviewed_by": user.name,
            "reviewed_at": now,
            "updated_at": now,
        }
    )

    if doc:
        store.update_document(
            user.hospital_id,
            doc.id,
            {
                "detected_type": updated.document_type.value,
                "processing_status": (
                    DocumentProcessingStatus.reviewed.value
                    if payload.action == "confirm"
                    else DocumentProcessingStatus.needs_review.value
                ),
                "updated_at": now,
            },
        )

    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="extraction_reviewed",
        summary=f"{'Confirmed' if payload.action == 'confirm' else 'Flagged'} extracted fields for {doc.filename if doc else ext.document_id}",
        case_id=ext.case_id,
        case_code=case.case_code if case else None,
    )

    _recompute_case(store, user.hospital_id, ext.case_id)
    return updated


# ---------- Readiness ----------
@router.get("/cases/{case_id}/readiness")
def get_case_readiness(
    case_id: str,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    case = store.get_case(user.hospital_id, case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    items = store.list_checklist_items(user.hospital_id, case.id)
    tasks = store.list_tasks(user.hospital_id, case.id)
    return {
        "case_id": case.id,
        "case_code": case.case_code,
        "status": case.status,
        "confirmed_count": len([i for i in items if i.status == ChecklistItemStatus.confirmed]),
        "total_required": len([i for i in items if i.required]),
        "readiness_explanation": build_readiness_explanation(case.status, items, tasks),
        "recommended_tasks": recommend_missing_tasks(case, items, tasks),
        "items": items,
    }


@router.post("/cases/{case_id}/readiness/recheck")
def recheck_case_readiness(
    case_id: str,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    case = store.get_case(user.hospital_id, case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    updated_case, items = _recompute_case(store, user.hospital_id, case.id)
    tasks = store.list_tasks(user.hospital_id, updated_case.id)
    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="readiness_rechecked",
        summary=f"Re-evaluated readiness: {updated_case.status.value}",
        case_id=updated_case.id,
        case_code=updated_case.case_code,
    )
    return {
        "case_id": updated_case.id,
        "case_code": updated_case.case_code,
        "status": updated_case.status,
        "confirmed_count": len([i for i in items if i.status == ChecklistItemStatus.confirmed]),
        "total_required": len([i for i in items if i.required]),
        "readiness_explanation": build_readiness_explanation(updated_case.status, items, tasks),
        "recommended_tasks": recommend_missing_tasks(updated_case, items, tasks),
        "items": items,
    }


@router.post("/checklist-items/{item_id}/confirm", response_model=CaseChecklistItem)
def confirm_checklist_item(
    item_id: str,
    payload: ConfirmChecklistItemRequest,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    items = store.list_checklist_items(user.hospital_id)
    item = next((i for i in items if i.id == item_id), None)
    if not item:
        raise HTTPException(status_code=404, detail="Checklist item not found")

    require_checklist_confirmation(user, item.owner_department)
    case = store.get_case(user.hospital_id, item.case_id)
    now = utc_now_iso()

    updates: dict = {"status": payload.status.value}
    if payload.status == ChecklistItemStatus.confirmed:
        updates["confirmed_by"] = user.name
        updates["confirmed_at"] = now
        updates["blocker_reason"] = None
    else:
        updates["blocker_reason"] = payload.note or "Returned to needs confirmation"

    updated = store.update_checklist_item(user.hospital_id, item_id, updates)
    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="checklist_confirmed",
        summary=f"Marked '{item.title}' as {payload.status.value}",
        case_id=item.case_id,
        case_code=case.case_code if case else None,
    )
    _recompute_case(store, user.hospital_id, item.case_id)
    return updated


# ---------- Tasks ----------
ALLOWED_TASK_TRANSITIONS = {
    TaskStatus.todo: {TaskStatus.in_progress, TaskStatus.done},
    TaskStatus.in_progress: {TaskStatus.done, TaskStatus.todo},
    TaskStatus.done: set(),
}


def _norm_staff_name(name: Optional[str]) -> str:
    return (name or "").replace(" (Demo)", "").strip().lower()


@router.get("/tasks")
def list_tasks(
    department: Optional[DepartmentName] = Query(default=None),
    assigned_to_me: bool = Query(default=False),
    case_id: Optional[str] = Query(default=None),
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    tasks = store.list_tasks(user.hospital_id, case_id)
    if department:
        tasks = [t for t in tasks if t.department == department]
    if assigned_to_me:
        me_norm = _norm_staff_name(user.name)
        tasks = [
            t
            for t in tasks
            if t.assigned_to == user.user_id
            or (me_norm and _norm_staff_name(t.assigned_to_name) == me_norm)
        ]
    return tasks


@router.post("/tasks", response_model=TaskItem, status_code=status.HTTP_201_CREATED)
def create_task(
    payload: CreateTaskRequest,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    require_task_assignment(user)
    case = store.get_case(user.hospital_id, payload.case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")

    if payload.checklist_item_id:
        existing_tasks = store.list_tasks(user.hospital_id, case.id)
        if any(
            t.checklist_item_id == payload.checklist_item_id and t.status != TaskStatus.done
            for t in existing_tasks
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An open task already exists for this checklist requirement.",
            )

    now = utc_now_iso()
    members = store.list_members(user.hospital_id)
    member = next((m for m in members if m.name == payload.assigned_to_name), None)

    task = store.insert_task(
        {
            "id": str(uuid.uuid4()),
            "hospital_id": user.hospital_id,
            "case_id": case.id,
            "case_code": case.case_code,
            "title": payload.title.strip(),
            "description": payload.description,
            "department": payload.department.value,
            "assigned_to": member.user_id if member else None,
            "assigned_to_name": payload.assigned_to_name or (member.name if member else None),
            "priority": payload.priority.value,
            "status": TaskStatus.todo.value,
            "due_at": payload.due_at or now,
            "overdue": False,
            "checklist_item_id": payload.checklist_item_id,
            "created_at": now,
            "updated_at": now,
        }
    )

    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="task_created",
        summary=f"Created task '{task.title}' for {task.department.value}",
        case_id=case.id,
        case_code=case.case_code,
    )
    _recompute_case(store, user.hospital_id, case.id)
    return task


@router.patch("/tasks/{task_id}", response_model=TaskItem)
def update_task(
    task_id: str,
    payload: UpdateTaskRequest,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    task = store.get_task(user.hospital_id, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")

    require_task_update(user, task.department)

    if payload.expected_status is not None and task.status != payload.expected_status:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Task '{task.title}' is currently '{task.status.value.replace('_', ' ')}' "
                f"(expected '{payload.expected_status.value.replace('_', ' ')}'). Refresh to see the latest board."
            ),
        )

    if (
        payload.status is None
        and payload.priority is None
        and payload.due_at is None
        and payload.completion_note is None
    ):
        raise HTTPException(status_code=400, detail="No valid task updates supplied.")

    if payload.status is not None:
        if payload.status == task.status:
            if payload.priority is None and payload.due_at is None and payload.completion_note is None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Task '{task.title}' is already '{task.status.value.replace('_', ' ')}'.",
                )
        elif payload.status not in ALLOWED_TASK_TRANSITIONS[task.status]:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid task transition from '{task.status.value}' to '{payload.status.value}'.",
            )

    now = utc_now_iso()
    updates: dict = {"updated_at": now}
    rollback_task_fields: dict = {
        "status": task.status.value,
        "priority": task.priority.value,
        "due_at": task.due_at,
        "overdue": task.overdue,
        "completion_note": task.completion_note,
        "completed_by": task.completed_by,
        "completed_at": task.completed_at,
        "updated_at": task.updated_at,
    }

    if payload.status is not None and payload.status != task.status:
        updates["status"] = payload.status.value
        if payload.status == TaskStatus.done:
            updates["completed_by"] = user.name
            updates["completed_at"] = now
            updates["overdue"] = False
            updates["completion_note"] = payload.completion_note or task.completion_note
        else:
            updates["completed_by"] = None
            updates["completed_at"] = None

    if payload.priority is not None:
        updates["priority"] = payload.priority.value
    if payload.due_at is not None:
        updates["due_at"] = payload.due_at
        try:
            due_dt = datetime.fromisoformat(payload.due_at.replace("Z", "+00:00"))
            updates["overdue"] = due_dt < datetime.now(timezone.utc) and (payload.status or task.status) != TaskStatus.done
        except Exception:
            pass
    if payload.completion_note is not None and "completion_note" not in updates:
        updates["completion_note"] = payload.completion_note

    updated = store.update_task(user.hospital_id, task_id, updates)
    try:
        if payload.status == TaskStatus.done and task.checklist_item_id:
            store.update_checklist_item(
                user.hospital_id,
                task.checklist_item_id,
                {
                    "status": ChecklistItemStatus.confirmed.value,
                    "confirmed_by": user.name,
                    "confirmed_at": now,
                    "blocker_reason": None,
                },
            )

        summary_parts = []
        if payload.status is not None and payload.status != task.status:
            summary_parts.append(f"status -> {updated.status.value}")
        if payload.priority is not None and payload.priority != task.priority:
            summary_parts.append(f"priority -> {updated.priority.value}")
        if payload.due_at is not None and payload.due_at != task.due_at:
            summary_parts.append(f"due -> {payload.due_at[:10]}")
        change_desc = ", ".join(summary_parts) or f"updated to {updated.status.value}"

        store.add_audit(
            hospital_id=user.hospital_id,
            actor_id=user.user_id,
            actor_name=user.name,
            actor_role=user.role.value,
            event_type="task_updated",
            summary=f"Updated '{task.title}' ({change_desc})",
            case_id=task.case_id,
            case_code=task.case_code,
        )
        _recompute_case(store, user.hospital_id, task.case_id)
    except HTTPException:
        raise
    except Exception as exc:
        try:
            store.update_task(user.hospital_id, task_id, rollback_task_fields)
        except Exception:
            pass
        raise HTTPException(
            status_code=500,
            detail=f"Failed to persist task update cleanly; reverted change. ({exc})",
        )
    return updated


@router.post("/tasks/{task_id}/assign", response_model=TaskItem)
def assign_task(
    task_id: str,
    payload: AssignTaskRequest,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    require_task_assignment(user)
    task = store.get_task(user.hospital_id, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")

    updated = store.update_task(
        user.hospital_id,
        task_id,
        {
            "assigned_to": payload.assigned_to,
            "assigned_to_name": payload.assigned_to_name,
            "updated_at": utc_now_iso(),
        },
    )
    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="task_assigned",
        summary=f"Assigned '{task.title}' to {payload.assigned_to_name}",
        case_id=task.case_id,
        case_code=task.case_code,
    )
    return updated


# ---------- Timeline, Approvals, Audit & Analytics ----------
@router.get("/cases/{case_id}/timeline")
def get_case_timeline(
    case_id: str,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    case = store.get_case(user.hospital_id, case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    return store.list_audit_events(user.hospital_id, case.id)


@router.get("/approvals")
def get_approvals_queue(
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    cases = store.list_cases(user.hospital_id)
    ready_cases = [
        c
        for c in cases
        if c.status in (CaseStatus.ready_for_human_review, CaseStatus.review_acknowledged)
    ]
    all_items = store.list_checklist_items(user.hospital_id)
    all_reviews = store.list_review_events(user.hospital_id)

    queue = []
    for c in ready_cases:
        items = [i for i in all_items if i.case_id == c.id]
        confirmed = len([i for i in items if i.status == ChecklistItemStatus.confirmed])
        reviews = [r for r in all_reviews if r.case_id == c.id]
        queue.append(
            {
                "case": c,
                "confirmed_count": confirmed,
                "total_count": len(items),
                "latest_review": reviews[0] if reviews else None,
            }
        )
    return {
        "waiting_count": len([c for c in cases if c.status == CaseStatus.ready_for_human_review]),
        "acknowledged_count": len([c for c in cases if c.status == CaseStatus.review_acknowledged]),
        "returned_count": len([r for r in all_reviews if r.action == "returned"]),
        "items": queue,
    }


@router.post("/cases/{case_id}/review-event", response_model=ReviewEvent)
def create_review_event(
    case_id: str,
    payload: CreateReviewEventRequest,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    require_clinician_review(user)
    case = store.get_case(user.hospital_id, case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")

    if payload.action == "returned" and not (payload.reason and payload.reason.strip()):
        raise HTTPException(status_code=400, detail="A reason is required when returning a packet for follow-up.")

    now = utc_now_iso()
    event = store.insert_review_event(
        {
            "id": str(uuid.uuid4()),
            "hospital_id": user.hospital_id,
            "case_id": case.id,
            "action": payload.action,
            "reason": payload.reason.strip() if payload.reason else None,
            "actor_id": user.user_id,
            "actor_name": user.name,
            "actor_role": user.role.value,
            "created_at": now,
        }
    )

    if payload.action == "acknowledged":
        store.update_case_status(user.hospital_id, case.id, CaseStatus.review_acknowledged)
        summary = f"Clinician review acknowledged for {case.case_code}"
    else:
        store.update_case_status(user.hospital_id, case.id, CaseStatus.in_progress)
        summary = f"Returned {case.case_code} for administrative follow-up: {event.reason}"
        store.insert_task(
            {
                "id": str(uuid.uuid4()),
                "hospital_id": user.hospital_id,
                "case_id": case.id,
                "case_code": case.case_code,
                "title": f"Follow-up: {(event.reason or '')[:60]}",
                "department": DepartmentName.coordination.value,
                "assigned_to_name": case.assigned_coordinator,
                "priority": "high",
                "status": TaskStatus.todo.value,
                "due_at": now,
                "overdue": False,
                "created_at": now,
                "updated_at": now,
            }
        )

    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type=f"review_{payload.action}",
        summary=summary,
        case_id=case.id,
        case_code=case.case_code,
    )
    return event


@router.get("/audit-events")
def list_audit_events(
    case_code: Optional[str] = Query(default=None),
    actor: Optional[str] = Query(default=None),
    event_type: Optional[str] = Query(default=None),
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    events = store.list_audit_events(user.hospital_id)
    if case_code and case_code.strip():
        needle = case_code.strip().lower()
        events = [e for e in events if e.case_code and needle in e.case_code.lower()]
    if actor and actor.strip():
        needle = actor.strip().lower()
        events = [e for e in events if needle in e.actor_name.lower()]
    if event_type and event_type.strip():
        needle = event_type.strip().lower()
        events = [e for e in events if needle in e.event_type.lower()]
    return events


@router.get("/analytics/summary")
def get_analytics_summary(
    range_days: str = Query(default="7d", pattern="^(today|7d|30d)$"),
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    cases = store.list_cases(user.hospital_id)
    tasks = store.list_tasks(user.hospital_id)
    items = store.list_checklist_items(user.hospital_id)

    tz_name = _get_hospital_timezone(store, user.hospital_id)
    window = resolve_date_range(range_days, tz_name)

    scoped_cases = [c for c in cases if window.contains(c.created_at)]
    moved_in_period = [
        c
        for c in cases
        if c.status in (CaseStatus.ready_for_human_review, CaseStatus.review_acknowledged)
        and window.contains(c.updated_at)
    ]
    completed_in_period = [
        t for t in tasks if t.status == TaskStatus.done and window.contains(t.completed_at)
    ]
    open_blockers = [
        i
        for i in items
        if i.status in (ChecklistItemStatus.blocked, ChecklistItemStatus.needs_confirmation, ChecklistItemStatus.not_found)
    ]

    dept_blockers = [
        {
            "department": dept.value,
            "blockers": len([i for i in open_blockers if i.owner_department == dept]),
        }
        for dept in (DepartmentName.nursing, DepartmentName.billing, DepartmentName.pharmacy, DepartmentName.coordination)
    ]

    movement_by_day = []
    if scoped_cases:
        counts: dict[str, int] = {}
        for c in scoped_cases:
            d = window.local_date_str(c.created_at)
            if d:
                counts[d] = counts.get(d, 0) + 1
        movement_by_day = [{"day": k[5:], "count": v} for k, v in sorted(counts.items())]

    median_min: Optional[int] = None
    if moved_in_period:
        durations = []
        for c in moved_in_period:
            try:
                start = datetime.fromisoformat(c.created_at.replace("Z", "+00:00"))
                end = datetime.fromisoformat(c.updated_at.replace("Z", "+00:00"))
                durations.append(max(1, int((end - start).total_seconds() // 60)))
            except Exception:
                pass
        if durations:
            durations.sort()
            median_min = durations[len(durations) // 2]

    return {
        "range_days": range_days,
        "range_label": window.range_label,
        "timezone": window.timezone_name,
        "window": {
            "start_utc": window.start_iso,
            "end_utc": window.end_iso,
        },
        "cases_opened": len(scoped_cases),
        "moved_to_review": len(moved_in_period),
        "tasks_completed": len(completed_in_period),
        "median_checklist_minutes": median_min,
        "open_blockers": len(open_blockers),
        "blockers_by_department": dept_blockers,
        "tasks_completed_by_department": [
            {
                "department": dept.value,
                "completed": len([t for t in completed_in_period if t.department == dept]),
                "open": len([t for t in tasks if t.department == dept and t.status != TaskStatus.done]),
            }
            for dept in (DepartmentName.nursing, DepartmentName.pharmacy, DepartmentName.billing, DepartmentName.coordination)
        ],
        "cases_by_status": [
            {"status": st.value, "count": len([c for c in cases if c.status == st])}
            for st in CaseStatus
        ],
        "movement_by_day": movement_by_day,
        "task_aging": [
            {"bucket": "Open", "count": len([t for t in tasks if t.status != TaskStatus.done and not t.overdue])},
            {"bucket": "Overdue", "count": len([t for t in tasks if t.status != TaskStatus.done and t.overdue])},
            {"bucket": "Done (period)", "count": len(completed_in_period)},
        ],
    }


# ---------- Settings, Hospital Profile, Team & Invitations ----------
@router.get("/settings/hospital", response_model=HospitalProfile)
def get_hospital_profile(
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    return store.get_hospital(user.hospital_id)


@router.patch("/settings/hospital", response_model=HospitalProfile)
def update_hospital_profile(
    payload: HospitalProfileUpdateRequest,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    require_admin(user, "update hospital profile")
    updated = store.update_hospital(user.hospital_id, payload.model_dump())
    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="hospital_updated",
        summary=f"Updated hospital profile '{updated.name}'",
    )
    return updated


@router.get("/settings/checklist-rules", response_model=List[ChecklistRule])
def get_checklist_rules(
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    return store.list_rules(user.hospital_id)


@router.patch("/settings/checklist-rules", response_model=ChecklistRule)
def update_checklist_rule(
    payload: UpdateChecklistRuleRequest,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    require_admin(user, "update checklist rules")
    if payload.id:
        updates = {}
        for field in ("title", "description", "requirement_type", "required", "human_confirmation_required", "active", "sort_order"):
            val = getattr(payload, field)
            if val is not None:
                updates[field] = val
        if payload.owner_department is not None:
            updates["owner_department"] = payload.owner_department.value
        if payload.document_type is not None:
            updates["document_type"] = payload.document_type.value
        rule = store.upsert_rule(user.hospital_id, payload.id, updates)
        summary = f"Updated checklist rule '{rule.title}'"
    else:
        existing = store.list_rules(user.hospital_id)
        rule = store.upsert_rule(
            user.hospital_id,
            None,
            {
                "id": str(uuid.uuid4()),
                "title": payload.title or "New administrative requirement",
                "description": payload.description or "Hospital-configured administrative rule.",
                "requirement_type": payload.requirement_type or "document_present",
                "document_type": payload.document_type.value if payload.document_type else None,
                "owner_department": (payload.owner_department or DepartmentName.coordination).value,
                "required": payload.required if payload.required is not None else True,
                "human_confirmation_required": payload.human_confirmation_required if payload.human_confirmation_required is not None else True,
                "active": payload.active if payload.active is not None else True,
                "sort_order": payload.sort_order or (len(existing) + 1),
            },
        )
        summary = f"Created checklist rule '{rule.title}'"

    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="rule_changed",
        summary=summary,
    )
    return rule


@router.get("/settings/team")
def get_team_members(
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    if user.is_demo:
        from app.models.schemas import TeamMember

        demo_roster = [
            ("demo-m-1", "Alex Morgan (Demo)", "alex.morgan@demo.wardrelay", Role.administrator, DepartmentName.coordination, "Demo Hospital Administrator"),
            ("demo-m-2", "Maya Patil", "maya.patil@demo.wardrelay", Role.ward_coordinator, DepartmentName.coordination, "Ward Coordinator"),
            ("demo-m-3", "Ravi Shah", "ravi.shah@demo.wardrelay", Role.nurse, DepartmentName.nursing, "Charge Nurse"),
            ("demo-m-4", "Ananya Khan", "ananya.khan@demo.wardrelay", Role.pharmacy, DepartmentName.pharmacy, "Clinical Pharmacist"),
            ("demo-m-5", "Sneha Rao", "sneha.rao@demo.wardrelay", Role.billing, DepartmentName.billing, "Billing Specialist"),
            ("demo-m-6", "Dr. Vikram Nair", "vikram.nair@demo.wardrelay", Role.clinician, DepartmentName.clinician, "Attending Clinician"),
        ]
        return [
            TeamMember(
                id=mid,
                hospital_id=user.hospital_id,
                user_id=mid,
                name=name,
                email=email,
                role=role,
                department=dept,
                designation=desig,
                status="active",
            )
            for mid, name, email, role, dept, desig in demo_roster
        ]
    if not user.is_demo:
        require_roles(user, [Role.administrator, Role.ward_coordinator], "view workspace team members")
    return store.list_members(user.hospital_id)


@router.patch("/settings/team/{member_id}")
def update_member_role(
    member_id: str,
    payload: UpdateMemberRoleRequest,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    require_admin(user, "modify team roles")
    members = store.list_members(user.hospital_id)
    target = next((m for m in members if m.id == member_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="Team member not found")

    updates = {}
    if payload.role is not None:
        updates["role"] = payload.role.value
    if payload.department is not None:
        updates["department"] = payload.department.value
    if payload.status is not None:
        if target.user_id == user.user_id and payload.status == "disabled":
            raise HTTPException(status_code=400, detail="Administrators cannot disable their own active membership.")
        updates["status"] = payload.status
    if payload.can_invite_operational_staff is not None:
        updates["can_invite_operational_staff"] = payload.can_invite_operational_staff
    if payload.assigned_ward_id is not None:
        updates["assigned_ward_id"] = payload.assigned_ward_id or None

    updated = store.update_member(user.hospital_id, member_id, updates)
    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="membership_updated",
        summary=f"Updated {target.name} membership ({updates})",
    )
    return updated


@router.get("/settings/invitations", response_model=List[InvitationItem])
def list_invitations(
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    if not (user.role == Role.administrator or (user.role == Role.ward_coordinator and user.can_invite_operational_staff)):
        require_admin(user, "view invitations")
    return store.list_hospital_invitations(user.hospital_id)


def _resolve_ward_name(store: SupabaseStore, hospital_id: str, ward_id: Optional[str]) -> Optional[str]:
    if getattr(store, "sb", None) is None:
        return None
    try:
        res = store.sb.table("wards").select("name").eq("hospital_id", hospital_id).eq("id", ward_id).limit(1).execute()
        return res.data[0]["name"] if res.data else None
    except Exception:
        return None


def _resolve_hospital_contact_email(store: SupabaseStore, hospital_id: str) -> Optional[str]:
    if getattr(store, "sb", None) is None:
        return None
    try:
        res = store.sb.table("hospitals").select("contact_email").eq("id", hospital_id).limit(1).execute()
        val = (res.data[0].get("contact_email") if res.data else None) or ""
        return val.strip() or None
    except Exception:
        return None


def _dispatch_invitation_email(
    *,
    store: SupabaseStore,
    user: UserContext,
    inv: InvitationItem,
    composed: dict,
    idempotency_key: str,
    is_resend: bool = False,
) -> dict:
    """Idempotently attempt to send an invitation email through the hospital's authorized Gmail connection."""
    sb = getattr(store, "sb", None)
    if sb is None:
        return {
            "status": STATUS_NOT_CONFIGURED,
            "sender_email": None,
            "gmail_message_id": None,
            "error_code": STATUS_NOT_CONFIGURED,
            "error_message": "Gmail is not connected. Connect an authorised account to send invitations automatically.",
        }

    gmail_state = get_public_gmail_status(sb, user.hospital_id)
    if not gmail_state.get("connected"):
        err_msg = "Gmail is not connected. Connect an authorised account to send invitations automatically."
        if hasattr(store, "update_invitation_send_state"):
            store.update_invitation_send_state(
                user.hospital_id,
                inv.id,
                status=STATUS_NOT_CONFIGURED,
                sender_email=gmail_state.get("sender_email"),
                error_message=err_msg,
                increment_attempt=False,
            )
        return {
            "status": STATUS_NOT_CONFIGURED,
            "sender_email": gmail_state.get("sender_email"),
            "gmail_message_id": None,
            "error_code": STATUS_NOT_CONFIGURED,
            "error_message": err_msg,
        }

    outbox_row = None
    if hasattr(store, "create_or_get_outbox_entry"):
        outbox_row, created = store.create_or_get_outbox_entry(
            hospital_id=user.hospital_id,
            invitation_id=inv.id,
            idempotency_key=idempotency_key,
            kind="staff_invitation",
            recipient_email=inv.email,
            recipient_role=inv.role.value,
            recipient_department=inv.department.value,
            created_by=user.user_id,
            created_by_name=user.name,
            sender_email=gmail_state.get("sender_email"),
            subject=composed["subject"],
        )
        if not created and outbox_row.get("status") in (STATUS_SENT, "PENDING"):
            return {
                "status": outbox_row.get("status"),
                "sender_email": outbox_row.get("sender_email"),
                "gmail_message_id": outbox_row.get("gmail_message_id"),
                "error_code": None,
                "error_message": None,
                "deduplicated": True,
            }

    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="invitation_email_resent" if is_resend else "invitation_email_attempted",
        summary=f"Attempting Gmail send for {inv.email} ({inv.role.value}) from {gmail_state.get('sender_email')}",
    )

    send_res = send_hospital_email(
        sb,
        hospital_id=user.hospital_id,
        recipient_email=inv.email,
        subject=composed["subject"],
        text_body=composed["email_body"],
        html_body=composed.get("html_body"),
    )

    if outbox_row and hasattr(store, "update_outbox_entry"):
        store.update_outbox_entry(
            outbox_row["id"],
            status=send_res["status"],
            sender_email=send_res.get("sender_email"),
            gmail_message_id=send_res.get("gmail_message_id"),
            error_code=send_res.get("error_code"),
            error_message=send_res.get("error_message"),
        )

    if hasattr(store, "update_invitation_send_state"):
        store.update_invitation_send_state(
            user.hospital_id,
            inv.id,
            status=send_res["status"],
            sender_email=send_res.get("sender_email"),
            gmail_message_id=send_res.get("gmail_message_id"),
            error_message=send_res.get("error_message"),
            increment_attempt=True,
        )

    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="invitation_email_sent" if send_res["status"] == STATUS_SENT else "invitation_email_failed",
        summary=(
            f"Gmail accepted invitation email for {inv.email} (msg_id={send_res.get('gmail_message_id')})"
            if send_res["status"] == STATUS_SENT
            else f"Invitation email send {send_res['status']} for {inv.email}: {send_res.get('error_code') or 'error'}"
        ),
    )
    return send_res


def _build_manual_invitation(
    payload: CreateInvitationRequest,
    user: UserContext,
    store: SupabaseStore,
    request_id: Optional[str] = None,
) -> InvitationItem:
    require_can_invite_role(user, payload.role)
    ward_name = _resolve_ward_name(store, user.hospital_id, payload.assigned_ward_id)
    if payload.assigned_ward_id and getattr(store, "sb", None) is not None and ward_name is None:
        raise HTTPException(status_code=400, detail="Assigned ward was not found in this hospital workspace.")

    provisioned_user_id: Optional[str] = None
    existing_account = False

    if getattr(store, "sb", None) is not None:
        provisioned_user_id, _internal_pw, existing_account = provision_staff_auth_account(
            store.sb,
            email=payload.email,
            full_name=payload.full_name,
        )

    try:
        try:
            inv = store.create_invitation(
                hospital_id=user.hospital_id,
                invited_by=user.user_id,
                invited_by_name=user.name,
                email=payload.email,
                role=payload.role,
                department=payload.department,
                full_name=payload.full_name,
                assigned_ward_id=payload.assigned_ward_id,
                employee_code=payload.employee_code,
                invitation_notes=payload.invitation_notes,
                provisioned_user_id=provisioned_user_id,
                existing_account=existing_account,
            )
        except TypeError:
            # Backward compatibility for unit test stubs implementing the older signature
            inv = store.create_invitation(
                hospital_id=user.hospital_id,
                invited_by=user.user_id,
                invited_by_name=user.name,
                email=payload.email,
                role=payload.role,
                department=payload.department,
            )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))

    if provisioned_user_id and hasattr(store, "upsert_pending_membership") and not existing_account:
        store.upsert_pending_membership(
            hospital_id=user.hospital_id,
            user_id=provisioned_user_id,
            display_name=payload.full_name.strip(),
            email=inv.email,
            role=inv.role,
            department=inv.department,
            assigned_ward_id=payload.assigned_ward_id,
            employee_code=payload.employee_code,
            must_change_password=False,
        )

    hospital_contact = _resolve_hospital_contact_email(store, user.hospital_id)
    composed = compose_invitation_email(
        full_name=payload.full_name.strip() or inv.email,
        login_id=inv.email,
        hospital_name=user.hospital_name,
        role_value=inv.role.value,
        department=inv.department.value,
        ward_name=ward_name,
        inviter_name=user.name,
        expires_at=inv.expires_at,
        raw_token=inv.token,
        is_new_account=not existing_account,
        invitation_notes=payload.invitation_notes,
        hospital_contact_email=hospital_contact,
        request_id=request_id,
    )

    if hasattr(store, "save_invitation_email_template"):
        store.save_invitation_email_template(
            user.hospital_id,
            inv.id,
            subject=composed["subject"],
            body_template=composed["body_template"],
            generated_by=composed["generated_by"],
        )

    inv.full_name = payload.full_name.strip()
    inv.employee_code = payload.employee_code
    inv.invitation_notes = payload.invitation_notes
    inv.assigned_ward_id = payload.assigned_ward_id
    inv.existing_account = existing_account
    inv.delivery_status = "prepared"
    inv.portal_url = composed["portal_url"]
    inv.activation_url = composed["activation_url"]
    inv.email_subject = composed["subject"]
    inv.email_body = composed["email_body"]
    inv.email_html_body = composed.get("html_body")
    inv.email_generated_by = composed["generated_by"]
    inv.email_ai_error = composed["ai_error"]
    inv.email_ai_error_code = composed["ai_error_code"]
    inv.email_ai_request_id = composed["ai_request_id"]
    # NEVER return plaintext passwords in activation-link invitation responses
    inv.temporary_password = None

    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="invitation_created",
        summary=f"Created staff invitation for {inv.email} as {inv.role.value} ({inv.department.value})",
    )

    if payload.auto_send:
        idem_key = (payload.idempotency_key or "").strip() or f"inv-create-{inv.id}"
        send_res = _dispatch_invitation_email(
            store=store,
            user=user,
            inv=inv,
            composed=composed,
            idempotency_key=idem_key,
            is_resend=False,
        )
        inv.last_send_status = send_res["status"]
        inv.last_gmail_message_id = send_res.get("gmail_message_id")
        inv.last_send_error = None if send_res["status"] == STATUS_SENT else send_res.get("error_message")
        inv.sender_email = send_res.get("sender_email")
        if send_res["status"] == STATUS_SENT:
            inv.delivery_status = "sent_via_gmail"
            inv.sent_at = utc_now_iso()
            inv.send_attempt_count = 1
        elif send_res["status"] in ("FAILED", "REAUTH_REQUIRED"):
            inv.delivery_status = "send_failed"
            inv.send_attempt_count = 1
        else:
            inv.delivery_status = "prepared"

    return inv


@router.post("/settings/invitations", response_model=InvitationItem, status_code=status.HTTP_201_CREATED)
@router.post("/invitations", response_model=InvitationItem, status_code=status.HTTP_201_CREATED)
def create_invitation(
    payload: CreateInvitationRequest,
    request: Request,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    return _build_manual_invitation(
        payload,
        user,
        store,
        request_id=getattr(request.state, "request_id", None),
    )


@router.get("/invitations/email-activity")
def get_invitation_email_activity(
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    if not (user.role == Role.administrator or (user.role == Role.ward_coordinator and user.can_invite_operational_staff)):
        require_admin(user, "view invitation email activity")
    if hasattr(store, "list_email_activity"):
        return store.list_email_activity(user.hospital_id)
    return []


@router.post("/invitations/{invitation_id}/send-email")
def send_or_retry_invitation_email(
    invitation_id: str,
    payload: SendInvitationEmailRequest,
    request: Request,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    """Idempotently send or retry an invitation email via Gmail without creating a duplicate Auth account."""
    if not (user.role == Role.administrator or (user.role == Role.ward_coordinator and user.can_invite_operational_staff)):
        require_admin(user, "send invitation emails")
    row = store.get_invitation_row(user.hospital_id, invitation_id)
    if not row:
        raise HTTPException(status_code=404, detail="Invitation not found.")
    model = store._invitation_to_model(row)
    if model.status in ("accepted", "revoked"):
        raise HTTPException(status_code=409, detail=f"Cannot send an email for a {model.status} invitation.")

    # Refresh single-use activation link safely without modifying or duplicating the Auth user
    try:
        inv = store.resend_invitation(user.hospital_id, invitation_id)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))

    ward_name = _resolve_ward_name(store, user.hospital_id, row.get("assigned_ward_id"))
    hospital_contact = _resolve_hospital_contact_email(store, user.hospital_id)
    existing_account = bool(row.get("existing_account", False))
    composed = compose_invitation_email(
        full_name=row.get("full_name") or inv.email,
        login_id=inv.email,
        hospital_name=user.hospital_name,
        role_value=inv.role.value,
        department=inv.department.value,
        ward_name=ward_name,
        inviter_name=user.name,
        expires_at=inv.expires_at,
        raw_token=inv.token,
        is_new_account=not existing_account,
        invitation_notes=row.get("invitation_notes"),
        hospital_contact_email=hospital_contact,
        request_id=getattr(request.state, "request_id", None),
    )
    if hasattr(store, "save_invitation_email_template"):
        store.save_invitation_email_template(
            user.hospital_id,
            inv.id,
            subject=composed["subject"],
            body_template=composed["body_template"],
            generated_by=composed["generated_by"],
        )

    idem_key = (payload.idempotency_key or "").strip() or f"inv-retry-{inv.id}-{secrets.token_hex(6)}"
    send_res = _dispatch_invitation_email(
        store=store,
        user=user,
        inv=inv,
        composed=composed,
        idempotency_key=idem_key,
        is_resend=int(row.get("send_attempt_count") or 0) > 0,
    )
    return {
        "invitation_id": inv.id,
        "recipient_email": inv.email,
        **send_res,
        "sent_at": utc_now_iso() if send_res["status"] == STATUS_SENT else None,
        "email_ai_error_code": composed["ai_error_code"],
        "email_ai_request_id": composed["ai_request_id"],
    }


@router.post("/invitations/{token}/complete-activation")
def complete_invitation_activation(
    token: str,
    payload: CompleteInvitationActivationRequest,
    store: SupabaseStore = Depends(get_supabase_store),
):
    """Public single-use activation endpoint allowing newly provisioned staff to set their own password."""
    try:
        return store.complete_provisioned_invitation(
            token,
            payload.new_password,
            payload.confirm_password,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ValueError as exc:
        msg = str(exc).lower()
        code = (
            410
            if ("expired" in msg or "revoked" in msg)
            else 409
            if "already" in msg
            else 400
            if ("password" in msg or "match" in msg or "characters" in msg or "uppercase" in msg or "lowercase" in msg or "digit" in msg)
            else 404
        )
        raise HTTPException(status_code=code, detail=str(exc))


@router.get("/invitations/{invitation_id}", response_model=InvitationItem)
def get_invitation_detail(
    invitation_id: str,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    if not (user.role == Role.administrator or (user.role == Role.ward_coordinator and user.can_invite_operational_staff)):
        require_admin(user, "view invitation details")
    row = store.get_invitation_row(user.hospital_id, invitation_id)
    if not row:
        raise HTTPException(status_code=404, detail="Invitation not found.")
    inv = store._invitation_to_model(row)
    inv.portal_url = get_portal_login_url(inv.role.value)
    inv.temporary_password = None  # Never expose stored/historical password!
    template = row.get("last_email_template")
    if template:
        inv.email_body = substitute_placeholders(
            template,
            login_id=inv.email,
            portal_url=inv.portal_url,
            activation_url="[Activation token hidden — use Rotate Credentials for a fresh link]",
            temporary_password=None,
            is_new_account=not inv.existing_account,
        )
    return inv


@router.post("/invitations/{invitation_id}/prepare-email")
def prepare_invitation_email(
    invitation_id: str,
    payload: PrepareInvitationEmailRequest,
    request: Request,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    if not (user.role == Role.administrator or (user.role == Role.ward_coordinator and user.can_invite_operational_staff)):
        require_admin(user, "regenerate invitation email")
    row = store.get_invitation_row(user.hospital_id, invitation_id)
    if not row:
        raise HTTPException(status_code=404, detail="Invitation not found.")
    ward_name = _resolve_ward_name(store, user.hospital_id, row.get("assigned_ward_id"))
    composed = compose_invitation_email(
        full_name=row.get("full_name") or row["email"],
        login_id=row["email"],
        hospital_name=user.hospital_name,
        role_value=row["role"],
        department=row["department"],
        ward_name=ward_name,
        inviter_name=user.name,
        expires_at=row.get("expires_at"),
        raw_token="",
        temporary_password=None,
        is_new_account=not bool(row.get("existing_account", False)),
        invitation_notes=payload.invitation_notes or row.get("invitation_notes"),
        request_id=getattr(request.state, "request_id", None),
    )
    store.save_invitation_email_template(
        user.hospital_id,
        invitation_id,
        subject=composed["subject"],
        body_template=composed["body_template"],
        generated_by=composed["generated_by"],
    )
    return {
        "email_subject": composed["subject"],
        "email_body": composed["email_body"],
        "email_generated_by": composed["generated_by"],
        "email_ai_error": composed["ai_error"],
        "email_ai_error_code": composed["ai_error_code"],
        "email_ai_request_id": composed["ai_request_id"],
        "portal_url": composed["portal_url"],
    }


@router.post("/invitations/{invitation_id}/mark-manually-sent", response_model=InvitationItem)
def mark_invitation_manually_sent(
    invitation_id: str,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    if not (user.role == Role.administrator or (user.role == Role.ward_coordinator and user.can_invite_operational_staff)):
        require_admin(user, "update invitation status")
    try:
        inv = store.mark_invitation_manually_sent(user.hospital_id, invitation_id, user.user_id)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="invitation_manually_marked_sent",
        summary=f"Administrator marked invitation for {inv.email} as manually sent",
    )
    return inv


@router.post("/invitations/{invitation_id}/rotate-credentials", response_model=InvitationItem)
def rotate_invitation_credentials(
    invitation_id: str,
    request: Request,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    require_admin(user, "rotate invitation credentials")
    row = store.get_invitation_row(user.hospital_id, invitation_id)
    if not row:
        raise HTTPException(status_code=404, detail="Invitation not found.")
    try:
        inv = store.resend_invitation(user.hospital_id, invitation_id)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))

    temp_pw: Optional[str] = None
    existing_account = bool(row.get("existing_account", False))
    if not existing_account and row.get("provisioned_user_id") and getattr(store, "sb", None) is not None:
        temp_pw = rotate_staff_temp_password(store.sb, str(row["provisioned_user_id"]))

    ward_name = _resolve_ward_name(store, user.hospital_id, row.get("assigned_ward_id"))
    composed = compose_invitation_email(
        full_name=row.get("full_name") or inv.email,
        login_id=inv.email,
        hospital_name=user.hospital_name,
        role_value=inv.role.value,
        department=inv.department.value,
        ward_name=ward_name,
        inviter_name=user.name,
        expires_at=inv.expires_at,
        raw_token=inv.token,
        temporary_password=temp_pw,
        is_new_account=not existing_account,
        invitation_notes=row.get("invitation_notes"),
        request_id=getattr(request.state, "request_id", None),
    )
    store.save_invitation_email_template(
        user.hospital_id,
        inv.id,
        subject=composed["subject"],
        body_template=composed["body_template"],
        generated_by=composed["generated_by"],
    )
    inv.portal_url = composed["portal_url"]
    inv.activation_url = composed["activation_url"]
    inv.email_subject = composed["subject"]
    inv.email_body = composed["email_body"]
    inv.email_generated_by = composed["generated_by"]
    inv.email_ai_error = composed["ai_error"]
    inv.email_ai_error_code = composed["ai_error_code"]
    inv.email_ai_request_id = composed["ai_request_id"]
    inv.temporary_password = temp_pw

    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="invitation_credentials_rotated",
        summary=f"Rotated invitation token and initial credentials for {inv.email}",
    )
    return inv


@router.post("/invitations/{token}/activate-email")
def activate_invitation_email(
    token: str,
    store: SupabaseStore = Depends(get_supabase_store),
):
    try:
        return store.activate_provisioned_invitation(token)
    except ValueError as exc:
        msg = str(exc).lower()
        code = 410 if ("expired" in msg or "revoked" in msg) else 409 if "already" in msg else 404
        raise HTTPException(status_code=code, detail=str(exc))


@router.post("/account/change-initial-password")
def change_initial_password(
    payload: ChangeInitialPasswordRequest,
    identity: AuthIdentity = Depends(get_authenticated_identity),
    store: SupabaseStore = Depends(get_supabase_store),
):
    if identity.is_demo:
        raise HTTPException(status_code=403, detail="Password change is disabled in Judge Demo sessions.")
    try:
        validate_new_password(payload.new_password, payload.confirm_password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if getattr(store, "sb", None) is not None:
        update_staff_password(store.sb, identity.user_id, payload.new_password)
    if identity.hospital_id and hasattr(store, "clear_must_change_password"):
        store.clear_must_change_password(identity.hospital_id, identity.user_id)
    if identity.hospital_id:
        store.add_audit(
            hospital_id=identity.hospital_id,
            actor_id=identity.user_id,
            actor_name=identity.name,
            actor_role=identity.role.value if identity.role else "staff",
            event_type="initial_password_changed",
            summary=f"{identity.email} completed mandatory first-login password change",
        )
    return {"status": "password_updated", "role": identity.role.value if identity.role else None}


@router.post("/settings/invitations/{invitation_id}/resend", response_model=InvitationItem)
def resend_invitation(
    invitation_id: str,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    require_admin(user, "resend invitations")
    try:
        inv = store.resend_invitation(user.hospital_id, invitation_id)
    except ValueError as exc:
        msg = str(exc).lower()
        raise HTTPException(status_code=404 if "not found" in msg else 409, detail=str(exc))
    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="invitation_resent",
        summary=f"Resent invitation to {inv.email} ({inv.role.value})",
    )
    return inv


@router.post("/settings/invitations/{invitation_id}/revoke")
def revoke_invitation(
    invitation_id: str,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    require_admin(user, "revoke invitations")
    store.revoke_invitation(user.hospital_id, invitation_id)
    return {"status": "revoked"}


# ---------- Admin Staff Account Diagnostics & Safe Recovery ----------
@router.get("/settings/staff-diagnostics")
def get_staff_diagnostics(
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    """Safe admin-only lifecycle diagnostics for invited and active staff accounts.

    Never exposes passwords, password hashes, access/refresh tokens, or raw activation links.
    """
    require_admin(user, "inspect staff account diagnostics")
    if user.is_demo:
        return []
    sb = getattr(store, "sb", None)
    if sb is None:
        return []

    memberships = (
        sb.table("memberships")
        .select("id, user_id, display_name, email, role, department, status, must_change_password, created_at")
        .eq("hospital_id", user.hospital_id)
        .execute()
        .data
        or []
    )
    invitations = (
        sb.table("invitations")
        .select("id, email, full_name, role, department, status, delivery_status, existing_account, accepted_at, expires_at, last_send_status, last_send_error, sent_at, created_at")
        .eq("hospital_id", user.hospital_id)
        .order("created_at", desc=True)
        .execute()
        .data
        or []
    )

    auth_by_email: dict[str, dict] = {}
    try:
        for u in sb.auth.admin.list_users():
            em = (getattr(u, "email", None) or "").strip().lower()
            if em:
                confirmed = bool(getattr(u, "email_confirmed_at", None) or getattr(u, "confirmed_at", None))
                auth_by_email[em] = {
                    "id": str(getattr(u, "id", "")),
                    "confirmed": confirmed,
                    "last_sign_in_at": str(getattr(u, "last_sign_in_at", "")) if getattr(u, "last_sign_in_at", None) else None,
                }
    except Exception:
        pass

    mem_by_email = {(m.get("email") or "").strip().lower(): m for m in memberships if m.get("email")}
    latest_inv_by_email: dict[str, dict] = {}
    for inv in invitations:
        em = (inv.get("email") or "").strip().lower()
        if em and em not in latest_inv_by_email:
            latest_inv_by_email[em] = inv

    all_emails = sorted(set(mem_by_email.keys()) | set(latest_inv_by_email.keys()))
    rows: list[dict] = []
    for em in all_emails:
        m = mem_by_email.get(em)
        inv = latest_inv_by_email.get(em)
        auth_info = auth_by_email.get(em)

        inv_status = None
        if inv:
            inv_model = store._invitation_to_model(inv)
            inv_status = inv_model.status

        mem_status = (m.get("status") if m else None) or "none"
        needs_repair = bool(m and mem_status == "pending_activation" and inv_status == "accepted")
        actions: list[str] = []
        if needs_repair:
            actions.append("repair_membership")
        if auth_info is not None and m and m.get("user_id") != user.user_id:
            actions.append("send_recovery")
        if inv and inv_status in ("pending", "expired"):
            actions.append("resend_activation")
        if inv and inv_status == "pending":
            actions.append("revoke_invitation")

        rows.append(
            {
                "email": em,
                "full_name": (m.get("display_name") if m else None) or (inv.get("full_name") if inv else None) or em,
                "role": (m.get("role") if m else None) or (inv.get("role") if inv else None),
                "department": (m.get("department") if m else None) or (inv.get("department") if inv else None),
                "auth_identity": "found" if auth_info else "not_found",
                "email_confirmation": "confirmed" if (auth_info and auth_info["confirmed"]) else "pending" if auth_info else "unknown",
                "invitation_id": inv.get("id") if inv else None,
                "invitation_status": inv_status or "none",
                "membership_status": mem_status,
                "must_change_password": bool(m.get("must_change_password", False)) if m else False,
                "last_send_status": inv.get("last_send_status") if inv else None,
                "last_send_error": inv.get("last_send_error") if inv else None,
                "last_auth_event": (
                    f"Signed in {auth_info['last_sign_in_at']}"
                    if (auth_info and auth_info.get("last_sign_in_at"))
                    else f"Invitation accepted {inv['accepted_at']}"
                    if (inv and inv.get("accepted_at"))
                    else f"Invitation sent {inv['sent_at']}"
                    if (inv and inv.get("sent_at"))
                    else "Awaiting activation"
                ),
                "needs_membership_repair": needs_repair,
                "available_actions": actions,
            }
        )
    return rows


@router.post("/settings/staff-diagnostics/repair-membership")
def repair_staff_membership(
    payload: StaffRepairRequest,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    """Idempotently repair a single affected staff membership stuck in pending_activation."""
    require_admin(user, "repair staff membership")
    if user.is_demo:
        raise HTTPException(status_code=403, detail="Staff diagnostics are disabled in Judge Demo sessions.")
    try:
        return store.repair_accepted_membership(
            hospital_id=user.hospital_id,
            email=payload.email,
            actor_id=user.user_id,
            actor_name=user.name,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/settings/staff-diagnostics/send-recovery")
def send_staff_recovery_link(
    payload: StaffRecoveryRequest,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    """Generate a single-use Supabase password recovery link and email it via the connected Gmail account."""
    require_admin(user, "send staff password recovery link")
    if user.is_demo:
        raise HTTPException(status_code=403, detail="Recovery emails are disabled in Judge Demo sessions.")
    sb = getattr(store, "sb", None)
    if sb is None:
        raise HTTPException(status_code=503, detail="Database backend unavailable.")

    target_email = payload.email.strip().lower()
    mems = (
        sb.table("memberships")
        .select("id, display_name, role, department, status")
        .eq("hospital_id", user.hospital_id)
        .ilike("email", target_email)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not mems:
        raise HTTPException(status_code=404, detail="No staff membership found for this email in your workspace.")
    mem = mems[0]
    if mem.get("status") == "disabled":
        raise HTTPException(status_code=409, detail="Cannot send recovery email to a disabled account.")

    gmail_state = get_public_gmail_status(sb, user.hospital_id)
    if not gmail_state.get("connected"):
        raise HTTPException(
            status_code=400,
            detail="Gmail is not connected. Connect an authorised account before sending a recovery link.",
        )

    settings = get_settings()
    fe_base = (settings.frontend_base_url or "https://wardrelay.vercel.app").rstrip("/")
    recovery_url = generate_staff_recovery_link(sb, target_email, f"{fe_base}/reset-password")
    role_val = str(mem.get("role") or "nurse")
    role_label = role_val.replace("_", " ").title()
    portal_url = get_portal_login_url(role_val)
    hospital_contact = _resolve_hospital_contact_email(store, user.hospital_id)

    subject, text_body, html_body = render_recovery_email(
        full_name=str(mem.get("display_name") or target_email),
        hospital_name=user.hospital_name,
        role_label=role_label,
        portal_url=portal_url,
        recovery_url=recovery_url,
        hospital_contact_email=hospital_contact,
    )

    send_res = send_hospital_email(
        sb,
        hospital_id=user.hospital_id,
        recipient_email=target_email,
        subject=subject,
        text_body=text_body,
        html_body=html_body,
    )

    outbox_row = None
    if hasattr(store, "create_or_get_outbox_entry"):
        outbox_row, _ = store.create_or_get_outbox_entry(
            hospital_id=user.hospital_id,
            invitation_id=None,
            idempotency_key=f"recovery-{secrets.token_hex(8)}",
            kind="test_email",
            recipient_email=target_email,
            recipient_role=role_val,
            recipient_department=str(mem.get("department") or ""),
            created_by=user.user_id,
            created_by_name=user.name,
            sender_email=send_res.get("sender_email"),
            subject=subject,
        )
        if outbox_row and hasattr(store, "update_outbox_entry"):
            store.update_outbox_entry(
                outbox_row["id"],
                status=send_res["status"],
                sender_email=send_res.get("sender_email"),
                gmail_message_id=send_res.get("gmail_message_id"),
                error_code=send_res.get("error_code"),
                error_message=send_res.get("error_message"),
            )

    store.add_audit(
        hospital_id=user.hospital_id,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="staff_recovery_email_sent" if send_res["status"] == STATUS_SENT else "staff_recovery_email_failed",
        summary=f"Staff password recovery email to {target_email}: {send_res['status']}",
    )
    # NEVER return the recovery link itself to the browser.
    return {
        "recipient_email": target_email,
        "status": send_res["status"],
        "sender_email": send_res.get("sender_email"),
        "gmail_message_id": send_res.get("gmail_message_id"),
        "error_message": send_res.get("error_message"),
    }


# ---------- AI Assist ----------
@router.post("/ai/assist")
def ai_assist(
    payload: AIAssistRequest,
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    case = None
    items: List[CaseChecklistItem] = []
    tasks: List[TaskItem] = []
    docs: List[CaseDocument] = []
    explanation: Optional[str] = None
    if payload.case_id:
        case = store.get_case(user.hospital_id, payload.case_id)
        if case:
            items = store.list_checklist_items(user.hospital_id, case.id)
            tasks = store.list_tasks(user.hospital_id, case.id)
            docs = store.list_documents(user.hospital_id, case.id)
            explanation = build_readiness_explanation(case.status, items, tasks)
    try:
        return run_ai_assist(
            payload.prompt,
            case,
            items,
            allow_demo_fallback=user.is_demo,
            tasks=tasks,
            documents=docs,
            readiness_explanation=explanation,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"AI Copilot could not reach model provider: {exc}",
        )


# ---------- My Work (Role-aware personal/department queue) ----------
_ROLE_DEPARTMENT_MAP: dict[Role, Optional[DepartmentName]] = {
    Role.nurse: DepartmentName.nursing,
    Role.pharmacy: DepartmentName.pharmacy,
    Role.billing: DepartmentName.billing,
    Role.ward_coordinator: DepartmentName.coordination,
    Role.clinician: DepartmentName.clinician,
    Role.administrator: None,
}


@router.get("/my-work")
def get_my_work(
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    target_dept = _ROLE_DEPARTMENT_MAP.get(user.role)
    cases = store.list_cases(user.hospital_id)
    case_by_id = {c.id: c for c in cases}
    all_tasks = store.list_tasks(user.hospital_id)
    now_iso = utc_now_iso()

    open_tasks = []
    for t in all_tasks:
        if t.status == TaskStatus.done:
            continue
        assigned_to_user = (
            (t.assigned_to and t.assigned_to == user.user_id)
            or (t.assigned_to_name and t.assigned_to_name.lower() == user.name.lower())
        )
        in_dept = target_dept is None or t.department == target_dept
        if assigned_to_user or in_dept:
            c = case_by_id.get(t.case_id)
            is_overdue = bool(t.due_at and t.due_at < now_iso)
            open_tasks.append(
                {
                    "id": t.id,
                    "case_id": t.case_id,
                    "case_code": c.case_code if c else None,
                    "patient_label": c.patient_display_name if c else None,
                    "ward": c.ward if c else None,
                    "title": t.title,
                    "department": t.department.value,
                    "status": t.status.value,
                    "priority": t.priority.value,
                    "assigned_to_name": t.assigned_to_name,
                    "due_at": t.due_at,
                    "is_overdue": is_overdue,
                    "assigned_to_me": bool(assigned_to_user),
                }
            )

    priority_rank = {"urgent": 0, "high": 1, "normal": 2}
    open_tasks.sort(
        key=lambda x: (
            0 if x["is_overdue"] else 1,
            priority_rank.get(x["priority"], 3),
            x["due_at"] or "9999",
        )
    )

    pending_confirmations = []
    for c in cases:
        if c.status == CaseStatus.review_acknowledged:
            continue
        items = store.list_checklist_items(user.hospital_id, c.id)
        for item in items:
            if item.status == ChecklistItemStatus.confirmed:
                continue
            if target_dept is not None and item.owner_department != target_dept:
                continue
            pending_confirmations.append(
                {
                    "id": item.id,
                    "case_id": c.id,
                    "case_code": c.case_code,
                    "patient_label": c.patient_display_name,
                    "ward": c.ward,
                    "rule_title": item.title,
                    "owner_department": item.owner_department.value,
                    "status": item.status.value,
                    "blocker_reason": item.blocker_reason,
                    "evidence_document_id": item.evidence_document_id,
                }
            )

    ready_for_review_cases = [
        {
            "id": c.id,
            "case_code": c.case_code,
            "patient_label": c.patient_display_name,
            "ward": c.ward,
            "updated_at": c.updated_at,
        }
        for c in cases
        if c.status == CaseStatus.ready_for_human_review
    ]

    return {
        "user": {
            "user_id": user.user_id,
            "name": user.name,
            "role": user.role.value,
            "department": target_dept.value if target_dept else "All Departments",
            "is_demo": user.is_demo,
        },
        "counts": {
            "open_tasks": len(open_tasks),
            "overdue_tasks": sum(1 for t in open_tasks if t["is_overdue"]),
            "pending_confirmations": len(pending_confirmations),
            "ready_for_review": len(ready_for_review_cases),
        },
        "open_tasks": open_tasks[:30],
        "pending_confirmations": pending_confirmations[:30],
        "ready_for_review_cases": ready_for_review_cases[:20],
    }


# ---------- Notification Center ----------
_notification_read_lock = threading.Lock()
_notification_read_state: dict[str, set[str]] = {}


def _notif_key(hospital_id: str, user_id: str) -> str:
    return f"{hospital_id}:{user_id}"


def _build_notifications(store: SupabaseStore, user: UserContext) -> List[dict]:
    cases = store.list_cases(user.hospital_id)
    case_by_id = {c.id: c for c in cases}
    tasks = store.list_tasks(user.hospital_id)
    docs = store.list_documents(user.hospital_id)
    audits = store.list_audit_events(user.hospital_id)
    now_iso = utc_now_iso()

    with _notification_read_lock:
        read_ids = set(_notification_read_state.get(_notif_key(user.hospital_id, user.user_id), set()))

    items: List[dict] = []

    for t in tasks:
        if t.status == TaskStatus.done:
            continue
        c = case_by_id.get(t.case_id)
        case_code = c.case_code if c else "Case"
        if t.due_at and t.due_at < now_iso:
            nid = f"task-overdue-{t.id}"
            items.append(
                {
                    "id": nid,
                    "type": "task_overdue",
                    "severity": "critical",
                    "title": f"Overdue task: {t.title}",
                    "description": f"{case_code} • {t.department.value} • Assigned to {t.assigned_to_name or 'Unassigned'}",
                    "href": "/app/tasks",
                    "case_id": t.case_id,
                    "created_at": t.due_at,
                    "read": nid in read_ids,
                }
            )
        elif t.priority.value in {"urgent", "high"}:
            nid = f"task-priority-{t.id}"
            items.append(
                {
                    "id": nid,
                    "type": "task_urgent",
                    "severity": "warning",
                    "title": f"{t.priority.value.title()} priority task: {t.title}",
                    "description": f"{case_code} • {t.department.value}",
                    "href": "/app/tasks",
                    "case_id": t.case_id,
                    "created_at": t.updated_at or t.created_at,
                    "read": nid in read_ids,
                }
            )

    for d in docs:
        if d.processing_status in {DocumentProcessingStatus.needs_manual_review, DocumentProcessingStatus.failed} or d.is_duplicate:
            c = case_by_id.get(d.case_id)
            case_code = c.case_code if c else "Case"
            nid = f"doc-review-{d.id}"
            reason = (
                "Potential duplicate document"
                if d.is_duplicate
                else f"Status: {d.processing_status.value.replace('_', ' ')}"
            )
            items.append(
                {
                    "id": nid,
                    "type": "document_review",
                    "severity": "warning",
                    "title": f"Document needs review: {d.filename}",
                    "description": f"{case_code} • {reason}",
                    "href": f"/app/documents/{d.id}/review",
                    "case_id": d.case_id,
                    "created_at": d.updated_at or d.created_at,
                    "read": nid in read_ids,
                }
            )

    for c in cases:
        if c.status == CaseStatus.ready_for_human_review:
            nid = f"case-ready-{c.id}"
            items.append(
                {
                    "id": nid,
                    "type": "ready_for_review",
                    "severity": "info",
                    "title": f"{c.case_code} is Ready for Human Review",
                    "description": f"{c.patient_display_name} • {c.ward}",
                    "href": "/app/approvals",
                    "case_id": c.id,
                    "created_at": c.updated_at,
                    "read": nid in read_ids,
                }
            )

    for ev in audits[:8]:
        nid = f"audit-{ev.id}"
        items.append(
            {
                "id": nid,
                "type": "audit_activity",
                "severity": "neutral",
                "title": ev.summary,
                "description": f"{ev.actor_name} ({ev.actor_role.replace('_', ' ')})",
                "href": f"/app/cases/{ev.case_id}" if ev.case_id else "/app/audit",
                "case_id": ev.case_id,
                "created_at": ev.created_at,
                "read": nid in read_ids,
            }
        )

    items.sort(key=lambda x: x["created_at"] or "", reverse=True)
    return items


@router.get("/notifications")
def list_notifications(
    event_type: Optional[str] = Query(default=None),
    unread_only: bool = Query(default=False),
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    all_items = _build_notifications(store, user)
    unread_count = sum(1 for item in all_items if not item["read"])
    filtered = all_items
    if event_type and event_type != "all":
        filtered = [i for i in filtered if i["type"] == event_type]
    if unread_only:
        filtered = [i for i in filtered if not i["read"]]
    return {
        "unread_count": unread_count,
        "total_count": len(all_items),
        "items": filtered,
    }


@router.post("/notifications/{notif_id}/read")
def mark_notification_read(
    notif_id: str,
    user: UserContext = Depends(get_current_user),
):
    key = _notif_key(user.hospital_id, user.user_id)
    with _notification_read_lock:
        _notification_read_state.setdefault(key, set()).add(notif_id)
    return {"status": "read", "id": notif_id}


@router.post("/notifications/read-all")
def mark_all_notifications_read(
    user: UserContext = Depends(get_current_user),
    store: SupabaseStore = Depends(get_supabase_store),
):
    all_items = _build_notifications(store, user)
    key = _notif_key(user.hospital_id, user.user_id)
    with _notification_read_lock:
        _notification_read_state.setdefault(key, set()).update(item["id"] for item in all_items)
    return {"status": "read_all", "count": len(all_items)}


# ---------- Public Contact Submission ----------
_contact_rate_lock = threading.Lock()
_contact_rate_limit: dict[str, list[float]] = {}


@router.post("/public/contact", status_code=status.HTTP_201_CREATED)
def submit_public_contact(
    payload: PublicContactRequest,
    request: Request,
):
    if payload.website_honeypot and payload.website_honeypot.strip():
        raise HTTPException(status_code=400, detail="Invalid form submission.")

    client_ip = request.client.host if request.client else "unknown"
    now = time.monotonic()
    with _contact_rate_lock:
        recent = [ts for ts in _contact_rate_limit.get(client_ip, []) if now - ts < 600]
        if len(recent) >= 5:
            raise HTTPException(
                status_code=429,
                detail="Too many contact submissions from this address. Please try again later.",
            )
        recent.append(now)
        _contact_rate_limit[client_ip] = recent

    ref_id = f"WR-INQ-{secrets.token_hex(4).upper()}"
    record = {
        "reference_id": ref_id,
        "name": payload.name.strip(),
        "organization": payload.organization.strip(),
        "email": str(payload.email),
        "role_or_team": payload.role_or_team.strip() if payload.role_or_team else None,
        "message": payload.message.strip(),
        "submitted_at": utc_now_iso(),
    }

    try:
        storage_dir = Path(__file__).resolve().parents[2] / ".data"
        storage_dir.mkdir(parents=True, exist_ok=True)
        inquiry_file = storage_dir / "contact_inquiries.jsonl"
        import json as _json

        with inquiry_file.open("a", encoding="utf-8") as fh:
            fh.write(_json.dumps(record) + "\n")
    except Exception as exc:
        logger.error("Failed to persist public contact inquiry: %s", exc)
        raise HTTPException(
            status_code=503,
            detail="Contact inquiry service could not store your request right now.",
        )

    logger.info("Recorded public contact inquiry %s from %s", ref_id, payload.organization.strip())
    return {
        "status": "received",
        "reference_id": ref_id,
        "submitted_at": record["submitted_at"],
        "message": f"Your inquiry has been recorded under reference {ref_id}.",
    }

