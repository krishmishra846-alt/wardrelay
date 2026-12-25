from enum import Enum
from typing import List, Optional
from pydantic import BaseModel, Field


class Role(str, Enum):
    administrator = "administrator"
    ward_coordinator = "ward_coordinator"
    nurse = "nurse"
    pharmacy = "pharmacy"
    billing = "billing"
    clinician = "clinician"
    patient = "patient"


class DepartmentName(str, Enum):
    documents = "Documents"
    nursing = "Nursing"
    pharmacy = "Pharmacy"
    billing = "Billing"
    coordination = "Coordination"
    clinician = "Clinician"
    patient = "Patient"


class CaseStatus(str, Enum):
    pending = "pending"
    in_progress = "in_progress"
    blocked = "blocked"
    ready_for_human_review = "ready_for_human_review"
    review_acknowledged = "review_acknowledged"


class TaskStatus(str, Enum):
    todo = "todo"
    in_progress = "in_progress"
    done = "done"


class TaskPriority(str, Enum):
    low = "low"
    normal = "normal"
    high = "high"
    urgent = "urgent"


class ChecklistItemStatus(str, Enum):
    not_found = "not_found"
    needs_confirmation = "needs_confirmation"
    confirmed = "confirmed"
    blocked = "blocked"


class DocumentType(str, Enum):
    admission_record = "admission_record"
    discharge_summary = "discharge_summary"
    nursing_clearance = "nursing_clearance"
    pharmacy_clearance = "pharmacy_clearance"
    billing_clearance = "billing_clearance"
    investigation_report = "investigation_report"
    other = "other"


class SignatureMarker(str, Enum):
    present = "present"
    absent = "absent"
    unclear = "unclear"


class DocumentProcessingStatus(str, Enum):
    not_extracted = "not_extracted"
    needs_review = "needs_review"
    reviewed = "reviewed"
    manual_review_required = "manual_review_required"
    extraction_failed = "extraction_failed"


class ExtractedField(BaseModel):
    key: str
    label: str
    value: Optional[str] = None
    confidence: float = Field(ge=0.0, le=1.0)
    confidence_source: str = "heuristic"
    extraction_status: str = "extracted"
    page: int = Field(ge=1, default=1)
    snippet: Optional[str] = None
    confirmed: bool = False
    flagged: bool = False
    corrected_by: Optional[str] = None


class AIExtractionPayload(BaseModel):
    document_type: DocumentType
    case_reference: Optional[str] = None
    document_date: Optional[str] = None
    facility_name: Optional[str] = None
    signature_marker: SignatureMarker = SignatureMarker.unclear
    fields: List[ExtractedField] = Field(default_factory=list)


class DocumentExtraction(BaseModel):
    id: str
    document_id: str
    case_id: str
    hospital_id: str
    document_type: DocumentType
    case_reference: Optional[str] = None
    document_date: Optional[str] = None
    facility_name: Optional[str] = None
    signature_marker: SignatureMarker = SignatureMarker.unclear
    fields: List[ExtractedField] = Field(default_factory=list)
    is_mock: bool = False
    model_used: str
    human_reviewed: bool = False
    reviewed_by: Optional[str] = None
    reviewed_at: Optional[str] = None
    created_at: str
    updated_at: str


class CaseDocument(BaseModel):
    id: str
    hospital_id: str
    case_id: str
    filename: str
    content_type: str
    size_bytes: int
    file_hash: str
    storage_key: str
    uploaded_by: str
    uploaded_by_role: Role
    processing_status: DocumentProcessingStatus = DocumentProcessingStatus.not_extracted
    detected_type: Optional[DocumentType] = None
    is_duplicate: bool = False
    duplicate_of_filename: Optional[str] = None
    page_count: int = 1
    extracted_pages: List[dict] = Field(default_factory=list)
    extraction_id: Optional[str] = None
    extraction_error: Optional[str] = None
    created_at: str
    updated_at: str


class ChecklistRule(BaseModel):
    id: str
    hospital_id: str
    title: str
    description: str
    requirement_type: str = "document_present"
    document_type: Optional[DocumentType] = None
    owner_department: DepartmentName
    required: bool = True
    human_confirmation_required: bool = True
    active: bool = True
    sort_order: int = 1


class CaseChecklistItem(BaseModel):
    id: str
    hospital_id: str
    case_id: str
    rule_id: str
    title: str
    description: str = ""
    requirement_type: str = "document_present"
    document_type: Optional[DocumentType] = None
    owner_department: DepartmentName
    required: bool = True
    status: ChecklistItemStatus = ChecklistItemStatus.not_found
    evidence_document_id: Optional[str] = None
    evidence_label: Optional[str] = None
    evidence_page: Optional[int] = None
    evidence_snippet: Optional[str] = None
    confirmed_by: Optional[str] = None
    confirmed_at: Optional[str] = None
    blocker_reason: Optional[str] = None


