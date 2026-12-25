from typing import List, Optional
from pydantic import BaseModel, Field


class CreatePatientRequest(BaseModel):
    display_name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=200)
    uhid: Optional[str] = Field(default=None, max_length=40)
    date_of_birth: Optional[str] = None
    gender: Optional[str] = None
    phone: Optional[str] = None
    blood_group: Optional[str] = None
    emergency_contact: Optional[str] = None


class LinkPatientRequest(BaseModel):
    uhid: str = Field(min_length=3, max_length=40)
    verification_code: str = Field(min_length=6, max_length=32)


class CreateWardRequest(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    code: str = Field(min_length=2, max_length=20)
    ward_type: str = Field(default="General", max_length=40)
    floor: str = Field(default="1", max_length=20)
    daily_rate_inr: float = Field(ge=0, default=2500.0)


class CreateBedRequest(BaseModel):
    ward_id: str
    bed_number: str = Field(min_length=1, max_length=32)


class UpdateBedRequest(BaseModel):
    bed_number: Optional[str] = Field(default=None, min_length=1, max_length=32)
    ward_id: Optional[str] = None
    status: Optional[str] = Field(
        default=None,
        pattern="^(AVAILABLE|OCCUPIED|PENDING_CLEANING|MAINTENANCE)$",
    )


class CreateDepartmentRequest(BaseModel):
    name: str = Field(min_length=2, max_length=80)


class CreateDepartmentOrderRequest(BaseModel):
    recipient_department: str = Field(min_length=2, max_length=80)
    recipient_user_id: str = Field(min_length=1, max_length=120)
    subject: str = Field(min_length=2, max_length=160)
    message_body: str = Field(min_length=2, max_length=4000)
    priority: str = Field(default="normal", pattern="^(low|normal|high|urgent)$")
    related_patient_id: Optional[str] = None
    related_admission_id: Optional[str] = None
    due_at: Optional[str] = None


class UpdateDepartmentOrderStatusRequest(BaseModel):
    status: str = Field(pattern="^(READ|ACKNOWLEDGED|IN_PROGRESS|COMPLETED|CANCELLED)$")


class CreateDoctorRequest(BaseModel):
    user_id: Optional[str] = None
    full_name: str = Field(min_length=2, max_length=120)
    department: str = Field(default="Clinician", max_length=60)
    specialty: str = Field(default="General Medicine", max_length=80)
    consultation_fee_inr: float = Field(ge=0, default=500.0)


class BookAppointmentRequest(BaseModel):
    patient_id: Optional[str] = None
    doctor_id: str
    department: str = Field(min_length=2, max_length=60)
    scheduled_at: str
    reason: str = Field(default="", max_length=300)


class UpdateAppointmentRequest(BaseModel):
    status: str = Field(pattern="^(SCHEDULED|CHECKED_IN|IN_CONSULTATION|COMPLETED|CANCELLED)$")


class CreateAdmissionRequest(BaseModel):
    patient_id: str
    ward_id: str
    bed_id: str
    attending_clinician_id: Optional[str] = None
    assigned_nurse_id: Optional[str] = None
    notes: str = Field(default="", max_length=500)


class AssignAdmissionRequest(BaseModel):
    assigned_nurse_id: Optional[str] = None
    attending_clinician_id: Optional[str] = None


class RecordVitalsRequest(BaseModel):
    patient_id: str
    admission_id: Optional[str] = None
    bp_systolic: Optional[int] = Field(default=None, ge=40, le=300)
    bp_diastolic: Optional[int] = Field(default=None, ge=20, le=200)
    temperature_c: Optional[float] = Field(default=None, ge=30.0, le=45.0)
    spo2: Optional[float] = Field(default=None, ge=40.0, le=100.0)
    pulse_bpm: Optional[int] = Field(default=None, ge=20, le=260)
    respiratory_rate: Optional[int] = Field(default=None, ge=4, le=80)
    height_cm: Optional[float] = Field(default=None, ge=30.0, le=260.0)
    weight_kg: Optional[float] = Field(default=None, ge=0.5, le=400.0)
    observed_at: Optional[str] = None


class CreateCarePlanRequest(BaseModel):
    patient_id: str
    admission_id: Optional[str] = None
    title: str = Field(min_length=2, max_length=160)
    goals: str = Field(default="", max_length=1000)
    interventions: str = Field(default="", max_length=1000)


class CreateNursingNoteRequest(BaseModel):
    patient_id: str
    admission_id: Optional[str] = None
    note: str = Field(min_length=3, max_length=2000)
    shift: str = Field(default="Day", pattern="^(Day|Evening|Night)$")


class CreateEncounterRequest(BaseModel):
    patient_id: str
    admission_id: Optional[str] = None
    appointment_id: Optional[str] = None
    chief_complaint: str = Field(min_length=2, max_length=500)
    clinical_notes: str = Field(default="", max_length=4000)
    diagnosis_code: Optional[str] = None
    diagnosis_label: Optional[str] = None
    sign: bool = False


class CreateOrderRequest(BaseModel):
    patient_id: str
    admission_id: Optional[str] = None
    encounter_id: Optional[str] = None
    order_type: str = Field(pattern="^(lab|radiology)$")
    test_name: str = Field(min_length=2, max_length=160)
    priority: str = Field(default="normal", pattern="^(normal|urgent|stat)$")


class UpdateOrderRequest(BaseModel):
    status: str = Field(pattern="^(ORDERED|IN_PROGRESS|COMPLETED|CANCELLED)$")
    result_summary: Optional[str] = None
    report_url: Optional[str] = None


class PrescriptionItemInput(BaseModel):
    medicine_id: Optional[str] = None
    medicine_name: str = Field(min_length=2, max_length=160)
    dose: str = Field(min_length=1, max_length=80)
    route: str = Field(default="Oral", max_length=40)
    frequency: str = Field(default="Once daily", max_length=80)
    duration: str = Field(default="5 days", max_length=80)
    quantity_requested: int = Field(ge=1, default=1)
    instructions: str = Field(default="", max_length=300)


class CreatePrescriptionRequest(BaseModel):
    patient_id: str
    admission_id: Optional[str] = None
    encounter_id: Optional[str] = None
    notes: str = Field(default="", max_length=500)
    idempotency_key: Optional[str] = Field(default=None, max_length=120)
    items: List[PrescriptionItemInput] = Field(min_length=1)


class CreateMedicineRequest(BaseModel):
    sku: str = Field(min_length=2, max_length=40)
    name: str = Field(min_length=2, max_length=160)
    generic_name: str = Field(default="", max_length=160)
    unit: str = Field(default="tablet", max_length=40)
    unit_price_inr: float = Field(ge=0)
    reorder_threshold: int = Field(ge=0, default=20)


class CreateBatchRequest(BaseModel):
    medicine_id: str
    batch_number: str = Field(min_length=2, max_length=60)
    quantity_available: int = Field(ge=1)
    expiry_date: str
    unit_cost_inr: float = Field(ge=0, default=0.0)


class DispenseRequest(BaseModel):
    batch_id: str
    quantity: int = Field(ge=1)
    idempotency_key: str = Field(min_length=4, max_length=120)


class ClarifyPrescriptionRequest(BaseModel):
    note: str = Field(min_length=3, max_length=500)


class MedicineReturnRequest(BaseModel):
    medicine_id: str
    batch_id: str
    quantity: int = Field(ge=1)
    reason: str = Field(min_length=3, max_length=300)
    idempotency_key: str = Field(min_length=4, max_length=120)


class UpdateMARRequest(BaseModel):
    admin_status: str = Field(pattern="^(SCHEDULED|ADMINISTERED|NOT_ADMINISTERED|DELAYED|REFUSED)$")
    notes: str = Field(default="", max_length=500)


class DischargeApprovalRequest(BaseModel):
    summary_text: str = Field(min_length=5, max_length=4000)
    follow_up_instructions: str = Field(default="", max_length=2000)


class AddInvoiceChargeRequest(BaseModel):
    category: str = Field(pattern="^(ROOM|BED|PHARMACY|DIAGNOSTIC|CONSULTATION|OTHER)$")
    description: str = Field(min_length=2, max_length=200)
    quantity: int = Field(ge=1, default=1)
    unit_price_inr: float = Field(ge=0)
    idempotency_key: str = Field(min_length=4, max_length=120)


class UpdateInsuranceRequest(BaseModel):
    insurance_provider: str = Field(min_length=2, max_length=120)
    insurance_claim_status: str = Field(pattern="^(none|submitted|in_review|approved|rejected)$")


class SettleInvoiceRequest(BaseModel):
    amount_inr: float = Field(gt=0)
    payment_method: str = Field(pattern="^(cash|card|upi|bank_transfer|insurance|online_gateway)$")
    payment_reference: str = Field(min_length=2, max_length=120)
    idempotency_key: str = Field(min_length=4, max_length=120)
