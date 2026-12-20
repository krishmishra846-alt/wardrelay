import uuid
from pathlib import Path
from typing import List, Optional
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import Response

from app.core.auth import get_current_user
from app.core.config import get_settings
from app.core.permissions import (
    require_admin,
    require_case_creation,
    require_checklist_confirmation,
    require_clinician_review,
    require_document_upload,
    require_task_assignment,
    require_task_update,
)
from app.models.schemas import (
    AIAssistRequest,
    AssignTaskRequest,
    CaseChecklistItem,
    CaseDocument,
    CaseStatus,
    ChecklistItemStatus,
    ChecklistRule,
    ConfirmChecklistItemRequest,
    CreateCaseRequest,
    CreateReviewEventRequest,
    CreateTaskRequest,
    DepartmentName,
    DischargeCase,
    DocumentExtraction,
    DocumentProcessingStatus,
    DocumentType,
    ExtractionReviewRequest,
    ReviewEvent,
    TaskItem,
    TaskStatus,
    UpdateChecklistRuleRequest,
    UpdateMemberRoleRequest,
    UpdateTaskRequest,
    UserContext,
)
from app.repositories.store import HOSPITAL_ID, get_store, utc_now_iso
from app.services.ai_extractor import run_ai_assist, run_gemini_extraction
from app.services.checklist_engine import evaluate_case_readiness
from app.services.pdf_parser import compute_sha256, extract_pdf_pages, validate_magic_bytes

router = APIRouter()

ALLOWED_EXTENSIONS = {".pdf", ".jpg", ".jpeg", ".png"}
ALLOWED_CONTENT_TYPES = {"application/pdf", "image/jpeg", "image/png"}


def _recompute_case(case_id: str) -> tuple[DischargeCase, List[CaseChecklistItem]]:
    store = get_store()
    case = next((c for c in store.db.cases if c.id == case_id), None)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    items = [i for i in store.db.checklist_items if i.case_id == case_id]
    docs = [d for d in store.db.documents if d.case_id == case_id]
    exts = [e for e in store.db.extractions if e.case_id == case_id]
    tasks = [t for t in store.db.tasks if t.case_id == case_id]
    updated_items, new_status = evaluate_case_readiness(case.status, items, docs, exts, tasks)
    item_map = {i.id: i for i in updated_items}
    store.db.checklist_items = [item_map.get(i.id, i) for i in store.db.checklist_items]
    case.status = new_status
    case.updated_at = utc_now_iso()
    store._save()
    return case, updated_items


@router.get("/me", response_model=UserContext)
def get_me(user: UserContext = Depends(get_current_user)):
    return user


@router.post("/demo/reset")
def reset_demo(user: UserContext = Depends(get_current_user)):
    store = get_store()
    store.reset_demo_data()
    return {"status": "reset", "message": "Demo workspace restored to initial synthetic seed state."}