class TaskItem(BaseModel):
    id: str
    hospital_id: str
    case_id: str
    case_code: str = ""
    title: str
    description: Optional[str] = None
    department: DepartmentName
    assigned_to: Optional[str] = None
    assigned_to_name: Optional[str] = None
    priority: TaskPriority = TaskPriority.normal
    status: TaskStatus = TaskStatus.todo
    due_at: Optional[str] = None
    overdue: bool = False
    checklist_item_id: Optional[str] = None
    completion_note: Optional[str] = None
    completed_by: Optional[str] = None
    completed_at: Optional[str] = None
    created_at: str
    updated_at: str


class ReviewEvent(BaseModel):
    id: str
    hospital_id: str
    case_id: str
    action: str
    reason: Optional[str] = None
    actor_id: str
    actor_name: str = ""
    actor_role: Role
    created_at: str


class AuditEvent(BaseModel):
    id: str
    hospital_id: str
    case_id: Optional[str] = None
    case_code: Optional[str] = None
    actor_id: str
    actor_name: str
    actor_role: str
    event_type: str
    summary: str
    is_mock: bool = False
    created_at: str


class DischargeCase(BaseModel):
    id: str
    hospital_id: str
    case_code: str
    patient_display_name: str
    patient_code: str
    ward: str
    bed: str
    admission_reference: str
    assigned_coordinator: str
    status: CaseStatus = CaseStatus.pending
    owner_department: DepartmentName = DepartmentName.coordination
    created_at: str
    updated_at: str


class TeamMember(BaseModel):
    id: str
    hospital_id: str
    user_id: str
    name: str
    email: str
    role: Role
    department: DepartmentName
    designation: str = ""
    status: str = "active"
    can_invite_operational_staff: bool = False
    assigned_ward_id: Optional[str] = None
    created_at: Optional[str] = None


class HospitalProfile(BaseModel):
    id: str
    name: str
    slug: str
    organization_type: str = "General Hospital"
    location: str = ""
    contact_email: str = ""
    timezone: str = "Asia/Kolkata"


class InvitationItem(BaseModel):
    id: str
    hospital_id: str
    email: str
    role: Role
    department: DepartmentName
    invited_by_name: str
    token: str = ""
    status: str
    created_at: str
    expires_at: Optional[str] = None
    accepted_at: Optional[str] = None
    revoked_at: Optional[str] = None
    assigned_ward_id: Optional[str] = None
    full_name: str = ""
    employee_code: Optional[str] = None
    invitation_notes: Optional[str] = None
    existing_account: bool = False
    delivery_status: str = "ready_for_manual_send"
    manually_sent_at: Optional[str] = None
    portal_url: Optional[str] = None
    activation_url: Optional[str] = None
    email_subject: Optional[str] = None
    email_body: Optional[str] = None
    email_generated_by: Optional[str] = None
    email_ai_error: Optional[str] = None
    email_ai_error_code: Optional[str] = None
    email_ai_request_id: Optional[str] = None
    email_html_body: Optional[str] = None
    last_gmail_message_id: Optional[str] = None
    last_send_status: Optional[str] = None
    last_send_error: Optional[str] = None
    sent_at: Optional[str] = None
    sender_email: Optional[str] = None
    send_attempt_count: int = 0
    # Legacy ephemeral field kept optional for backward compatibility; no longer emitted in normal activation-link flow.
    temporary_password: Optional[str] = None


class AuthIdentity(BaseModel):
    user_id: str
    email: str
    name: str
    email_verified: bool
    onboarded: bool = False
    is_demo: bool = False
    demo_session_id: Optional[str] = None
    demo_expires_at: Optional[str] = None
    hospital_id: Optional[str] = None
    hospital_name: Optional[str] = None
    role: Optional[Role] = None
    department: Optional[DepartmentName] = None
    designation: str = ""
    can_invite_operational_staff: bool = False
    assigned_ward_id: Optional[str] = None
    linked_patient_id: Optional[str] = None
    must_change_password: bool = False
    membership_status: Optional[str] = None
    pending_invitation_status: Optional[str] = None
    is_bootstrap_setup_required: bool = False


class UserContext(BaseModel):
    user_id: str
    name: str
    email: str
    role: Role
    department: DepartmentName
    hospital_id: str
    hospital_name: str
    designation: str = ""
    can_invite_operational_staff: bool = False
    assigned_ward_id: Optional[str] = None
    linked_patient_id: Optional[str] = None
    must_change_password: bool = False
    membership_status: Optional[str] = None
    pending_invitation_status: Optional[str] = None
    is_bootstrap_setup_required: bool = False
    is_demo: bool = False
    demo_session_id: Optional[str] = None


class DemoRoleSwitchRequest(BaseModel):
    role: Role


class OnboardingRequest(BaseModel):
    hospital_name: str = Field(min_length=2, max_length=120)
    organization_type: str = Field(default="General Hospital", max_length=80)
    location: str = Field(default="", max_length=120)
    contact_email: str = Field(min_length=3, max_length=120)
    timezone: str = Field(default="Asia/Kolkata", max_length=60)
    admin_full_name: str = Field(min_length=2, max_length=100)
    designation: str = Field(default="Hospital Administrator", max_length=80)
    contact_phone: str = Field(default="", max_length=40)
    use_default_checklist: bool = True


class HospitalProfileUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    organization_type: Optional[str] = None
    location: Optional[str] = None
    contact_email: Optional[str] = None
    timezone: Optional[str] = None


class CreateInvitationRequest(BaseModel):
    full_name: str = Field(default="Staff Member", min_length=2, max_length=120)
    email: str = Field(min_length=3, max_length=160, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    role: Role
    department: DepartmentName
    assigned_ward_id: Optional[str] = None
    employee_code: Optional[str] = Field(default=None, max_length=60)
    invitation_notes: Optional[str] = Field(default=None, max_length=500)
    auto_send: bool = True
    idempotency_key: Optional[str] = Field(default=None, max_length=120)


class SendInvitationEmailRequest(BaseModel):
    idempotency_key: Optional[str] = Field(default=None, max_length=120)


class CompleteInvitationActivationRequest(BaseModel):
    new_password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(min_length=8, max_length=128)


class StaffRepairRequest(BaseModel):
    email: str = Field(min_length=3, max_length=160, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class StaffRecoveryRequest(BaseModel):
    email: str = Field(min_length=3, max_length=160, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class PrepareInvitationEmailRequest(BaseModel):
    invitation_notes: Optional[str] = Field(default=None, max_length=500)


class ChangeInitialPasswordRequest(BaseModel):
    new_password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(min_length=8, max_length=128)


class FactoryResetPreviewRequest(BaseModel):
    mode: str = Field(
        default="clear_demo_seed",
        pattern="^(clear_demo_seed|full_dev_workspace_reset|complete_database_wipe)$",
    )


class FactoryResetExecuteRequest(BaseModel):
    mode: str = Field(
        default="clear_demo_seed",
        pattern="^(clear_demo_seed|full_dev_workspace_reset|complete_database_wipe)$",
    )
    confirmation_phrase: str
    confirm_acknowledged: bool = False
    confirm_dev_project: bool = False
    confirm_records_deletion: bool = False
    confirm_backup_verified: bool = False
    confirm_remove_staff_and_config: bool = False
    preview_hash: Optional[str] = None
    preview_expires_at: Optional[str] = None
    include_test_auth_users: bool = False


class CreateCaseRequest(BaseModel):
    patient_display_name: str = Field(min_length=2, max_length=120)
    patient_code: str = Field(min_length=2, max_length=40)
    ward: str = Field(min_length=1, max_length=60)
    bed: str = Field(min_length=1, max_length=30)
    admission_reference: str = Field(min_length=2, max_length=60)
    assigned_coordinator: str = Field(min_length=2, max_length=80)


class ExtractionReviewRequest(BaseModel):
    document_type: Optional[DocumentType] = None
    case_reference: Optional[str] = None
    document_date: Optional[str] = None
    signature_marker: Optional[SignatureMarker] = None
    fields: List[ExtractedField]
    action: str = Field(pattern="^(confirm|flag)$")


class ConfirmChecklistItemRequest(BaseModel):
    status: ChecklistItemStatus = ChecklistItemStatus.confirmed
    note: Optional[str] = None


class CreateTaskRequest(BaseModel):
    case_id: str
    title: str = Field(min_length=3, max_length=160)
    description: Optional[str] = None
    department: DepartmentName
    assigned_to_name: Optional[str] = None
    priority: TaskPriority = TaskPriority.normal
    due_at: Optional[str] = None
    checklist_item_id: Optional[str] = None


class UpdateTaskRequest(BaseModel):
    status: Optional[TaskStatus] = None
    expected_status: Optional[TaskStatus] = None
    priority: Optional[TaskPriority] = None
    due_at: Optional[str] = None
    completion_note: Optional[str] = None


class AssignTaskRequest(BaseModel):
    assigned_to: Optional[str] = None
    assigned_to_name: str = Field(min_length=2, max_length=80)


class CreateReviewEventRequest(BaseModel):
    action: str = Field(pattern="^(acknowledged|returned)$")
    reason: Optional[str] = None


class UpdateChecklistRuleRequest(BaseModel):
    id: Optional[str] = None
    title: Optional[str] = None
    description: Optional[str] = None
    requirement_type: Optional[str] = None
    document_type: Optional[DocumentType] = None
    owner_department: Optional[DepartmentName] = None
    required: Optional[bool] = None
    human_confirmation_required: Optional[bool] = None
    active: Optional[bool] = None
    sort_order: Optional[int] = None


class UpdateMemberRoleRequest(BaseModel):
    role: Optional[Role] = None
    department: Optional[DepartmentName] = None
    status: Optional[str] = Field(default=None, pattern="^(active|disabled)$")
    can_invite_operational_staff: Optional[bool] = None
    assigned_ward_id: Optional[str] = None


class AIAssistRequest(BaseModel):
    case_id: Optional[str] = None
    prompt: str = Field(min_length=2, max_length=1000)


class PublicContactRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    organization: str = Field(min_length=2, max_length=160)
    email: str = Field(min_length=5, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    role_or_team: Optional[str] = Field(default=None, max_length=100)
    message: str = Field(min_length=10, max_length=2000)
    website_honeypot: Optional[str] = Field(default=None, max_length=120)

