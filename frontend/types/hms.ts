export interface HmsPatient {
  id: string;
  hospital_id: string;
  synthetic_display_name: string;
  synthetic_patient_code: string;
  uhid?: string | null;
  date_of_birth?: string | null;
  gender?: string | null;
  phone?: string | null;
  email?: string | null;
  masked_email?: string | null;
  blood_group?: string | null;
  emergency_contact?: string | null;
  linked_user_id?: string | null;
  link_verified_at?: string | null;
  activation_email_status?: "SENT" | "FAILED" | "NOT_CONFIGURED" | "REAUTH_REQUIRED" | "PENDING" | "NONE";
  activation_sent_at?: string | null;
  activation_error?: string | null;
  created_at?: string;
}

export interface HmsWard {
  id: string;
  name: string;
  code: string;
  ward_type: string;
  floor: string;
  daily_rate_inr: number;
  active: boolean;
}

export interface HmsBed {
  id: string;
  ward_id: string;
  bed_number: string;
  normalized_bed_number?: string;
  status: "AVAILABLE" | "OCCUPIED" | "PENDING_CLEANING" | "MAINTENANCE";
  current_patient_id?: string | null;
  current_admission_id?: string | null;
}

export interface HmsDepartmentStaff {
  user_id: string;
  display_name: string;
  email: string;
  role: string;
  department: string;
}

export interface HmsDepartment {
  id: string;
  name: string;
  staff_count: number;
  staff: HmsDepartmentStaff[];
  created_at?: string;
}

export type HmsDepartmentOrderStatus =
  | "SENT"
  | "DELIVERED_TO_INBOX"
  | "READ"
  | "ACKNOWLEDGED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "CANCELLED";