@router.get("/dashboard/summary")
def get_dashboard_summary(
    range_days: str = Query(default="today", pattern="^(today|7d|30d)$"),
    user: UserContext = Depends(get_current_user),
):
    store = get_store()
    cases = store.db.cases
    tasks = store.db.tasks
    docs = store.db.documents

    live_active = len([c for c in cases if c.status != CaseStatus.review_acknowledged])
    live_blocked = len([c for c in cases if c.status == CaseStatus.blocked])
    live_ready = len([c for c in cases if c.status == CaseStatus.ready_for_human_review])
    overdue_tasks = [t for t in tasks if t.overdue and t.status != TaskStatus.done]
    docs_needing_review = [
        d
        for d in docs
        if d.processing_status
        in (DocumentProcessingStatus.needs_review, DocumentProcessingStatus.manual_review_required)
    ]

    if range_days == "today":
        today_cases = [c for c in cases if c.updated_at.startswith("2026-12-22") or c.created_at >= "2026-12-22"]
        active_count = len([c for c in today_cases if c.status != CaseStatus.review_acknowledged]) or live_active
        blocked_count = len([c for c in today_cases if c.status == CaseStatus.blocked])
        ready_count = len([c for c in today_cases if c.status == CaseStatus.ready_for_human_review])
        overdue_count = len(overdue_tasks)
        activity_series = [
            {"day": "8a", "moved": 1, "blocked": 1},
            {"day": "10a", "moved": 2, "blocked": 1},
            {"day": "12p", "moved": max(ready_count, 1), "blocked": blocked_count},
            {"day": "2p", "moved": ready_count + 1, "blocked": blocked_count},
            {"day": "4p", "moved": ready_count + 2, "blocked": max(blocked_count - 1, 0)},
            {"day": "6p", "moved": ready_count, "blocked": blocked_count},
        ]
        range_label = "Today (shift view)"
    elif range_days == "7d":
        active_count = live_active + 4
        blocked_count = live_blocked + 1
        ready_count = live_ready + 2
        overdue_count = len(overdue_tasks) + 1
        activity_series = [
            {"day": "Mon", "moved": 3, "blocked": 1},
            {"day": "Tue", "moved": 4, "blocked": 2},
            {"day": "Wed", "moved": 3, "blocked": 1},
            {"day": "Thu", "moved": 5, "blocked": 1},
            {"day": "Fri", "moved": 6, "blocked": 2},
            {"day": "Sat", "moved": 4, "blocked": 1},
            {"day": "Sun", "moved": live_ready + 2, "blocked": live_blocked},
        ]
        range_label = "Last 7 days (synthetic window)"
    else:
        active_count = live_active + 14
        blocked_count = live_blocked + 4
        ready_count = live_ready + 9
        overdue_count = len(overdue_tasks) + 3
        activity_series = [
            {"day": "Wk 1", "moved": 11, "blocked": 4},
            {"day": "Wk 2", "moved": 14, "blocked": 5},
            {"day": "Wk 3", "moved": 16, "blocked": 3},
            {"day": "Wk 4", "moved": live_ready + 12, "blocked": live_blocked + 2},
        ]
        range_label = "Last 30 days (synthetic window)"

    dept_multiplier = 1 if range_days == "today" else (2 if range_days == "7d" else 4)
    dept_workload = []
    for dept in (
        DepartmentName.nursing,
        DepartmentName.pharmacy,
        DepartmentName.billing,
        DepartmentName.coordination,
    ):
        dept_tasks = [t for t in tasks if t.department == dept]
        open_tasks = [t for t in dept_tasks if t.status != TaskStatus.done]
        dept_workload.append(
            {
                "department": dept.value,
                "open": len(open_tasks) * dept_multiplier,
                "total": len(dept_tasks) * dept_multiplier,
            }
        )

    highest_dept = max(
        dept_workload, key=lambda d: d["open"], default={"department": "Billing", "open": 0}
    )
    insight_text = (
        f"{range_label}: {blocked_count} case(s) have administrative blockers. "
        f"{highest_dept['department']} has the highest open-task load ({highest_dept['open']})."
    )

    upcoming_tasks = [t for t in tasks if t.status != TaskStatus.done][:4]
    recent_updates = store.db.audit_events[:4]

    return {
        "range_days": range_days,
        "range_label": range_label,
        "kpis": {
            "active_cases": active_count,
            "blocked": blocked_count,
            "ready_for_human_review": ready_count,
            "overdue_tasks": overdue_count,
        },
        "activity_series": activity_series,
        "insight": insight_text,
        "needs_attention": {
            "overdue_tasks": overdue_count,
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
        "upcoming_tasks": upcoming_tasks,
        "recent_updates": recent_updates,
    }


@router.get("/cases")
def list_cases(
    status_filter: Optional[CaseStatus] = Query(default=None, alias="status"),
    department: Optional[DepartmentName] = Query(default=None),
    sort: str = Query(default="updated_desc", pattern="^(updated_desc|case_asc|status_asc)$"),
    q: Optional[str] = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=50),
    user: UserContext = Depends(get_current_user),
):
    store = get_store()
    filtered = store.db.cases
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
def create_case(payload: CreateCaseRequest, user: UserContext = Depends(get_current_user)):
    require_case_creation(user)
    store = get_store()
    with store._lock:
        if any(c.admission_reference.lower() == payload.admission_reference.strip().lower() for c in store.db.cases):
            raise HTTPException(status_code=409, detail="Admission reference already exists in this hospital.")
        next_num = 26019 + len(store.db.cases)
        case_code = f"WR-{next_num}"
        case_id = f"case-{uuid.uuid4().hex[:8]}"
        now = utc_now_iso()
        new_case = DischargeCase(
            id=case_id,
            hospital_id=HOSPITAL_ID,
            case_code=case_code,
            patient_display_name=payload.patient_display_name.strip(),
            patient_code=payload.patient_code.strip(),
            ward=payload.ward.strip(),
            bed=payload.bed.strip(),
            admission_reference=payload.admission_reference.strip(),
            assigned_coordinator=payload.assigned_coordinator.strip(),
            status=CaseStatus.pending,
            owner_department=DepartmentName.coordination,
            created_at=now,
            updated_at=now,
        )
        store.db.cases.insert(0, new_case)

        for rule in sorted([r for r in store.db.rules if r.active], key=lambda r: r.sort_order):
            store.db.checklist_items.append(
                CaseChecklistItem(
                    id=f"chk-{case_id}-{rule.id}",
                    hospital_id=HOSPITAL_ID,
                    case_id=case_id,
                    rule_id=rule.id,
                    title=rule.title,
                    description=rule.description,
                    requirement_type=rule.requirement_type,
                    document_type=rule.document_type,
                    owner_department=rule.owner_department,
                    required=rule.required,
                    status=ChecklistItemStatus.not_found,
                )
            )

        store.add_audit(
            actor_id=user.user_id,
            actor_name=user.name,
            actor_role=user.role.value,
            event_type="case_created",
            summary=f"Created synthetic discharge case {case_code}",
            case_id=case_id,
            case_code=case_code,
        )
        store._save()
        return new_case


