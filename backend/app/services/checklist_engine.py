from typing import List, Tuple
from app.models.schemas import (
    CaseChecklistItem,
    CaseDocument,
    CaseStatus,
    ChecklistItemStatus,
    DepartmentName,
    DischargeCase,
    DocumentExtraction,
    TaskItem,
    TaskStatus,
)


def evaluate_case_readiness(
    current_status: CaseStatus,
    checklist_items: List[CaseChecklistItem],
    documents: List[CaseDocument],
    extractions: List[DocumentExtraction],
    tasks: List[TaskItem],
) -> Tuple[List[CaseChecklistItem], CaseStatus]:
    """Deterministic administrative readiness evaluation.

    Guardrail:
    - AI extractions NEVER mark a checklist item `confirmed`.
    - Only explicit human confirmation (on the checklist item) marks it `confirmed`.
    - Unconfirmed extractions move `not_found` -> `needs_confirmation` and attach evidence.
    - Open overdue or blocking tasks can surface `blocked`.
    - When every required active item is `confirmed`, status becomes `ready_for_human_review`
      (unless already `review_acknowledged`).
    """
    ext_by_doc = {e.document_id: e for e in extractions}
    doc_by_type = {}
    for d in documents:
        if d.detected_type:
            doc_by_type.setdefault(d.detected_type, []).append(d)

    open_tasks_by_item = {}
    for t in tasks:
        if t.checklist_item_id and t.status != TaskStatus.done:
            open_tasks_by_item[t.checklist_item_id] = t

    updated_items: List[CaseChecklistItem] = []
    for item in checklist_items:
        copy = item.model_copy()

        # Attach latest matching document evidence if available
        if copy.document_type and copy.document_type in doc_by_type:
            matched_doc = doc_by_type[copy.document_type][-1]
            copy.evidence_document_id = matched_doc.id
            copy.evidence_label = matched_doc.filename
            ext = ext_by_doc.get(matched_doc.id)
            if ext and ext.fields:
                first_with_snip = next((f for f in ext.fields if f.snippet), ext.fields[0])
                copy.evidence_page = first_with_snip.page
                copy.evidence_snippet = first_with_snip.snippet

            # Only transition from not_found -> needs_confirmation; never auto-confirm!
            if copy.status == ChecklistItemStatus.not_found:
                copy.status = ChecklistItemStatus.needs_confirmation
                copy.blocker_reason = "Document extracted; awaiting human confirmation."

        # Check if an open high/urgent task is blocking this item
        open_task = open_tasks_by_item.get(copy.id)
        if copy.status != ChecklistItemStatus.confirmed and open_task:
            if open_task.overdue or open_task.priority.value in ("high", "urgent"):
                copy.status = ChecklistItemStatus.blocked
                copy.blocker_reason = f"Blocked by open task: {open_task.title}"

        updated_items.append(copy)

    if current_status == CaseStatus.review_acknowledged:
        return updated_items, CaseStatus.review_acknowledged

    required_items = [i for i in updated_items if i.required]
    if required_items and all(i.status == ChecklistItemStatus.confirmed for i in required_items):
        new_status = CaseStatus.ready_for_human_review
    elif any(i.status == ChecklistItemStatus.blocked for i in required_items):
        new_status = CaseStatus.blocked
    elif any(i.status in (ChecklistItemStatus.confirmed, ChecklistItemStatus.needs_confirmation) for i in required_items):
        new_status = CaseStatus.in_progress
    else:
        new_status = CaseStatus.pending

    return updated_items, new_status


def build_readiness_explanation(
    status: CaseStatus,
    checklist_items: List[CaseChecklistItem],
    tasks: List[TaskItem],
) -> str:
    """Deterministic human-readable explanation derived strictly from persisted checklist state."""
    required_items = [i for i in checklist_items if i.required]
    if not required_items:
        return "No active required checklist rules are configured for this case."

    if status == CaseStatus.review_acknowledged:
        return "Clinician administrative review has been acknowledged for this discharge packet."

    confirmed = [i for i in required_items if i.status == ChecklistItemStatus.confirmed]
    if status == CaseStatus.ready_for_human_review or len(confirmed) == len(required_items):
        return (
            f"All {len(required_items)} required administrative item(s) are human-confirmed; "
            "packet is Ready for Human Review."
        )

    reasons: List[str] = []
    for item in required_items:
        if item.status == ChecklistItemStatus.confirmed:
            continue
        dept = item.owner_department.value
        if item.status == ChecklistItemStatus.blocked:
            reasons.append(f"{item.title} ({dept}) is blocked")
        elif item.status == ChecklistItemStatus.needs_confirmation:
            reasons.append(f"{item.title} ({dept}) is awaiting human confirmation")
        else:
            reasons.append(f"{item.title} ({dept}) is missing")

    if len(reasons) == 1:
        summary = reasons[0]
    elif len(reasons) == 2:
        summary = f"{reasons[0]} and {reasons[1]}"
    else:
        summary = f"{', '.join(reasons[:2])}, and {len(reasons) - 2} more requirement(s)"

    overdue_count = len([t for t in tasks if t.status != TaskStatus.done and t.overdue])
    overdue_note = f" ({overdue_count} overdue task(s) open.)" if overdue_count else "."
    return f"Not ready for human review because {summary}{overdue_note}"


def recommend_missing_tasks(
    case: DischargeCase,
    checklist_items: List[CaseChecklistItem],
    tasks: List[TaskItem],
) -> List[dict]:
    """Deterministically recommend department tasks for unconfirmed requirements without open linked tasks."""
    open_item_ids = {t.checklist_item_id for t in tasks if t.checklist_item_id and t.status != TaskStatus.done}
    recommendations: List[dict] = []
    for item in checklist_items:
        if not item.required or item.status == ChecklistItemStatus.confirmed:
            continue
        if item.id in open_item_ids:
            continue
        dept = (
            DepartmentName.coordination.value
            if item.owner_department == DepartmentName.documents
            else item.owner_department.value
        )
        priority = "urgent" if item.status == ChecklistItemStatus.blocked else "high"
        reason = (
            item.blocker_reason
            or (
                "Document extracted; awaiting human verification."
                if item.status == ChecklistItemStatus.needs_confirmation
                else "Required administrative evidence is missing."
            )
        )
        recommendations.append(
            {
                "case_id": case.id,
                "case_code": case.case_code,
                "checklist_item_id": item.id,
                "title": f"Resolve: {item.title}",
                "department": dept,
                "recommended_priority": priority,
                "reason": reason,
            }
        )
    return recommendations
