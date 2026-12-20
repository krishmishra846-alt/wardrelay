from typing import List, Tuple
from app.models.schemas import (
    CaseChecklistItem,
    CaseDocument,
    CaseStatus,
    ChecklistItemStatus,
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