@router.get("/cases/{case_id}")
def get_case_detail(case_id: str, user: UserContext = Depends(get_current_user)):
    store = get_store()
    case = next((c for c in store.db.cases if c.id == case_id or c.case_code == case_id), None)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    docs = [d for d in store.db.documents if d.case_id == case.id]
    checklist = [i for i in store.db.checklist_items if i.case_id == case.id]
    tasks = [t for t in store.db.tasks if t.case_id == case.id]
    timeline = [a for a in store.db.audit_events if a.case_id == case.id]
    reviews = [r for r in store.db.review_events if r.case_id == case.id]
    return {
        "case": case,
        "documents": docs,
        "checklist_items": checklist,
        "tasks": tasks,
        "timeline": timeline,
        "review_events": reviews,
    }


@router.get("/documents")
def list_all_documents(user: UserContext = Depends(get_current_user)):
    store = get_store()
    case_map = {c.id: c.case_code for c in store.db.cases}
    return [
        {**d.model_dump(), "case_code": case_map.get(d.case_id, "")}
        for d in store.db.documents
    ]


@router.get("/cases/{case_id}/documents")
def list_case_documents(case_id: str, user: UserContext = Depends(get_current_user)):
    store = get_store()
    case = next((c for c in store.db.cases if c.id == case_id or c.case_code == case_id), None)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    return [d for d in store.db.documents if d.case_id == case.id]


@router.post("/cases/{case_id}/documents", response_model=CaseDocument, status_code=status.HTTP_201_CREATED)
async def upload_case_document(
    case_id: str,
    file: UploadFile = File(...),
    user: UserContext = Depends(get_current_user),
):
    require_document_upload(user)
    settings = get_settings()
    store = get_store()
    case = next((c for c in store.db.cases if c.id == case_id or c.case_code == case_id), None)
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
    existing_dup = next(
        (d for d in store.db.documents if d.case_id == case.id and d.file_hash == file_hash),
        None,
    )

    pages = []
    proc_status = DocumentProcessingStatus.not_extracted
    if ext == ".pdf":
        pages, is_readable = extract_pdf_pages(raw)
        if not is_readable:
            proc_status = DocumentProcessingStatus.manual_review_required
    else:
        pages = [{"page": 1, "text": "", "char_count": 0}]
        proc_status = DocumentProcessingStatus.manual_review_required

    doc_id = f"doc-{uuid.uuid4().hex[:8]}"
    storage_name = f"{uuid.uuid4().hex}{ext}"
    storage_path = store.uploads_dir / storage_name
    storage_path.write_bytes(raw)
    now = utc_now_iso()

    doc = CaseDocument(
        id=doc_id,
        hospital_id=HOSPITAL_ID,
        case_id=case.id,
        filename=filename,
        content_type=content_type,
        size_bytes=len(raw),
        file_hash=file_hash,
        storage_key=f"uploads/{storage_name}",
        uploaded_by=user.name,
        uploaded_by_role=user.role,
        processing_status=proc_status,
        is_duplicate=existing_dup is not None,
        duplicate_of_filename=existing_dup.filename if existing_dup else None,
        page_count=max(len(pages), 1),
        extracted_pages=pages,
        created_at=now,
        updated_at=now,
    )

    with store._lock:
        store.db.documents.insert(0, doc)
        dup_note = f" (Duplicate hash of {existing_dup.filename})" if existing_dup else ""
        store.add_audit(
            actor_id=user.user_id,
            actor_name=user.name,
            actor_role=user.role.value,
            event_type="document_uploaded",
            summary=f"Uploaded {filename}{dup_note}",
            case_id=case.id,
            case_code=case.case_code,
        )
        store._save()

    return doc