export interface HmsDepartmentOrder {
  id: string;
  hospital_id: string;
  sender_user_id: string;
  sender_name: string;
  sender_role: string;
  recipient_user_id: string;
  recipient_name: string;
  recipient_role: string;
  recipient_department: string;
  related_patient_id?: string | null;
  related_patient_name?: string | null;
  related_patient_uhid?: string | null;
  related_admission_id?: string | null;
  subject: string;
  message_body: string;
  priority: "low" | "normal" | "high" | "urgent";
  status: HmsDepartmentOrderStatus;
  due_at?: string | null;
  read_at?: string | null;
  acknowledged_at?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface HmsDoctor {
  id: string;
  user_id?: string | null;
  full_name: string;
  department: string;
  specialty: string;
  consultation_fee_inr: number;
  active: boolean;
}

export interface HmsAppointment {
  id: string;
  appointment_ref: string;
  patient_id: string;
  doctor_id: string;
  department: string;
  scheduled_at: string;
  slot_key: string;
  reason: string;
  status: "SCHEDULED" | "CHECKED_IN" | "IN_CONSULTATION" | "COMPLETED" | "CANCELLED";
  created_at: string;
}

export interface HmsAdmission {
  id: string;
  admission_code: string;
  patient_id: string;
  ward_id: string;
  bed_id: string;
  attending_clinician_id?: string | null;
  assigned_nurse_id?: string | null;
  coordinator_id?: string | null;
  status: "ADMITTED" | "DISCHARGE_INITIATED" | "DEPARTED" | "DISCHARGED";
  admitted_at: string;
  discharge_approved_at?: string | null;
  departed_at?: string | null;
  discharge_pass_released_at?: string | null;
  notes?: string;
}

export interface HmsVital {
  id: string;
  patient_id: string;
  admission_id?: string | null;
  bp_systolic?: number | null;
  bp_diastolic?: number | null;
  temperature_c?: number | null;
  spo2?: number | null;
  pulse_bpm?: number | null;
  respiratory_rate?: number | null;
  height_cm?: number | null;
  weight_kg?: number | null;
  threshold_breached: boolean;
  alert_summary?: string | null;
  observed_at: string;
  entered_by_name: string;
}

export interface HmsCarePlan {
  id: string;
  patient_id: string;
  admission_id?: string | null;
  title: string;
  goals: string;
  interventions: string;
  status: string;
  created_by_name: string;
  created_at: string;
}

export interface HmsNursingNote {
  id: string;
  patient_id: string;
  admission_id?: string | null;
  note: string;
  shift: string;
  created_by_name: string;
  created_at: string;
}

export interface HmsEncounter {
  id: string;
  patient_id: string;
  admission_id?: string | null;
  appointment_id?: string | null;
  clinician_name: string;
  chief_complaint: string;
  clinical_notes: string;
  diagnosis_code?: string | null;
  diagnosis_label?: string | null;
  signed_at?: string | null;
  created_at: string;
}

export interface HmsOrder {
  id: string;
  patient_id: string;
  order_type: "lab" | "radiology";
  test_name: string;
  priority: "normal" | "urgent" | "stat";
  status: "ORDERED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  result_summary?: string | null;
  report_url?: string | null;
  ordered_by_name: string;
  created_at: string;
}

export interface HmsPrescriptionItem {
  id: string;
  prescription_id: string;
  medicine_id?: string | null;
  medicine_name: string;
  dose: string;
  route: string;
  frequency: string;
  duration: string;
  quantity_requested: number;
  instructions: string;
}

export interface HmsPrescription {
  id: string;
  prescription_code: string;
  patient_id: string;
  admission_id?: string | null;
  clinician_name: string;
  status: "PENDING" | "DISPENSED" | "CLARIFICATION_NEEDED" | "CANCELLED";
  notes: string;
  created_at: string;
  items?: HmsPrescriptionItem[];
}

export interface HmsMAR {
  id: string;
  patient_id: string;
  prescription_id: string;
  medicine_name: string;
  dose: string;
  route: string;
  scheduled_at: string;
  pharmacy_status: "PENDING_DISPENSE" | "READY_FOR_ADMINISTRATION";
  admin_status: "SCHEDULED" | "ADMINISTERED" | "NOT_ADMINISTERED" | "DELAYED" | "REFUSED";
  administered_by_name?: string | null;
  administered_at?: string | null;
  notes: string;
}

export interface HmsMedicine {
  id: string;
  sku: string;
  name: string;
  generic_name: string;
  unit: string;
  unit_price_inr: number;
  reorder_threshold: number;
  total_stock?: number;
}

export interface HmsBatch {
  id: string;
  medicine_id: string;
  batch_number: string;
  quantity_available: number;
  expiry_date: string;
  unit_cost_inr: number;
}

export interface HmsMovement {
  id: string;
  medicine_id: string;
  batch_id: string;
  movement_type: "RESTOCK" | "DISPENSE" | "RETURN" | "ADJUSTMENT";
  quantity_delta: number;
  reference_id?: string | null;
  performed_by_name: string;
  created_at: string;
}

export interface HmsInvoice {
  id: string;
  invoice_number: string;
  patient_id: string;
  admission_id?: string | null;
  status: "RUNNING" | "PENDING_FINAL" | "PAID" | "VOID";
  subtotal_inr: number;
  tax_inr: number;
  total_inr: number;
  paid_inr: number;
  insurance_provider?: string | null;
  insurance_claim_status?: string;
  receipt_number?: string | null;
  paid_at?: string | null;
  created_at: string;
}

export interface HmsInvoiceItem {
  id: string;
  invoice_id: string;
  category: string;
  description: string;
  quantity: number;
  unit_price_inr: number;
  amount_inr: number;
  created_at: string;
}

export interface HmsPayment {
  id: string;
  invoice_id: string;
  amount_inr: number;
  payment_method: string;
  payment_reference: string;
  recorded_by_name: string;
  created_at: string;
}

export interface HmsDischargeSummary {
  id: string;
  admission_id: string;
  patient_id: string;
  clinician_name: string;
  summary_text: string;
  follow_up_instructions: string;
  approved_at?: string | null;
  released_to_patient: boolean;
}

export interface HmsAlert {
  id: string;
  target_roles: string[];
  patient_id?: string | null;
  severity: "info" | "warning" | "critical";
  alert_type: string;
  title: string;
  message: string;
  acknowledged_at?: string | null;
  created_at: string;
}
