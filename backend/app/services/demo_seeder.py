import uuid
from datetime import datetime, timedelta, timezone
from typing import Dict
from supabase import Client
from app.models.schemas import (
    CaseStatus,
    ChecklistItemStatus,
    DepartmentName,
    DocumentProcessingStatus,
    DocumentType,
    Role,
    SignatureMarker,
    TaskPriority,
    TaskStatus,
)
from app.services.pdf_parser import build_synthetic_pdf, compute_sha256, extract_pdf_pages

BUCKET_NAME = "case-documents"


def _iso(offset_hours: int = 0) -> str:
    return (datetime.now(timezone.utc) + timedelta(hours=offset_hours)).strftime("%Y-%m-%dT%H:%M:%SZ")


def clear_demo_business_data(sb: Client, hospital_id: str, demo_session_id: str) -> None:
    """Remove all business records and storage objects for a single demo workspace."""
    # Remove storage objects under demo/{demo_session_id}/documents/
    docs_res = sb.table("documents").select("storage_key").eq("hospital_id", hospital_id).execute()
    keys = [r["storage_key"] for r in (docs_res.data or []) if r.get("storage_key")]
    if keys:
        try:
            sb.storage.from_(BUCKET_NAME).remove(keys)
        except Exception:
            pass

    for tbl in (
        "audit_events",
        "review_events",
        "tasks",
        "case_checklist_items",
        "document_extractions",
        "documents",
        "discharge_cases",
        "checklist_rules",
        "departments",
        "invitations",
    ):
        sb.table(tbl).delete().eq("hospital_id", hospital_id).execute()