@router.post("/cases/{case_id}/documents/demo-pack")
def load_demo_document_pack(case_id: str, user: UserContext = Depends(get_current_user)):
    require_document_upload(user)
    store = get_store()
    case = next((c for c in store.db.cases if c.id == case_id or c.case_code == case_id), None)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")

    added = []
    with store._lock:
        for pdf_path in sorted(store.fixtures_dir.glob("*.pdf")):
            raw = pdf_path.read_bytes()
            file_hash = compute_sha256(raw)
            if any(d.case_id == case.id and d.file_hash == file_hash for d in store.db.documents):
                continue
            pages, _ = extract_pdf_pages(raw)
            doc_id = f"doc-{uuid.uuid4().hex[:8]}"
            now = utc_now_iso()
            doc = CaseDocument(
                id=doc_id,
                hospital_id=HOSPITAL_ID,
                case_id=case.id,
                filename=pdf_path.name,
                content_type="application/pdf",
                size_bytes=len(raw),
                file_hash=file_hash,
                storage_key=f"demo_fixtures/{pdf_path.name}",
                uploaded_by=user.name,
                uploaded_by_role=user.role,
                processing_status=DocumentProcessingStatus.not_extracted,
                page_count=len(pages),
                extracted_pages=pages,
                created_at=now,
                updated_at=now,
            )
            store.db.documents.insert(0, doc)
            added.append(doc)

        store.add_audit(
            actor_id=user.user_id,
            actor_name=user.name,
            actor_role=user.role.value,
            event_type="demo_pack_loaded",
            summary=f"Loaded {len(added)} synthetic demo document(s)",
            case_id=case.id,
            case_code=case.case_code,
        )
        store._save()
    return {"added_count": len(added), "documents": added}


@router.get("/documents/{document_id}")
def get_document_detail(document_id: str, user: UserContext = Depends(get_current_user)):
    store = get_store()
    doc = next((d for d in store.db.documents if d.id == document_id), None)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    ext = next((e for e in store.db.extractions if e.document_id == doc.id), None)
    case = next((c for c in store.db.cases if c.id == doc.case_id), None)
    return {
        "document": doc,
        "extraction": ext,
        "case": case,
    }


@router.get("/documents/{document_id}/content")
def get_document_content(document_id: str, user: UserContext = Depends(get_current_user)):
    store = get_store()
    doc = next((d for d in store.db.documents if d.id == document_id), None)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    file_path = store.data_dir / doc.storage_key
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Stored document file not found")
    return Response(
        content=file_path.read_bytes(),
        media_type=doc.content_type,
        headers={"Content-Disposition": f'inline; filename="{doc.filename}"'},
    )


@router.post("/documents/{document_id}/extract")
def extract_document(document_id: str, user: UserContext = Depends(get_current_user)):
    require_document_upload(user)
    store = get_store()
    doc = next((d for d in store.db.documents if d.id == document_id), None)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    case = next((c for c in store.db.cases if c.id == doc.case_id), None)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")

    try:
        payload, model_used, is_mock = run_gemini_extraction(doc.filename, case.case_code, doc.extracted_pages)
    except Exception as exc:
        with store._lock:
            doc.processing_status = DocumentProcessingStatus.extraction_failed
            doc.extraction_error = str(exc)
            doc.updated_at = utc_now_iso()
            store._save()
        raise HTTPException(
            status_code=502,
            detail=f"AI extraction unavailable; manual review path available. ({exc})",
        )

    now = utc_now_iso()
    ext_id = doc.extraction_id or f"ext-{uuid.uuid4().hex[:8]}"
    extraction = DocumentExtraction(
        id=ext_id,
        document_id=doc.id,
        case_id=case.id,
        hospital_id=HOSPITAL_ID,
        document_type=payload.document_type,
        case_reference=payload.case_reference,
        document_date=payload.document_date,
        facility_name=payload.facility_name,
        signature_marker=payload.signature_marker,
        fields=payload.fields,
        is_mock=is_mock,
        model_used=model_used,
        human_reviewed=False,
        created_at=now,
        updated_at=now,
    )

    with store._lock:
        store.db.extractions = [e for e in store.db.extractions if e.id != ext_id]
        store.db.extractions.insert(0, extraction)
        doc.extraction_id = ext_id
        doc.detected_type = payload.document_type
        doc.processing_status = DocumentProcessingStatus.needs_review
        doc.extraction_error = None
        doc.updated_at = now

        label = "Sample AI output / Demo mode" if is_mock else model_used
        store.add_audit(
            actor_id="system-ai",
            actor_name="WardRelay AI",
            actor_role="ai_extractor",
            event_type="extraction_completed",
            summary=f"Extracted {doc.filename} as {payload.document_type.value} ({label})",
            case_id=case.id,
            case_code=case.case_code,
            is_mock=is_mock,
        )
        store._save()

    _recompute_case(case.id)
    return extraction


