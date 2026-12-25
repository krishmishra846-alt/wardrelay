export type Role =
  | "administrator"
  | "ward_coordinator"
  | "nurse"
  | "pharmacy"
  | "billing"
  | "clinician"
  | "patient";

export type DepartmentName =
  | "Documents"
  | "Nursing"
  | "Pharmacy"
  | "Billing"
  | "Coordination"
  | "Clinician"
  | "Patient";

export type CaseStatus =
  | "pending"
  | "in_progress"
  | "blocked"
  | "ready_for_human_review"
  | "review_acknowledged";

export type TaskStatus = "todo" | "in_progress" | "done";
export type TaskPriority = "low" | "normal" | "high" | "urgent";
export type ChecklistItemStatus = "not_found" | "needs_confirmation" | "confirmed" | "blocked";
export type DocumentProcessingStatus =
  | "not_extracted"
  | "needs_review"
  | "reviewed"
  | "manual_review_required"
  | "extraction_failed";

export interface UserContext {
  user_id: string;
  name: string;
  email: string;
  role: Role;
  department: DepartmentName;
  hospital_id: string;
  hospital_name: string;
  designation?: string;
  can_invite_operational_staff?: boolean;
  assigned_ward_id?: string | null;
  linked_patient_id?: string | null;
  must_change_password?: boolean;
}

export interface DischargeCase {
  id: string;
  hospital_id: string;
  case_code: string;
  patient_display_name: string;
  patient_code: string;
  ward: string;
  bed: string;
  admission_reference: string;
  assigned_coordinator: string;
  status: CaseStatus;
  owner_department: DepartmentName;
  created_at: string;
  updated_at: string;
}

export interface ExtractedField {
  key: string;
  label: string;
  value: string | null;
  confidence: number;
  confidence_source?: string;
  extraction_status?: string;
  page: number;
  snippet: string | null;
  confirmed: boolean;
  flagged: boolean;
  corrected_by?: string | null;
}

export interface DocumentWarning {
  code: string;
  severity: "info" | "warning" | "critical";
  title: string;
  detail: string;
}

export interface DocumentExtraction {
  id: string;
  document_id: string;
  case_id: string;
  hospital_id: string;
  document_type: string;
  case_reference: string | null;
  document_date: string | null;
  facility_name: string | null;
  signature_marker: "present" | "absent" | "unclear";
  fields: ExtractedField[];
  is_mock: boolean;
  model_used: string;
  human_reviewed: boolean;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CaseDocument {
  id: string;
  hospital_id: string;
  case_id: string;
  case_code?: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  file_hash: string;
  uploaded_by: string;
  uploaded_by_role: Role;
  processing_status: DocumentProcessingStatus;
  detected_type: string | null;
  is_duplicate: boolean;
  duplicate_of_filename: string | null;
  page_count: number;
  extracted_pages: { page: number; text: string; char_count: number }[];
  extraction_id: string | null;
  extraction_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface CaseChecklistItem {
  id: string;
  hospital_id: string;
  case_id: string;
  rule_id: string;
  title: string;
  description: string;
  requirement_type: string;
  document_type: string | null;
  owner_department: DepartmentName;
  required: boolean;
  status: ChecklistItemStatus;
  evidence_document_id: string | null;
  evidence_label: string | null;
  evidence_page: number | null;
  evidence_snippet: string | null;
  confirmed_by: string | null;
  confirmed_at: string | null;
  blocker_reason: string | null;
}

export interface TaskItem {
  id: string;
  hospital_id: string;
  case_id: string;
  case_code: string;
  title: string;
  description?: string | null;
  department: DepartmentName;
  assigned_to: string | null;
  assigned_to_name: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  due_at: string | null;
  overdue: boolean;
  checklist_item_id: string | null;
  completion_note: string | null;
  completed_by: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuditEvent {
  id: string;
  hospital_id: string;
  case_id: string | null;
  case_code: string | null;
  actor_id: string;
  actor_name: string;
  actor_role: string;
  event_type: string;
  summary: string;
  is_mock: boolean;
  created_at: string;
}

export interface ChecklistRule {
  id: string;
  hospital_id: string;
  title: string;
  description: string;
  requirement_type: string;
  document_type: string | null;
  owner_department: DepartmentName;
  required: boolean;
  human_confirmation_required: boolean;
  active: boolean;
  sort_order: number;
}

export interface TeamMember {
  id: string;
  hospital_id: string;
  user_id: string;
  name: string;
  email: string;
  role: Role;
  department: DepartmentName;
  designation?: string;
  status: "active" | "disabled";
  can_invite_operational_staff?: boolean;
  assigned_ward_id?: string | null;
  created_at?: string;
}

export interface HospitalProfile {
  id: string;
  name: string;
  slug: string;
  organization_type: string;
  location: string;
  contact_email: string;
  timezone: string;
}

export interface InvitationItem {
  id: string;
  hospital_id: string;
  email: string;
  role: Role;
  department: DepartmentName;
  invited_by_name: string;
  token: string;
  status: "pending" | "accepted" | "revoked" | "expired";
  created_at: string;
  expires_at?: string | null;
  accepted_at?: string | null;
  revoked_at?: string | null;
  assigned_ward_id?: string | null;
  full_name?: string;
  employee_code?: string | null;
  invitation_notes?: string | null;
  existing_account?: boolean;
  delivery_status?:
    | "prepared"
    | "ready_for_manual_send"
    | "manually_marked_sent"
    | "sent_via_gmail"
    | "send_failed"
    | "accepted"
    | "expired"
    | "revoked";
  manually_sent_at?: string | null;
  portal_url?: string | null;
  activation_url?: string | null;
  email_subject?: string | null;
  email_body?: string | null;
  email_html_body?: string | null;
  email_generated_by?: string | null;
  email_ai_error?: string | null;
  email_ai_error_code?: string | null;
  email_ai_request_id?: string | null;
  last_gmail_message_id?: string | null;
  last_send_status?: "PENDING" | "SENT" | "FAILED" | "NOT_CONFIGURED" | "REAUTH_REQUIRED" | null;
  last_send_error?: string | null;
  sent_at?: string | null;
  sender_email?: string | null;
  send_attempt_count?: number;
  temporary_password?: string | null;
}

export interface GmailStatus {
  provider: "gmail";
  connected: boolean;
  status: "connected" | "disconnected" | "reauth_required" | "error";
  sender_email: string | null;
  auto_send_invitations: boolean;
  granted_scopes: string;
  connected_at: string | null;
  last_used_at: string | null;
  last_error_code: string | null;
  oauth_configured: boolean;
  redirect_uri: string;
}

export interface EmailActivityItem {
  id: string;
  invitation_id: string | null;
  kind: "staff_invitation" | "test_email";
  recipient_email: string;
  recipient_role: string | null;
  recipient_department: string | null;
  created_by_name: string | null;
  sender_email: string | null;
  subject: string;
  status: "PENDING" | "SENT" | "FAILED" | "NOT_CONFIGURED" | "REAUTH_REQUIRED";
  attempt_count: number;
  gmail_message_id: string | null;
  last_error_code: string | null;
  last_error_message: string | null;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}
