import json
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional
from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.models.schemas import (
    AuditEvent,
    CaseChecklistItem,
    CaseDocument,
    CaseStatus,
    ChecklistItemStatus,
    ChecklistRule,
    DepartmentName,
    DischargeCase,
    DocumentExtraction,
    DocumentProcessingStatus,
    DocumentType,
    ExtractedField,
    ReviewEvent,
    Role,
    SignatureMarker,
    TaskItem,
    TaskPriority,
    TaskStatus,
    TeamMember,
)
from app.services.pdf_parser import build_synthetic_pdf, compute_sha256, extract_pdf_pages

HOSPITAL_ID = "hosp-northside-01"
NOW_ISO = "2026-12-22T09:00:00Z"


class DemoDatabase(BaseModel):
    hospital_id: str = HOSPITAL_ID
    hospital_name: str = "Northside General"
    members: List[TeamMember] = Field(default_factory=list)
    rules: List[ChecklistRule] = Field(default_factory=list)
    cases: List[DischargeCase] = Field(default_factory=list)
    documents: List[CaseDocument] = Field(default_factory=list)
    extractions: List[DocumentExtraction] = Field(default_factory=list)
    checklist_items: List[CaseChecklistItem] = Field(default_factory=list)
    tasks: List[TaskItem] = Field(default_factory=list)
    review_events: List[ReviewEvent] = Field(default_factory=list)
    audit_events: List[AuditEvent] = Field(default_factory=list)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class WardRelayStore:
    def __init__(self, data_dir: Optional[Path] = None) -> None:
        settings = get_settings()
        base = data_dir or Path(settings.data_dir)
        self.data_dir = base
        self.uploads_dir = base / "uploads"
        self.fixtures_dir = base / "demo_fixtures"
        self.state_file = base / "demo_state.json"
        self._lock = threading.Lock()
        self._ensure_dirs()
        self._ensure_demo_pdfs()
        if self.state_file.exists():
            self.db = DemoDatabase.model_validate_json(self.state_file.read_text(encoding="utf-8"))
        else:
            self.db = self._build_seed_db()
            self._save()

    def _ensure_dirs(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.uploads_dir.mkdir(parents=True, exist_ok=True)
        self.fixtures_dir.mkdir(parents=True, exist_ok=True)

    def _ensure_demo_pdfs(self) -> None:
        specs = {
            "admission_record_demo.pdf": (
                "Admission Record (Synthetic)",
                [
                    "Facility: Northside General",
                    "Case Reference: WR-26018",
                    "Synthetic Patient: Aarav Mehta (DEMO-P-001)",
                    "Ward / Bed: Ward B / 204",
                    "Admission Reference: ADM-DEMO-018",
                    "Date: 20 Dec 2026",
                    "Signature: Verified - Intake Desk",
                ],
            ),
            "discharge_summary_demo.pdf": (
                "Discharge Summary Packet (Synthetic)",
                [
                    "Facility: Northside General",
                    "Case Reference: WR-26018",
                    "Synthetic Patient: Aarav Mehta (DEMO-P-001)",
                    "Administrative Summary: Routine inpatient stay record prepared for coordination.",
                    "Date: 22 Dec 2026",
                    "Signature: Verified - Attending Desk",
                ],
            ),
            "nursing_clearance_demo.pdf": (
                "Nursing Clearance Form (Synthetic)",
                [
                    "Facility: Northside General",
                    "Case Reference: WR-26018",
                    "Department: Nursing",
                    "Status: Awaiting supervisor check",
                    "Date: 22 Dec 2026",
                    "Signature: Unclear - Demo signature block",
                ],
            ),
            "billing_clearance_demo.pdf": (
                "Billing Settlement Sheet (Synthetic)",
                [
                    "Facility: Northside General",
                    "Case Reference: WR-26018",
                    "Department: Billing",
                    "Account Reference: BILL-DEMO-26018",
                    "Settlement Status: Marked Settled (Synthetic)",
                    "Date: 22 Dec 2026",
                    "Signature: Verified - Billing Desk",
                ],
            ),
        }
        for filename, (title, lines) in specs.items():
            target = self.fixtures_dir / filename
            if not target.exists():
                target.write_bytes(build_synthetic_pdf(title, lines))

    def _save(self) -> None:
        self.state_file.write_text(self.db.model_dump_json(indent=2), encoding="utf-8")

    def reset_demo_data(self) -> DemoDatabase:
        with self._lock:
            self._ensure_demo_pdfs()
            self.db = self._build_seed_db()
            self._save()
            return self.db

    def _build_seed_db(self) -> DemoDatabase:
        members = [
            TeamMember(id="demo-admin-01", hospital_id=HOSPITAL_ID, name="Alex Morgan", email="alex@northside.demo", role=Role.administrator, department=DepartmentName.coordination),
            TeamMember(id="demo-coord-01", hospital_id=HOSPITAL_ID, name="Maya Patil", email="maya.patil@northside.demo", role=Role.ward_coordinator, department=DepartmentName.coordination),
            TeamMember(id="demo-nurse-01", hospital_id=HOSPITAL_ID, name="Ravi Shah", email="ravi.shah@northside.demo", role=Role.nurse, department=DepartmentName.nursing),
            TeamMember(id="demo-pharm-01", hospital_id=HOSPITAL_ID, name="Ananya Khan", email="ananya.khan@northside.demo", role=Role.pharmacy, department=DepartmentName.pharmacy),
            TeamMember(id="demo-bill-01", hospital_id=HOSPITAL_ID, name="Sneha Rao", email="sneha.rao@northside.demo", role=Role.billing, department=DepartmentName.billing),
            TeamMember(id="demo-clin-01", hospital_id=HOSPITAL_ID, name="Dr. Vikram Nair", email="vikram.nair@northside.demo", role=Role.clinician, department=DepartmentName.clinician),
        ]

        rules = [
            ChecklistRule(id="rule-adm", hospital_id=HOSPITAL_ID, title="Admission record present", description="Verified synthetic admission record attached.", requirement_type="document_present", document_type=DocumentType.admission_record, owner_department=DepartmentName.documents, required=True, human_confirmation_required=True, active=True, sort_order=1),
            ChecklistRule(id="rule-dis", hospital_id=HOSPITAL_ID, title="Discharge summary present", description="Administrative discharge summary packet attached.", requirement_type="document_present", document_type=DocumentType.discharge_summary, owner_department=DepartmentName.documents, required=True, human_confirmation_required=True, active=True, sort_order=2),
            ChecklistRule(id="rule-nur", hospital_id=HOSPITAL_ID, title="Nursing clearance attested", description="Ward nursing staff confirms handoff checklist.", requirement_type="attestation", document_type=DocumentType.nursing_clearance, owner_department=DepartmentName.nursing, required=True, human_confirmation_required=True, active=True, sort_order=3),
            ChecklistRule(id="rule-pha", hospital_id=HOSPITAL_ID, title="Pharmacy clearance attested", description="Pharmacy confirms medication pack return/reconciliation.", requirement_type="attestation", document_type=DocumentType.pharmacy_clearance, owner_department=DepartmentName.pharmacy, required=True, human_confirmation_required=True, active=True, sort_order=4),
            ChecklistRule(id="rule-bil", hospital_id=HOSPITAL_ID, title="Billing settlement marked", description="Billing department confirms administrative settlement.", requirement_type="billing_settlement", document_type=DocumentType.billing_clearance, owner_department=DepartmentName.billing, required=True, human_confirmation_required=True, active=True, sort_order=5),
            ChecklistRule(id="rule-crd", hospital_id=HOSPITAL_ID, title="Coordinator packet check", description="Ward coordinator confirms packet completeness.", requirement_type="packet_check", document_type=None, owner_department=DepartmentName.coordination, required=True, human_confirmation_required=True, active=True, sort_order=6),
        ]

        cases = [
            DischargeCase(id="case-26018", hospital_id=HOSPITAL_ID, case_code="WR-26018", patient_display_name="Aarav Mehta", patient_code="DEMO-P-001", ward="Ward B", bed="204", admission_reference="ADM-DEMO-018", assigned_coordinator="Maya Patil", status=CaseStatus.blocked, owner_department=DepartmentName.coordination, created_at="2026-12-22T07:30:00Z", updated_at="2026-12-22T09:02:00Z"),
            DischargeCase(id="case-26017", hospital_id=HOSPITAL_ID, case_code="WR-26017", patient_display_name="Diya Kulkarni", patient_code="DEMO-P-002", ward="Ward A", bed="108", admission_reference="ADM-DEMO-017", assigned_coordinator="Ravi Shah", status=CaseStatus.in_progress, owner_department=DepartmentName.nursing, created_at="2026-12-22T06:45:00Z", updated_at="2026-12-22T08:40:00Z"),
            DischargeCase(id="case-26016", hospital_id=HOSPITAL_ID, case_code="WR-26016", patient_display_name="Ishaan Rao", patient_code="DEMO-P-003", ward="Ward C", bed="301", admission_reference="ADM-DEMO-016", assigned_coordinator="Ananya Khan", status=CaseStatus.ready_for_human_review, owner_department=DepartmentName.clinician, created_at="2026-12-21T15:10:00Z", updated_at="2026-12-22T08:15:00Z"),
            DischargeCase(id="case-26015", hospital_id=HOSPITAL_ID, case_code="WR-26015", patient_display_name="Mira Deshmukh", patient_code="DEMO-P-004", ward="Ward A", bed="112", admission_reference="ADM-DEMO-015", assigned_coordinator="Sneha Rao", status=CaseStatus.pending, owner_department=DepartmentName.coordination, created_at="2026-12-22T05:20:00Z", updated_at="2026-12-22T07:10:00Z"),
            DischargeCase(id="case-26014", hospital_id=HOSPITAL_ID, case_code="WR-26014", patient_display_name="Kabir Joshi", patient_code="DEMO-P-005", ward="Ward B", bed="209", admission_reference="ADM-DEMO-014", assigned_coordinator="Maya Patil", status=CaseStatus.blocked, owner_department=DepartmentName.billing, created_at="2026-12-21T11:00:00Z", updated_at="2026-12-22T08:05:00Z"),
            DischargeCase(id="case-26006", hospital_id=HOSPITAL_ID, case_code="WR-26006", patient_display_name="Nila Das", patient_code="DEMO-P-006", ward="Ward C", bed="305", admission_reference="ADM-DEMO-006", assigned_coordinator="Maya Patil", status=CaseStatus.ready_for_human_review, owner_department=DepartmentName.clinician, created_at="2026-12-21T09:00:00Z", updated_at="2026-12-22T07:50:00Z"),
        ]

        # Seed documents for WR-26018 from demo_fixtures
        documents: List[CaseDocument] = []
        extractions: List[DocumentExtraction] = []

        def add_fixture_doc(doc_id: str, case_id: str, filename: str, doc_type: DocumentType, proc_status: DocumentProcessingStatus, ext_id: Optional[str] = None, sig_marker: SignatureMarker = SignatureMarker.present, sig_conf: float = 0.91):
            path = self.fixtures_dir / filename
            raw = path.read_bytes()
            pages, _ = extract_pdf_pages(raw)
            storage_key = f"demo_fixtures/{filename}"
            documents.append(
                CaseDocument(
                    id=doc_id,
                    hospital_id=HOSPITAL_ID,
                    case_id=case_id,
                    filename=filename,
                    content_type="application/pdf",
                    size_bytes=len(raw),
                    file_hash=compute_sha256(raw),
                    storage_key=storage_key,
                    uploaded_by="Maya Patil",
                    uploaded_by_role=Role.ward_coordinator,
                    processing_status=proc_status,
                    detected_type=doc_type if proc_status != DocumentProcessingStatus.not_extracted else None,
                    page_count=len(pages),
                    extracted_pages=pages,
                    extraction_id=ext_id,
                    created_at="2026-12-22T08:15:00Z",
                    updated_at="2026-12-22T08:30:00Z",
                )
            )
            if ext_id:
                extractions.append(
                    DocumentExtraction(
                        id=ext_id,
                        document_id=doc_id,
                        case_id=case_id,
                        hospital_id=HOSPITAL_ID,
                        document_type=doc_type,
                        case_reference="WR-26018",
                        document_date="22 Dec 2026",
                        facility_name="Northside General",
                        signature_marker=sig_marker,
                        fields=[
                            ExtractedField(key="document_type", label="Document type", value=doc_type.value.replace("_", " ").title(), confidence=0.96, page=1, snippet=f"NORTHSIDE GENERAL — {doc_type.value.replace('_', ' ').title()}", confirmed=(proc_status == DocumentProcessingStatus.reviewed)),
                            ExtractedField(key="case_reference", label="Case reference", value="WR-26018", confidence=0.92, page=1, snippet="Case Reference: WR-26018", confirmed=(proc_status == DocumentProcessingStatus.reviewed)),
                            ExtractedField(key="document_date", label="Document date", value="22 Dec 2026", confidence=0.88, page=1, snippet="Date: 22 Dec 2026", confirmed=(proc_status == DocumentProcessingStatus.reviewed)),
                            ExtractedField(key="signature_detected", label="Signature detected", value=("Unclear - review" if sig_marker == SignatureMarker.unclear else "Verified"), confidence=sig_conf, page=1, snippet=("Signature: Unclear - Demo signature block" if sig_marker == SignatureMarker.unclear else "Signature: Verified"), confirmed=(proc_status == DocumentProcessingStatus.reviewed)),
                        ],
                        is_mock=True,
                        model_used="demo-deterministic-fixture",
                        human_reviewed=(proc_status == DocumentProcessingStatus.reviewed),
                        reviewed_by=("Maya Patil" if proc_status == DocumentProcessingStatus.reviewed else None),
                        reviewed_at=("2026-12-22T08:35:00Z" if proc_status == DocumentProcessingStatus.reviewed else None),
                        created_at="2026-12-22T08:20:00Z",
                        updated_at="2026-12-22T08:35:00Z",
                    )
                )

        add_fixture_doc("doc-26018-adm", "case-26018", "admission_record_demo.pdf", DocumentType.admission_record, DocumentProcessingStatus.reviewed, "ext-26018-adm")
        add_fixture_doc("doc-26018-nur", "case-26018", "nursing_clearance_demo.pdf", DocumentType.nursing_clearance, DocumentProcessingStatus.needs_review, "ext-26018-nur", SignatureMarker.unclear, 0.54)
        add_fixture_doc("doc-26018-bil", "case-26018", "billing_clearance_demo.pdf", DocumentType.billing_clearance, DocumentProcessingStatus.not_extracted, None)
        add_fixture_doc("doc-26018-dis", "case-26018", "discharge_summary_demo.pdf", DocumentType.discharge_summary, DocumentProcessingStatus.reviewed, "ext-26018-dis")

        checklist_items: List[CaseChecklistItem] = []

        def attach_checklist(case: DischargeCase, status_map: Dict[str, ChecklistItemStatus]) -> None:
            for r in rules:
                st = status_map.get(r.id, ChecklistItemStatus.not_found)
                ev_doc = None
                ev_label = None
                ev_page = None
                ev_snip = None
                if case.id == "case-26018":
                    if r.id == "rule-adm":
                        ev_doc, ev_label, ev_page, ev_snip = "doc-26018-adm", "admission_record_demo.pdf", 1, "Case Reference: WR-26018"
                    elif r.id == "rule-dis":
                        ev_doc, ev_label, ev_page, ev_snip = "doc-26018-dis", "discharge_summary_demo.pdf", 1, "Case Reference: WR-26018"
                    elif r.id == "rule-nur":
                        ev_doc, ev_label, ev_page, ev_snip = "doc-26018-nur", "nursing_clearance_demo.pdf", 1, "Signature: Unclear - Demo signature block"
                    elif r.id == "rule-bil":
                        ev_doc, ev_label, ev_page, ev_snip = "doc-26018-bil", "billing_clearance_demo.pdf", 1, "Awaiting extraction & billing confirmation"
                checklist_items.append(
                    CaseChecklistItem(
                        id=f"chk-{case.id}-{r.id}",
                        hospital_id=HOSPITAL_ID,
                        case_id=case.id,
                        rule_id=r.id,
                        title=r.title,
                        description=r.description,
                        requirement_type=r.requirement_type,
                        document_type=r.document_type,
                        owner_department=r.owner_department,
                        required=r.required,
                        status=st,
                        evidence_document_id=ev_doc,
                        evidence_label=ev_label,
                        evidence_page=ev_page,
                        evidence_snippet=ev_snip,
                        confirmed_by=("Maya Patil" if st == ChecklistItemStatus.confirmed else None),
                        confirmed_at=("2026-12-22T08:30:00Z" if st == ChecklistItemStatus.confirmed else None),
                        blocker_reason=("Pending department confirmation" if st in (ChecklistItemStatus.blocked, ChecklistItemStatus.needs_confirmation) else None),
                    )
                )

        attach_checklist(cases[0], {
            "rule-adm": ChecklistItemStatus.confirmed,
            "rule-dis": ChecklistItemStatus.confirmed,
            "rule-nur": ChecklistItemStatus.needs_confirmation,
            "rule-pha": ChecklistItemStatus.confirmed,
            "rule-bil": ChecklistItemStatus.blocked,
            "rule-crd": ChecklistItemStatus.confirmed,
        })
        attach_checklist(cases[1], {
            "rule-adm": ChecklistItemStatus.confirmed,
            "rule-dis": ChecklistItemStatus.confirmed,
            "rule-nur": ChecklistItemStatus.confirmed,
            "rule-pha": ChecklistItemStatus.needs_confirmation,
            "rule-bil": ChecklistItemStatus.needs_confirmation,
            "rule-crd": ChecklistItemStatus.not_found,
        })
        attach_checklist(cases[2], {r.id: ChecklistItemStatus.confirmed for r in rules})
        attach_checklist(cases[3], {
            "rule-adm": ChecklistItemStatus.confirmed,
            "rule-dis": ChecklistItemStatus.not_found,
            "rule-nur": ChecklistItemStatus.not_found,
            "rule-pha": ChecklistItemStatus.not_found,
            "rule-bil": ChecklistItemStatus.not_found,
            "rule-crd": ChecklistItemStatus.not_found,
        })
        attach_checklist(cases[4], {
            "rule-adm": ChecklistItemStatus.confirmed,
            "rule-dis": ChecklistItemStatus.confirmed,
            "rule-nur": ChecklistItemStatus.confirmed,
            "rule-pha": ChecklistItemStatus.blocked,
            "rule-bil": ChecklistItemStatus.blocked,
            "rule-crd": ChecklistItemStatus.needs_confirmation,
        })
        attach_checklist(cases[5], {r.id: ChecklistItemStatus.confirmed for r in rules})

        tasks = [
            TaskItem(id="task-01", hospital_id=HOSPITAL_ID, case_id="case-26018", case_code="WR-26018", title="Confirm nursing clearance signature", department=DepartmentName.nursing, assigned_to="demo-nurse-01", assigned_to_name="Ravi Shah", priority=TaskPriority.high, status=TaskStatus.todo, due_at="2026-12-22T11:00:00Z", overdue=True, checklist_item_id="chk-case-26018-rule-nur", created_at="2026-12-22T08:00:00Z", updated_at="2026-12-22T08:00:00Z"),
            TaskItem(id="task-02", hospital_id=HOSPITAL_ID, case_id="case-26018", case_code="WR-26018", title="Verify billing settlement", department=DepartmentName.billing, assigned_to="demo-bill-01", assigned_to_name="Sneha Rao", priority=TaskPriority.urgent, status=TaskStatus.todo, due_at="2026-12-22T10:30:00Z", overdue=True, checklist_item_id="chk-case-26018-rule-bil", created_at="2026-12-22T08:05:00Z", updated_at="2026-12-22T08:05:00Z"),
            TaskItem(id="task-03", hospital_id=HOSPITAL_ID, case_id="case-26017", case_code="WR-26017", title="Review pharmacy return slip", department=DepartmentName.pharmacy, assigned_to="demo-pharm-01", assigned_to_name="Ananya Khan", priority=TaskPriority.normal, status=TaskStatus.in_progress, due_at="2026-12-22T15:00:00Z", overdue=False, checklist_item_id="chk-case-26017-rule-pha", created_at="2026-12-22T07:30:00Z", updated_at="2026-12-22T08:20:00Z"),
            TaskItem(id="task-04", hospital_id=HOSPITAL_ID, case_id="case-26017", case_code="WR-26017", title="Confirm billing ledger closure", department=DepartmentName.billing, assigned_to="demo-bill-01", assigned_to_name="Sneha Rao", priority=TaskPriority.normal, status=TaskStatus.todo, due_at="2026-12-22T16:00:00Z", overdue=False, checklist_item_id="chk-case-26017-rule-bil", created_at="2026-12-22T07:45:00Z", updated_at="2026-12-22T07:45:00Z"),
            TaskItem(id="task-05", hospital_id=HOSPITAL_ID, case_id="case-26015", case_code="WR-26015", title="Assign coordinator packet check", department=DepartmentName.coordination, assigned_to="demo-coord-01", assigned_to_name="Maya Patil", priority=TaskPriority.normal, status=TaskStatus.in_progress, due_at="2026-12-22T17:00:00Z", overdue=False, checklist_item_id="chk-case-26015-rule-crd", created_at="2026-12-22T06:00:00Z", updated_at="2026-12-22T07:00:00Z"),
            TaskItem(id="task-06", hospital_id=HOSPITAL_ID, case_id="case-26016", case_code="WR-26016", title="Admission document checked", department=DepartmentName.nursing, assigned_to="demo-nurse-01", assigned_to_name="Ravi Shah", priority=TaskPriority.normal, status=TaskStatus.done, due_at="2026-12-22T09:00:00Z", overdue=False, completion_note="Verified admission slip", completed_by="Ravi Shah", completed_at="2026-12-22T08:10:00Z", created_at="2026-12-21T16:00:00Z", updated_at="2026-12-22T08:10:00Z"),
            TaskItem(id="task-07", hospital_id=HOSPITAL_ID, case_id="case-26014", case_code="WR-26014", title="Pharmacy attestation follow-up", department=DepartmentName.pharmacy, assigned_to="demo-pharm-01", assigned_to_name="Ananya Khan", priority=TaskPriority.high, status=TaskStatus.todo, due_at="2026-12-22T10:00:00Z", overdue=True, checklist_item_id="chk-case-26014-rule-pha", created_at="2026-12-21T14:00:00Z", updated_at="2026-12-22T07:00:00Z"),
            TaskItem(id="task-08", hospital_id=HOSPITAL_ID, case_id="case-26014", case_code="WR-26014", title="Resolve insurance co-pay receipt", department=DepartmentName.billing, assigned_to="demo-bill-01", assigned_to_name="Sneha Rao", priority=TaskPriority.high, status=TaskStatus.in_progress, due_at="2026-12-22T14:00:00Z", overdue=False, checklist_item_id="chk-case-26014-rule-bil", created_at="2026-12-21T15:00:00Z", updated_at="2026-12-22T08:00:00Z"),
            TaskItem(id="task-09", hospital_id=HOSPITAL_ID, case_id="case-26016", case_code="WR-26016", title="Pharmacy clearance completed", department=DepartmentName.pharmacy, assigned_to="demo-pharm-01", assigned_to_name="Ananya Khan", priority=TaskPriority.normal, status=TaskStatus.done, due_at="2026-12-22T08:00:00Z", overdue=False, completion_note="Reconciled", completed_by="Ananya Khan", completed_at="2026-12-22T07:50:00Z", created_at="2026-12-21T17:00:00Z", updated_at="2026-12-22T07:50:00Z"),
            TaskItem(id="task-10", hospital_id=HOSPITAL_ID, case_id="case-26006", case_code="WR-26006", title="Re-verify coordinator packet notes", department=DepartmentName.coordination, assigned_to="demo-coord-01", assigned_to_name="Maya Patil", priority=TaskPriority.normal, status=TaskStatus.done, due_at="2026-12-22T08:30:00Z", overdue=False, completion_note="Packet updated", completed_by="Maya Patil", completed_at="2026-12-22T07:40:00Z", created_at="2026-12-21T18:00:00Z", updated_at="2026-12-22T07:40:00Z"),
            TaskItem(id="task-11", hospital_id=HOSPITAL_ID, case_id="case-26015", case_code="WR-26015", title="Collect ward nursing handoff sheet", department=DepartmentName.nursing, assigned_to="demo-nurse-01", assigned_to_name="Ravi Shah", priority=TaskPriority.normal, status=TaskStatus.todo, due_at="2026-12-22T18:00:00Z", overdue=False, checklist_item_id="chk-case-26015-rule-nur", created_at="2026-12-22T06:30:00Z", updated_at="2026-12-22T06:30:00Z"),
            TaskItem(id="task-12", hospital_id=HOSPITAL_ID, case_id="case-26018", case_code="WR-26018", title="Admission record verified", department=DepartmentName.coordination, assigned_to="demo-coord-01", assigned_to_name="Maya Patil", priority=TaskPriority.low, status=TaskStatus.done, due_at="2026-12-22T08:00:00Z", overdue=False, completion_note="Verified synthetic intake", completed_by="Maya Patil", completed_at="2026-12-22T07:55:00Z", created_at="2026-12-22T07:35:00Z", updated_at="2026-12-22T07:55:00Z"),
        ]

        review_events = [
            ReviewEvent(
                id="rev-01",
                hospital_id=HOSPITAL_ID,
                case_id="case-26006",
                action="returned",
                reason="Coordinator packet note clarified; re-submitted for clinician review.",
                actor_id="demo-clin-01",
                actor_name="Dr. Vikram Nair",
                actor_role=Role.clinician,
                created_at="2026-12-22T07:15:00Z",
            )
        ]

        audit_events = [
            AuditEvent(id="aud-01", hospital_id=HOSPITAL_ID, case_id="case-26018", case_code="WR-26018", actor_id="demo-coord-01", actor_name="Maya Patil", actor_role="ward_coordinator", event_type="document_uploaded", summary="Uploaded nursing_clearance_demo.pdf", is_mock=False, created_at="2026-12-22T09:02:00Z"),
            AuditEvent(id="aud-02", hospital_id=HOSPITAL_ID, case_id="case-26018", case_code="WR-26018", actor_id="system-ai", actor_name="WardRelay AI", actor_role="ai_extractor", event_type="extraction_completed", summary="Extraction completed (Sample AI output / Demo mode)", is_mock=True, created_at="2026-12-22T09:00:00Z"),
            AuditEvent(id="aud-03", hospital_id=HOSPITAL_ID, case_id="case-26018", case_code="WR-26018", actor_id="demo-nurse-01", actor_name="Ravi Shah", actor_role="nurse", event_type="checklist_confirmed", summary="Confirmed admission record", is_mock=False, created_at="2026-12-22T08:45:00Z"),
            AuditEvent(id="aud-04", hospital_id=HOSPITAL_ID, case_id="case-26018", case_code="WR-26018", actor_id="demo-admin-01", actor_name="Alex Morgan", actor_role="administrator", event_type="task_assigned", summary="Assigned Verify billing settlement to Billing", is_mock=False, created_at="2026-12-22T08:20:00Z"),
            AuditEvent(id="aud-05", hospital_id=HOSPITAL_ID, case_id="case-26018", case_code="WR-26018", actor_id="demo-coord-01", actor_name="Maya Patil", actor_role="ward_coordinator", event_type="case_created", summary="Created synthetic discharge case WR-26018", is_mock=False, created_at="2026-12-22T07:30:00Z"),
            AuditEvent(id="aud-06", hospital_id=HOSPITAL_ID, case_id="case-26016", case_code="WR-26016", actor_id="demo-nurse-01", actor_name="Ravi Shah", actor_role="nurse", event_type="task_updated", summary="Marked Admission document checked as Done", is_mock=False, created_at="2026-12-22T08:10:00Z"),
        ]

        return DemoDatabase(
            members=members,
            rules=rules,
            cases=cases,
            documents=documents,
            extractions=extractions,
            checklist_items=checklist_items,
            tasks=tasks,
            review_events=review_events,
            audit_events=audit_events,
        )

    def add_audit(
        self,
        actor_id: str,
        actor_name: str,
        actor_role: str,
        event_type: str,
        summary: str,
        case_id: Optional[str] = None,
        case_code: Optional[str] = None,
        is_mock: bool = False,
    ) -> AuditEvent:
        evt = AuditEvent(
            id=f"aud-{uuid.uuid4().hex[:8]}",
            hospital_id=HOSPITAL_ID,
            case_id=case_id,
            case_code=case_code,
            actor_id=actor_id,
            actor_name=actor_name,
            actor_role=actor_role,
            event_type=event_type,
            summary=summary,
            is_mock=is_mock,
            created_at=utc_now_iso(),
        )
        self.db.audit_events.insert(0, evt)
        return evt


_store_instance: Optional[WardRelayStore] = None


def get_store() -> WardRelayStore:
    global _store_instance
    if _store_instance is None:
        _store_instance = WardRelayStore()
    return _store_instance