@router.patch("/extractions/{extraction_id}/review", response_model=DocumentExtraction)
def review_extraction(
    extraction_id: str,
    payload: ExtractionReviewRequest,
    user: UserContext = Depends(get_current_user),
):
    require_document_upload(user)
    store = get_store()
    ext = next((e for e in store.db.extractions if e.id == extraction_id), None)
    if not ext:
        raise HTTPException(status_code=404, detail="Extraction not found")
    doc = next((d for d in store.db.documents if d.id == ext.document_id), None)
    case = next((c for c in store.db.cases if c.id == ext.case_id), None)

    now = utc_now_iso()
    with store._lock:
        if payload.document_type:
            ext.document_type = payload.document_type
        if payload.case_reference is not None:
            ext.case_reference = payload.case_reference
        if payload.document_date is not None:
            ext.document_date = payload.document_date
        if payload.signature_marker is not None:
            ext.signature_marker = payload.signature_marker

        ext.fields = payload.fields
        ext.human_reviewed = payload.action == "confirm"
        ext.reviewed_by = user.name
        ext.reviewed_at = now
        ext.updated_at = now

        if doc:
            doc.detected_type = ext.document_type
            doc.processing_status = (
                DocumentProcessingStatus.reviewed
                if payload.action == "confirm"
                else DocumentProcessingStatus.needs_review
            )
            doc.updated_at = now

        store.add_audit(
            actor_id=user.user_id,
            actor_name=user.name,
            actor_role=user.role.value,
            event_type="extraction_reviewed",
            summary=f"{'Confirmed' if payload.action == 'confirm' else 'Flagged'} extracted fields for {doc.filename if doc else ext.document_id}",
            case_id=ext.case_id,
            case_code=case.case_code if case else None,
        )
        store._save()

    _recompute_case(ext.case_id)
    return ext


@router.get("/cases/{case_id}/readiness")
def get_case_readiness(case_id: str, user: UserContext = Depends(get_current_user)):
    store = get_store()
    case = next((c for c in store.db.cases if c.id == case_id or c.case_code == case_id), None)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    items = [i for i in store.db.checklist_items if i.case_id == case.id]
    return {
        "case_id": case.id,
        "case_code": case.case_code,
        "status": case.status,
        "confirmed_count": len([i for i in items if i.status == ChecklistItemStatus.confirmed]),
        "total_required": len([i for i in items if i.required]),
        "items": items,
    }


@router.post("/cases/{case_id}/readiness/recheck")
def recheck_case_readiness(case_id: str, user: UserContext = Depends(get_current_user)):
    store = get_store()
    case = next((c for c in store.db.cases if c.id == case_id or c.case_code == case_id), None)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    updated_case, items = _recompute_case(case.id)
    store.add_audit(
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role.value,
        event_type="readiness_rechecked",
        summary=f"Re-evaluated readiness: {updated_case.status.value}",
        case_id=updated_case.id,
        case_code=updated_case.case_code,
    )
    store._save()
    return {
        "case_id": updated_case.id,
        "case_code": updated_case.case_code,
        "status": updated_case.status,
        "confirmed_count": len([i for i in items if i.status == ChecklistItemStatus.confirmed]),
        "total_required": len([i for i in items if i.required]),
        "items": items,
    }


@router.post("/checklist-items/{item_id}/confirm", response_model=CaseChecklistItem)
def confirm_checklist_item(
    item_id: str,
    payload: ConfirmChecklistItemRequest,
    user: UserContext = Depends(get_current_user),
):
    store = get_store()
    item = next((i for i in store.db.checklist_items if i.id == item_id), None)
    if not item:
        raise HTTPException(status_code=404, detail="Checklist item not found")

    require_checklist_confirmation(user, item.owner_department)
    case = next((c for c in store.db.cases if c.id == item.case_id), None)

    now = utc_now_iso()
    with store._lock:
        item.status = payload.status
        if payload.status == ChecklistItemStatus.confirmed:
            item.confirmed_by = user.name
            item.confirmed_at = now
            item.blocker_reason = None
        else:
            item.blocker_reason = payload.note or "Returned to needs confirmation"

        store.add_audit(
            actor_id=user.user_id,
            actor_name=user.name,
            actor_role=user.role.value,
            event_type="checklist_confirmed",
            summary=f"Marked '{item.title}' as {payload.status.value}",
            case_id=item.case_id,
            case_code=case.case_code if case else None,
        )
        store._save()

    _recompute_case(item.case_id)
    return item


@router.get("/tasks")
def list_tasks(
    department: Optional[DepartmentName] = Query(default=None),
    assigned_to_me: bool = Query(default=False),
    case_id: Optional[str] = Query(default=None),
    user: UserContext = Depends(get_current_user),
):
    store = get_store()
    tasks = store.db.tasks
    if department:
        tasks = [t for t in tasks if t.department == department]
    if assigned_to_me:
        tasks = [t for t in tasks if t.assigned_to == user.user_id or t.assigned_to_name == user.name]
    if case_id:
        tasks = [t for t in tasks if t.case_id == case_id]
    return tasks