def seed_demo_workspace(sb: Client, hospital_id: str, demo_session_id: str) -> None:
    """Populate an isolated demo hospital workspace with synthetic records."""
    for dept in ("Documents", "Nursing", "Pharmacy", "Billing", "Coordination", "Clinician"):
        sb.table("departments").insert({"hospital_id": hospital_id, "name": dept}).execute()

    rule_ids: Dict[str, str] = {}
    rule_specs = [
        ("rule-adm", "Admission record present", "Verified synthetic admission record attached.", "document_present", DocumentType.admission_record.value, DepartmentName.documents.value, 1),
        ("rule-dis", "Discharge summary present", "Administrative discharge summary packet attached.", "document_present", DocumentType.discharge_summary.value, DepartmentName.documents.value, 2),
        ("rule-nur", "Nursing clearance attested", "Ward nursing staff confirms handoff checklist.", "attestation", DocumentType.nursing_clearance.value, DepartmentName.nursing.value, 3),
        ("rule-pha", "Pharmacy clearance attested", "Pharmacy confirms medication pack reconciliation.", "attestation", DocumentType.pharmacy_clearance.value, DepartmentName.pharmacy.value, 4),
        ("rule-bil", "Billing settlement marked", "Billing department confirms administrative settlement.", "billing_settlement", DocumentType.billing_clearance.value, DepartmentName.billing.value, 5),
        ("rule-crd", "Coordinator packet check", "Ward coordinator confirms packet completeness.", "packet_check", None, DepartmentName.coordination.value, 6),
    ]
    for key, title, desc, req_type, doc_type, dept, order in rule_specs:
        rid = str(uuid.uuid4())
        rule_ids[key] = rid
        sb.table("checklist_rules").insert(
            {
                "id": rid,
                "hospital_id": hospital_id,
                "title": title,
                "description": desc,
                "requirement_type": req_type,
                "document_type": doc_type,
                "owner_department": dept,
                "required": True,
                "human_confirmation_required": True,
                "active": True,
                "sort_order": order,
            }
        ).execute()

    case_specs = [
        ("WR-DEMO-001", "Aarav Mehta", "DEMO-P-001", "Ward B", "204", "ADM-DEMO-001", "Maya Patil", CaseStatus.blocked.value, DepartmentName.coordination.value, -4, -1),
        ("WR-DEMO-002", "Diya Kulkarni", "DEMO-P-002", "Ward A", "108", "ADM-DEMO-002", "Ravi Shah", CaseStatus.in_progress.value, DepartmentName.nursing.value, -6, -2),
        ("WR-DEMO-003", "Ishaan Rao", "DEMO-P-003", "Ward C", "301", "ADM-DEMO-003", "Ananya Khan", CaseStatus.ready_for_human_review.value, DepartmentName.clinician.value, -10, -2),
        ("WR-DEMO-004", "Mira Deshmukh", "DEMO-P-004", "Ward A", "112", "ADM-DEMO-004", "Sneha Rao", CaseStatus.pending.value, DepartmentName.coordination.value, -3, -3),
        ("WR-DEMO-005", "Kabir Joshi", "DEMO-P-005", "Ward B", "209", "ADM-DEMO-005", "Maya Patil", CaseStatus.blocked.value, DepartmentName.billing.value, -18, -3),
        ("WR-DEMO-006", "Nila Das", "DEMO-P-006", "Ward C", "305", "ADM-DEMO-006", "Maya Patil", CaseStatus.review_acknowledged.value, DepartmentName.clinician.value, -24, -4),
    ]

    case_ids: Dict[str, str] = {}
    for code, pname, pcode, ward, bed, adm_ref, coord, st, dept, ch, uh in case_specs:
        cid = str(uuid.uuid4())
        case_ids[code] = cid
        sb.table("discharge_cases").insert(
            {
                "id": cid,
                "hospital_id": hospital_id,
                "case_code": code,
                "patient_display_name": pname,
                "patient_code": pcode,
                "ward": ward,
                "bed": bed,
                "admission_reference": adm_ref,
                "assigned_coordinator": coord,
                "status": st,
                "owner_department": dept,
                "created_at": _iso(ch),
                "updated_at": _iso(uh),
            }
        ).execute()

    # Upload 4 synthetic PDFs for WR-DEMO-001 under demo/{demo_session_id}/documents/
    c1_id = case_ids["WR-DEMO-001"]
    pdf_specs = [
        (
            "admission_record_demo.pdf",
            "Admission Record (Synthetic)",
            [
                "Facility: Northside General (Demo)",
                "Case Reference: WR-DEMO-001",
                "Synthetic Patient: Aarav Mehta (DEMO-P-001)",
                "Ward / Bed: Ward B / 204",
                "Date: 22 Dec 2026",
                "Signature: Verified - Intake Desk",
            ],
            DocumentType.admission_record,
            DocumentProcessingStatus.reviewed,
            True,
            SignatureMarker.present,
            0.93,
        ),
        (
            "discharge_summary_demo.pdf",
            "Discharge Summary Packet (Synthetic)",
            [
                "Facility: Northside General (Demo)",
                "Case Reference: WR-DEMO-001",
                "Synthetic Patient: Aarav Mehta (DEMO-P-001)",
                "Date: 22 Dec 2026",
                "Signature: Verified - Attending Desk",
            ],
            DocumentType.discharge_summary,
            DocumentProcessingStatus.reviewed,
            True,
            SignatureMarker.present,
            0.91,
        ),
        (
            "nursing_clearance_demo.pdf",
            "Nursing Clearance Form (Synthetic)",
            [
                "Facility: Northside General (Demo)",
                "Case Reference: WR-DEMO-001",
                "Department: Nursing",
                "Status: Awaiting supervisor check",
                "Date: 22 Dec 2026",
                "Signature: Unclear - Demo signature block",
            ],
            DocumentType.nursing_clearance,
            DocumentProcessingStatus.needs_review,
            False,
            SignatureMarker.unclear,
            0.54,
        ),
        (
            "billing_clearance_demo.pdf",
            "Billing Settlement Sheet (Synthetic)",
            [
                "Facility: Northside General (Demo)",
                "Case Reference: WR-DEMO-001",
                "Department: Billing",
                "Settlement Status: Marked Settled (Synthetic)",
                "Date: 22 Dec 2026",
                "Signature: Verified - Billing Desk",
            ],
            DocumentType.billing_clearance,
            DocumentProcessingStatus.not_extracted,
            False,
            SignatureMarker.present,
            0.90,
        ),
    ]

    doc_ids: Dict[str, str] = {}
    for fname, title, lines, dtype, pstatus, create_reviewed, sig_marker, sig_conf in pdf_specs:
        raw = build_synthetic_pdf(title, lines)
        pages, _ = extract_pdf_pages(raw)
        did = str(uuid.uuid4())
        doc_ids[fname] = did
        skey = f"demo/{demo_session_id}/documents/{did}.pdf"
        sb.storage.from_(BUCKET_NAME).upload(
            path=skey,
            file=raw,
            file_options={"content-type": "application/pdf"},
        )

        ext_id = None
        if pstatus != DocumentProcessingStatus.not_extracted:
            ext_id = str(uuid.uuid4())

        sb.table("documents").insert(
            {
                "id": did,
                "hospital_id": hospital_id,
                "case_id": c1_id,
                "filename": fname,
                "content_type": "application/pdf",
                "size_bytes": len(raw),
                "file_hash": compute_sha256(raw),
                "storage_key": skey,
                "uploaded_by": "Maya Patil",
                "uploaded_by_role": Role.ward_coordinator.value,
                "processing_status": pstatus.value,
                "detected_type": dtype.value if pstatus != DocumentProcessingStatus.not_extracted else None,
                "page_count": len(pages),
                "extracted_pages": pages,
                "extraction_id": ext_id,
                "created_at": _iso(-2),
                "updated_at": _iso(-1),
            }
        ).execute()

        if ext_id:
            sb.table("document_extractions").insert(
                {
                    "id": ext_id,
                    "hospital_id": hospital_id,
                    "case_id": c1_id,
                    "document_id": did,
                    "document_type": dtype.value,
                    "case_reference": "WR-DEMO-001",
                    "document_date": "22 Dec 2026",
                    "facility_name": "Northside General (Demo)",
                    "signature_marker": sig_marker.value,
                    "fields_json": [
                        {"key": "document_type", "label": "Document type", "value": dtype.value.replace("_", " ").title(), "confidence": 0.96, "page": 1, "snippet": f"Case Reference: WR-DEMO-001", "confirmed": create_reviewed, "flagged": False},
                        {"key": "case_reference", "label": "Case reference", "value": "WR-DEMO-001", "confidence": 0.92, "page": 1, "snippet": "Case Reference: WR-DEMO-001", "confirmed": create_reviewed, "flagged": False},
                        {"key": "document_date", "label": "Document date", "value": "22 Dec 2026", "confidence": 0.88, "page": 1, "snippet": "Date: 22 Dec 2026", "confirmed": create_reviewed, "flagged": False},
                        {"key": "signature_detected", "label": "Signature detected", "value": ("Unclear - review" if sig_marker == SignatureMarker.unclear else "Verified"), "confidence": sig_conf, "page": 1, "snippet": ("Signature: Unclear - Demo signature block" if sig_marker == SignatureMarker.unclear else "Signature: Verified"), "confirmed": create_reviewed, "flagged": False},
                    ],
                    "is_mock": True,
                    "model_used": "demo-seed-fixture",
                    "human_reviewed": create_reviewed,
                    "reviewed_by": "Maya Patil" if create_reviewed else None,
                    "reviewed_at": _iso(-1) if create_reviewed else None,
                }
            ).execute()

    # Checklist items for all 6 cases
    status_matrices = {
        "WR-DEMO-001": {
            "rule-adm": ChecklistItemStatus.confirmed,
            "rule-dis": ChecklistItemStatus.confirmed,
            "rule-nur": ChecklistItemStatus.needs_confirmation,
            "rule-pha": ChecklistItemStatus.confirmed,
            "rule-bil": ChecklistItemStatus.blocked,
            "rule-crd": ChecklistItemStatus.confirmed,
        },
        "WR-DEMO-002": {
            "rule-adm": ChecklistItemStatus.confirmed,
            "rule-dis": ChecklistItemStatus.confirmed,
            "rule-nur": ChecklistItemStatus.confirmed,
            "rule-pha": ChecklistItemStatus.needs_confirmation,
            "rule-bil": ChecklistItemStatus.needs_confirmation,
            "rule-crd": ChecklistItemStatus.not_found,
        },
        "WR-DEMO-003": {k: ChecklistItemStatus.confirmed for k in rule_ids},
        "WR-DEMO-004": {
            "rule-adm": ChecklistItemStatus.confirmed,
            "rule-dis": ChecklistItemStatus.not_found,
            "rule-nur": ChecklistItemStatus.not_found,
            "rule-pha": ChecklistItemStatus.not_found,
            "rule-bil": ChecklistItemStatus.not_found,
            "rule-crd": ChecklistItemStatus.not_found,
        },
        "WR-DEMO-005": {
            "rule-adm": ChecklistItemStatus.confirmed,
            "rule-dis": ChecklistItemStatus.confirmed,
            "rule-nur": ChecklistItemStatus.confirmed,
            "rule-pha": ChecklistItemStatus.blocked,
            "rule-bil": ChecklistItemStatus.blocked,
            "rule-crd": ChecklistItemStatus.needs_confirmation,
        },
        "WR-DEMO-006": {k: ChecklistItemStatus.confirmed for k in rule_ids},
    }

    chk_ids: Dict[str, str] = {}
    for code, cid in case_ids.items():
        for rkey, title, desc, req_type, doc_type, dept, _order in rule_specs:
            st = status_matrices[code][rkey]
            chk_id = str(uuid.uuid4())
            chk_ids[f"{code}:{rkey}"] = chk_id
            ev_doc = None
            ev_lbl = None
            ev_page = None
            ev_snip = None
            if code == "WR-DEMO-001":
                if rkey == "rule-adm":
                    ev_doc, ev_lbl, ev_page, ev_snip = doc_ids["admission_record_demo.pdf"], "admission_record_demo.pdf", 1, "Case Reference: WR-DEMO-001"
                elif rkey == "rule-dis":
                    ev_doc, ev_lbl, ev_page, ev_snip = doc_ids["discharge_summary_demo.pdf"], "discharge_summary_demo.pdf", 1, "Case Reference: WR-DEMO-001"
                elif rkey == "rule-nur":
                    ev_doc, ev_lbl, ev_page, ev_snip = doc_ids["nursing_clearance_demo.pdf"], "nursing_clearance_demo.pdf", 1, "Signature: Unclear - Demo signature block"
                elif rkey == "rule-bil":
                    ev_doc, ev_lbl, ev_page, ev_snip = doc_ids["billing_clearance_demo.pdf"], "billing_clearance_demo.pdf", 1, "Awaiting extraction & billing confirmation"

            sb.table("case_checklist_items").insert(
                {
                    "id": chk_id,
                    "hospital_id": hospital_id,
                    "case_id": cid,
                    "rule_id": rule_ids[rkey],
                    "title": title,
                    "description": desc,
                    "requirement_type": req_type,
                    "document_type": doc_type,
                    "owner_department": dept,
                    "required": True,
                    "status": st.value,
                    "evidence_document_id": ev_doc,
                    "evidence_label": ev_lbl,
                    "evidence_page": ev_page,
                    "evidence_snippet": ev_snip,
                    "confirmed_by": "Maya Patil" if st == ChecklistItemStatus.confirmed else None,
                    "confirmed_at": _iso(-1) if st == ChecklistItemStatus.confirmed else None,
                    "blocker_reason": "Pending department confirmation" if st in (ChecklistItemStatus.blocked, ChecklistItemStatus.needs_confirmation) else None,
                }
            ).execute()

    # 12 tasks across departments
    task_specs = [
        ("WR-DEMO-001", "Confirm nursing clearance signature", DepartmentName.nursing, "Ravi Shah", TaskPriority.high, TaskStatus.todo, True, "WR-DEMO-001:rule-nur"),
        ("WR-DEMO-001", "Verify billing settlement", DepartmentName.billing, "Sneha Rao", TaskPriority.urgent, TaskStatus.todo, True, "WR-DEMO-001:rule-bil"),
        ("WR-DEMO-002", "Review pharmacy return slip", DepartmentName.pharmacy, "Ananya Khan", TaskPriority.normal, TaskStatus.in_progress, False, "WR-DEMO-002:rule-pha"),
        ("WR-DEMO-002", "Confirm billing ledger closure", DepartmentName.billing, "Sneha Rao", TaskPriority.normal, TaskStatus.todo, False, "WR-DEMO-002:rule-bil"),
        ("WR-DEMO-004", "Assign coordinator packet check", DepartmentName.coordination, "Maya Patil", TaskPriority.normal, TaskStatus.in_progress, False, "WR-DEMO-004:rule-crd"),
        ("WR-DEMO-003", "Admission document checked", DepartmentName.nursing, "Ravi Shah", TaskPriority.normal, TaskStatus.done, False, None),
        ("WR-DEMO-005", "Pharmacy attestation follow-up", DepartmentName.pharmacy, "Ananya Khan", TaskPriority.high, TaskStatus.todo, True, "WR-DEMO-005:rule-pha"),
        ("WR-DEMO-005", "Resolve insurance co-pay receipt", DepartmentName.billing, "Sneha Rao", TaskPriority.high, TaskStatus.in_progress, False, "WR-DEMO-005:rule-bil"),
        ("WR-DEMO-003", "Pharmacy clearance completed", DepartmentName.pharmacy, "Ananya Khan", TaskPriority.normal, TaskStatus.done, False, None),
        ("WR-DEMO-006", "Re-verify coordinator packet notes", DepartmentName.coordination, "Maya Patil", TaskPriority.normal, TaskStatus.done, False, None),
        ("WR-DEMO-004", "Collect ward nursing handoff sheet", DepartmentName.nursing, "Ravi Shah", TaskPriority.normal, TaskStatus.todo, False, "WR-DEMO-004:rule-nur"),
        ("WR-DEMO-001", "Admission record verified", DepartmentName.coordination, "Maya Patil", TaskPriority.low, TaskStatus.done, False, None),
    ]
    for code, title, dept, owner, prio, st, overdue, chk_key in task_specs:
        sb.table("tasks").insert(
            {
                "id": str(uuid.uuid4()),
                "hospital_id": hospital_id,
                "case_id": case_ids[code],
                "case_code": code,
                "title": title,
                "department": dept.value,
                "assigned_to_name": owner,
                "priority": prio.value,
                "status": st.value,
                "due_at": _iso(4),
                "overdue": overdue,
                "checklist_item_id": chk_ids.get(chk_key) if chk_key else None,
                "completed_by": owner if st == TaskStatus.done else None,
                "completed_at": _iso(-1) if st == TaskStatus.done else None,
            }
        ).execute()

    sb.table("review_events").insert(
        {
            "id": str(uuid.uuid4()),
            "hospital_id": hospital_id,
            "case_id": case_ids["WR-DEMO-006"],
            "action": "acknowledged",
            "reason": None,
            "actor_id": str(uuid.uuid4()),
            "actor_name": "Dr. Vikram Nair",
            "actor_role": Role.clinician.value,
        }
    ).execute()

    for code, actor, arole, etype, summary, is_mock in [
        ("WR-DEMO-001", "Maya Patil", "ward_coordinator", "document_uploaded", "Uploaded nursing_clearance_demo.pdf", False),
        ("WR-DEMO-001", "WardRelay AI", "ai_extractor", "extraction_completed", "Extraction completed (SIMULATED AI OUTPUT — DEMO MODE)", True),
        ("WR-DEMO-001", "Ravi Shah", "nurse", "checklist_confirmed", "Confirmed admission record", False),
        ("WR-DEMO-001", "Alex Morgan", "administrator", "task_assigned", "Assigned Verify billing settlement to Billing", False),
        ("WR-DEMO-006", "Dr. Vikram Nair", "clinician", "review_acknowledged", "Clinician review acknowledged for WR-DEMO-006", False),
    ]:
        sb.table("audit_events").insert(
            {
                "id": str(uuid.uuid4()),
                "hospital_id": hospital_id,
                "case_id": case_ids[code],
                "case_code": code,
                "actor_id": "demo-seed",
                "actor_name": actor,
                "actor_role": arole,
                "event_type": etype,
                "summary": summary,
                "is_mock": is_mock,
            }
        ).execute()


def cleanup_expired_demo_sessions(sb: Client) -> None:
    """Best-effort cleanup of expired or revoked demo sessions and their workspaces."""
    now_iso = _iso(0)
    res = (
        sb.table("demo_sessions")
        .select("id, hospital_id, expires_at, revoked")
        .or_(f"revoked.eq.true,expires_at.lt.{now_iso}")
        .limit(10)
        .execute()
    )
    for row in res.data or []:
        try:
            clear_demo_business_data(sb, row["hospital_id"], row["id"])
            sb.table("hospitals").delete().eq("id", row["hospital_id"]).eq("is_demo", True).execute()
        except Exception:
            pass