@router.post("/tasks", response_model=TaskItem, status_code=status.HTTP_201_CREATED)
def create_task(payload: CreateTaskRequest, user: UserContext = Depends(get_current_user)):
    require_task_assignment(user)
    store = get_store()
    case = next((c for c in store.db.cases if c.id == payload.case_id or c.case_code == payload.case_id), None)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")

    now = utc_now_iso()
    member = next((m for m in store.db.members if m.name == payload.assigned_to_name), None)
    task = TaskItem(
        id=f"task-{uuid.uuid4().hex[:8]}",
        hospital_id=HOSPITAL_ID,
        case_id=case.id,
        case_code=case.case_code,
        title=payload.title.strip(),
        description=payload.description,
        department=payload.department,
        assigned_to=member.id if member else None,
        assigned_to_name=payload.assigned_to_name or (member.name if member else None),
        priority=payload.priority,
        status=TaskStatus.todo,
        due_at=payload.due_at or now,
        overdue=False,
        checklist_item_id=payload.checklist_item_id,
        created_at=now,
        updated_at=now,
    )
    with store._lock:
        store.db.tasks.insert(0, task)
        store.add_audit(
            actor_id=user.user_id,
            actor_name=user.name,
            actor_role=user.role.value,
            event_type="task_created",
            summary=f"Created task '{task.title}' for {task.department.value}",
            case_id=case.id,
            case_code=case.case_code,
        )
        store._save()

    _recompute_case(case.id)
    return task


@router.patch("/tasks/{task_id}", response_model=TaskItem)
def update_task(
    task_id: str,
    payload: UpdateTaskRequest,
    user: UserContext = Depends(get_current_user),
):
    store = get_store()
    task = next((t for t in store.db.tasks if t.id == task_id), None)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")

    require_task_update(user, task.department)
    now = utc_now_iso()

    with store._lock:
        if payload.status is not None:
            task.status = payload.status
            if payload.status == TaskStatus.done:
                task.completed_by = user.name
                task.completed_at = now
                task.overdue = False
                task.completion_note = payload.completion_note or task.completion_note
                if task.checklist_item_id:
                    chk = next((i for i in store.db.checklist_items if i.id == task.checklist_item_id), None)
                    if chk:
                        chk.status = ChecklistItemStatus.confirmed
                        chk.confirmed_by = user.name
                        chk.confirmed_at = now
                        chk.blocker_reason = None
        if payload.priority is not None:
            task.priority = payload.priority
        task.updated_at = now

        store.add_audit(
            actor_id=user.user_id,
            actor_name=user.name,
            actor_role=user.role.value,
            event_type="task_updated",
            summary=f"Updated '{task.title}' to {task.status.value}",
            case_id=task.case_id,
            case_code=task.case_code,
        )
        store._save()

    _recompute_case(task.case_id)
    return task


@router.post("/tasks/{task_id}/assign", response_model=TaskItem)
def assign_task(
    task_id: str,
    payload: AssignTaskRequest,
    user: UserContext = Depends(get_current_user),
):
    require_task_assignment(user)
    store = get_store()
    task = next((t for t in store.db.tasks if t.id == task_id), None)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")

    with store._lock:
        task.assigned_to = payload.assigned_to
        task.assigned_to_name = payload.assigned_to_name
        task.updated_at = utc_now_iso()
        store.add_audit(
            actor_id=user.user_id,
            actor_name=user.name,
            actor_role=user.role.value,
            event_type="task_assigned",
            summary=f"Assigned '{task.title}' to {payload.assigned_to_name}",
            case_id=task.case_id,
            case_code=task.case_code,
        )
        store._save()
    return task


@router.get("/cases/{case_id}/timeline")
def get_case_timeline(case_id: str, user: UserContext = Depends(get_current_user)):
    store = get_store()
    case = next((c for c in store.db.cases if c.id == case_id or c.case_code == case_id), None)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    return [a for a in store.db.audit_events if a.case_id == case.id]


@router.get("/approvals")
def get_approvals_queue(user: UserContext = Depends(get_current_user)):
    store = get_store()
    ready_cases = [
        c for c in store.db.cases
        if c.status in (CaseStatus.ready_for_human_review, CaseStatus.review_acknowledged)
    ]
    queue = []
    for c in ready_cases:
        items = [i for i in store.db.checklist_items if i.case_id == c.id]
        confirmed = len([i for i in items if i.status == ChecklistItemStatus.confirmed])
        reviews = [r for r in store.db.review_events if r.case_id == c.id]
        queue.append({
            "case": c,
            "confirmed_count": confirmed,
            "total_count": len(items),
            "latest_review": reviews[0] if reviews else None,
        })
    return {
        "waiting_count": len([c for c in store.db.cases if c.status == CaseStatus.ready_for_human_review]),
        "acknowledged_count": len([c for c in store.db.cases if c.status == CaseStatus.review_acknowledged]),
        "returned_count": len([r for r in store.db.review_events if r.action == "returned"]),
        "items": queue,
    }


@router.post("/cases/{case_id}/review-event", response_model=ReviewEvent)
def create_review_event(
    case_id: str,
    payload: CreateReviewEventRequest,
    user: UserContext = Depends(get_current_user),
):
    require_clinician_review(user)
    store = get_store()
    case = next((c for c in store.db.cases if c.id == case_id or c.case_code == case_id), None)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")

    if payload.action == "returned" and not (payload.reason and payload.reason.strip()):
        raise HTTPException(status_code=400, detail="A reason is required when returning a packet for follow-up.")

    now = utc_now_iso()
    event = ReviewEvent(
        id=f"rev-{uuid.uuid4().hex[:8]}",
        hospital_id=HOSPITAL_ID,
        case_id=case.id,
        action=payload.action,
        reason=payload.reason.strip() if payload.reason else None,
        actor_id=user.user_id,
        actor_name=user.name,
        actor_role=user.role,
        created_at=now,
    )
    with store._lock:
        store.db.review_events.insert(0, event)
        if payload.action == "acknowledged":
            case.status = CaseStatus.review_acknowledged
            summary = f"Clinician review acknowledged for {case.case_code}"
        else:
            case.status = CaseStatus.in_progress
            summary = f"Returned {case.case_code} for administrative follow-up: {event.reason}"
            store.db.tasks.insert(
                0,
                TaskItem(
                    id=f"task-{uuid.uuid4().hex[:8]}",
                    hospital_id=HOSPITAL_ID,
                    case_id=case.id,
                    case_code=case.case_code,
                    title=f"Follow-up: {event.reason[:60]}",
                    department=DepartmentName.coordination,
                    assigned_to="demo-coord-01",
                    assigned_to_name=case.assigned_coordinator,
                    priority=TaskPriority.high,
                    status=TaskStatus.todo,
                    due_at=now,
                    overdue=False,
                    created_at=now,
                    updated_at=now,
                ),
            )
        case.updated_at = now
        store.add_audit(
            actor_id=user.user_id,
            actor_name=user.name,
            actor_role=user.role.value,
            event_type=f"review_{payload.action}",
            summary=summary,
            case_id=case.id,
            case_code=case.case_code,
        )
        store._save()
    return event


@router.get("/audit-events")
def list_audit_events(
    case_code: Optional[str] = Query(default=None),
    actor: Optional[str] = Query(default=None),
    event_type: Optional[str] = Query(default=None),
    user: UserContext = Depends(get_current_user),
):
    store = get_store()
    events = store.db.audit_events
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
):
    store = get_store()
    cases = store.db.cases
    tasks = store.db.tasks
    ready_or_ack = [
        c for c in cases
        if c.status in (CaseStatus.ready_for_human_review, CaseStatus.review_acknowledged)
    ]
    open_blockers = [
        i for i in store.db.checklist_items
        if i.status in (ChecklistItemStatus.blocked, ChecklistItemStatus.needs_confirmation, ChecklistItemStatus.not_found)
    ]
    dept_blockers = []
    mult = 1 if range_days == "today" else (2 if range_days == "7d" else 4)
    for dept in (DepartmentName.nursing, DepartmentName.billing, DepartmentName.pharmacy, DepartmentName.coordination):
        count = len([i for i in open_blockers if i.owner_department == dept])
        dept_blockers.append({"department": dept.value, "blockers": count * mult})

    if range_days == "today":
        movement = [
            {"day": "8a", "count": 1},
            {"day": "10a", "count": 2},
            {"day": "12p", "count": 2},
            {"day": "2p", "count": len(cases)},
        ]
        cases_opened = len(cases)
        moved = len(ready_or_ack)
        median_min = 16
    elif range_days == "7d":
        movement = [
            {"day": "Mon", "count": 2},
            {"day": "Tue", "count": 3},
            {"day": "Wed", "count": 2},
            {"day": "Thu", "count": 4},
            {"day": "Fri", "count": 5},
            {"day": "Sat", "count": 3},
            {"day": "Sun", "count": len(cases)},
        ]
        cases_opened = len(cases) + 12
        moved = len(ready_or_ack) + 8
        median_min = 18
    else:
        movement = [
            {"day": "Wk 1", "count": 9},
            {"day": "Wk 2", "count": 12},
            {"day": "Wk 3", "count": 14},
            {"day": "Wk 4", "count": len(cases) + 7},
        ]
        cases_opened = len(cases) + 36
        moved = len(ready_or_ack) + 26
        median_min = 21

    return {
        "is_synthetic": True,
        "range_days": range_days,
        "cases_opened": cases_opened,
        "moved_to_review": moved,
        "median_checklist_minutes": median_min,
        "open_blockers": len(open_blockers) * mult,
        "blockers_by_department": dept_blockers,
        "movement_by_day": movement,
        "task_aging": [
            {"bucket": "< 2h", "count": len([t for t in tasks if t.status != TaskStatus.done and not t.overdue])},
            {"bucket": "Overdue", "count": len([t for t in tasks if t.status != TaskStatus.done and t.overdue])},
            {"bucket": "Done", "count": len([t for t in tasks if t.status == TaskStatus.done])},
        ],
    }


@router.get("/settings/checklist-rules", response_model=List[ChecklistRule])
def get_checklist_rules(user: UserContext = Depends(get_current_user)):
    store = get_store()
    return sorted(store.db.rules, key=lambda r: r.sort_order)


@router.patch("/settings/checklist-rules", response_model=ChecklistRule)
def update_checklist_rule(
    payload: UpdateChecklistRuleRequest,
    user: UserContext = Depends(get_current_user),
):
    require_admin(user, "update checklist rules")
    store = get_store()
    with store._lock:
        if payload.id:
            rule = next((r for r in store.db.rules if r.id == payload.id), None)
            if not rule:
                raise HTTPException(status_code=404, detail="Rule not found")
            if payload.title is not None:
                rule.title = payload.title
            if payload.description is not None:
                rule.description = payload.description
            if payload.requirement_type is not None:
                rule.requirement_type = payload.requirement_type
            if payload.owner_department is not None:
                rule.owner_department = payload.owner_department
            if payload.required is not None:
                rule.required = payload.required
            if payload.human_confirmation_required is not None:
                rule.human_confirmation_required = payload.human_confirmation_required
            if payload.active is not None:
                rule.active = payload.active
            if payload.sort_order is not None:
                rule.sort_order = payload.sort_order
            summary = f"Updated checklist rule '{rule.title}'"
        else:
            rule = ChecklistRule(
                id=f"rule-{uuid.uuid4().hex[:6]}",
                hospital_id=HOSPITAL_ID,
                title=payload.title or "New administrative requirement",
                description=payload.description or "Hospital-configured administrative rule.",
                requirement_type=payload.requirement_type or "document_present",
                document_type=payload.document_type,
                owner_department=payload.owner_department or DepartmentName.coordination,
                required=payload.required if payload.required is not None else True,
                human_confirmation_required=payload.human_confirmation_required if payload.human_confirmation_required is not None else True,
                active=payload.active if payload.active is not None else True,
                sort_order=payload.sort_order or (len(store.db.rules) + 1),
            )
            store.db.rules.append(rule)
            summary = f"Created checklist rule '{rule.title}'"

        store.add_audit(
            actor_id=user.user_id,
            actor_name=user.name,
            actor_role=user.role.value,
            event_type="rule_changed",
            summary=summary,
        )
        store._save()
        return rule


@router.get("/settings/team")
def get_team_members(user: UserContext = Depends(get_current_user)):
    store = get_store()
    return store.db.members


@router.patch("/settings/team/{member_id}")
def update_member_role(
    member_id: str,
    payload: UpdateMemberRoleRequest,
    user: UserContext = Depends(get_current_user),
):
    require_admin(user, "modify team roles")
    store = get_store()
    member = next((m for m in store.db.members if m.id == member_id), None)
    if not member:
        raise HTTPException(status_code=404, detail="Team member not found")
    with store._lock:
        old_role = member.role.value
        member.role = payload.role
        if payload.department:
            member.department = payload.department
        store.add_audit(
            actor_id=user.user_id,
            actor_name=user.name,
            actor_role=user.role.value,
            event_type="role_changed",
            summary=f"Changed {member.name} role from {old_role} to {payload.role.value}",
        )
        store._save()
    return member


@router.post("/ai/assist")
def ai_assist(payload: AIAssistRequest, user: UserContext = Depends(get_current_user)):
    store = get_store()
    case = None
    items: List[CaseChecklistItem] = []
    if payload.case_id:
        case = next((c for c in store.db.cases if c.id == payload.case_id or c.case_code == payload.case_id), None)
        if case:
            items = [i for i in store.db.checklist_items if i.case_id == case.id]
    return run_ai_assist(payload.prompt, case, items)
