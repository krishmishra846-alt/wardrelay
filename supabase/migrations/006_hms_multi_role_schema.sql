-- WardRelay AI: Multi-Role Hospital Management System (HMS) Additive Schema
-- Preserves all existing tables, data, RLS policies, and Judge Demo isolation.

-- 1. Extend existing identity & patient tables
ALTER TABLE memberships
    DROP CONSTRAINT IF EXISTS memberships_role_check;

ALTER TABLE memberships
    ADD CONSTRAINT memberships_role_check
    CHECK (role IN ('administrator', 'ward_coordinator', 'nurse', 'pharmacy', 'billing', 'clinician', 'patient'));

ALTER TABLE memberships
    ADD COLUMN IF NOT EXISTS can_invite_operational_staff BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS assigned_ward_id UUID;

ALTER TABLE invitations
    DROP CONSTRAINT IF EXISTS invitations_role_check;

ALTER TABLE invitations
    ADD CONSTRAINT invitations_role_check
    CHECK (role IN ('administrator', 'ward_coordinator', 'nurse', 'pharmacy', 'billing', 'clinician'));

ALTER TABLE invitations
    ADD COLUMN IF NOT EXISTS assigned_ward_id UUID;

ALTER TABLE patients
    ADD COLUMN IF NOT EXISTS uhid TEXT,
    ADD COLUMN IF NOT EXISTS date_of_birth DATE,
    ADD COLUMN IF NOT EXISTS gender TEXT,
    ADD COLUMN IF NOT EXISTS phone TEXT,
    ADD COLUMN IF NOT EXISTS email TEXT,
    ADD COLUMN IF NOT EXISTS blood_group TEXT,
    ADD COLUMN IF NOT EXISTS emergency_contact TEXT,
    ADD COLUMN IF NOT EXISTS linked_user_id UUID,
    ADD COLUMN IF NOT EXISTS link_verification_code TEXT,
    ADD COLUMN IF NOT EXISTS link_verified_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_patients_hospital_uhid
    ON patients(hospital_id, uhid)
    WHERE uhid IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_patients_linked_user
    ON patients(linked_user_id)
    WHERE linked_user_id IS NOT NULL;

-- 2. Wards & Beds
CREATE TABLE IF NOT EXISTS wards (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    code TEXT NOT NULL,
    ward_type TEXT NOT NULL DEFAULT 'General',
    floor TEXT NOT NULL DEFAULT '1',
    daily_rate_inr NUMERIC(10, 2) NOT NULL DEFAULT 2500.00,
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (hospital_id, code)
);

CREATE TABLE IF NOT EXISTS beds (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    ward_id UUID NOT NULL REFERENCES wards(id) ON DELETE CASCADE,
    bed_number TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'OCCUPIED', 'PENDING_CLEANING', 'MAINTENANCE')),
    current_patient_id UUID REFERENCES patients(id) ON DELETE SET NULL,
    current_admission_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (ward_id, bed_number)
);
CREATE INDEX IF NOT EXISTS idx_beds_hospital_status ON beds(hospital_id, status);

-- 3. Doctors & Appointments
CREATE TABLE IF NOT EXISTS doctors (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    user_id UUID,
    full_name TEXT NOT NULL,
    department TEXT NOT NULL DEFAULT 'Clinician',
    specialty TEXT NOT NULL DEFAULT 'General Medicine',
    consultation_fee_inr NUMERIC(10, 2) NOT NULL DEFAULT 500.00,
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS appointments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    appointment_ref TEXT NOT NULL,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES doctors(id) ON DELETE RESTRICT,
    department TEXT NOT NULL,
    scheduled_at TIMESTAMPTZ NOT NULL,
    slot_key TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'CHECKED_IN', 'IN_CONSULTATION', 'COMPLETED', 'CANCELLED')),
    created_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (hospital_id, appointment_ref)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_unique_slot
    ON appointments(hospital_id, doctor_id, slot_key)
    WHERE status <> 'CANCELLED';
CREATE INDEX IF NOT EXISTS idx_appointments_hospital_scheduled ON appointments(hospital_id, scheduled_at);

-- 4. Admissions
CREATE TABLE IF NOT EXISTS admissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    admission_code TEXT NOT NULL,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    ward_id UUID NOT NULL REFERENCES wards(id) ON DELETE RESTRICT,
    bed_id UUID NOT NULL REFERENCES beds(id) ON DELETE RESTRICT,
    attending_clinician_id UUID,
    assigned_nurse_id UUID,
    coordinator_id UUID,
    status TEXT NOT NULL DEFAULT 'ADMITTED' CHECK (status IN ('ADMITTED', 'DISCHARGE_INITIATED', 'DEPARTED', 'DISCHARGED')),
    admitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    discharge_approved_at TIMESTAMPTZ,
    discharge_approved_by UUID,
    departed_at TIMESTAMPTZ,
    discharge_pass_released_at TIMESTAMPTZ,
    discharge_pass_released_by UUID,
    notes TEXT NOT NULL DEFAULT '',
    linked_case_id UUID REFERENCES discharge_cases(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (hospital_id, admission_code)
);
CREATE INDEX IF NOT EXISTS idx_admissions_hospital_status ON admissions(hospital_id, status);

-- 5. Nursing: Vitals, Care Plans, Notes
CREATE TABLE IF NOT EXISTS vitals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    admission_id UUID REFERENCES admissions(id) ON DELETE SET NULL,
    bp_systolic INTEGER,
    bp_diastolic INTEGER,
    temperature_c NUMERIC(4, 1),
    spo2 NUMERIC(4, 1),
    pulse_bpm INTEGER,
    respiratory_rate INTEGER,
    height_cm NUMERIC(5, 1),
    weight_kg NUMERIC(5, 1),
    threshold_breached BOOLEAN NOT NULL DEFAULT false,
    alert_summary TEXT,
    observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    entered_by UUID NOT NULL,
    entered_by_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vitals_patient_observed ON vitals(hospital_id, patient_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS care_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    admission_id UUID REFERENCES admissions(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    goals TEXT NOT NULL DEFAULT '',
    interventions TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'paused')),
    created_by UUID NOT NULL,
    created_by_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS nursing_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    admission_id UUID REFERENCES admissions(id) ON DELETE SET NULL,
    note TEXT NOT NULL,
    shift TEXT NOT NULL DEFAULT 'Day',
    created_by UUID NOT NULL,
    created_by_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. Clinical: Encounters, Lab/Radiology Orders, Discharge Summaries
CREATE TABLE IF NOT EXISTS encounters (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    admission_id UUID REFERENCES admissions(id) ON DELETE SET NULL,
    appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL,
    clinician_id UUID NOT NULL,
    clinician_name TEXT NOT NULL,
    chief_complaint TEXT NOT NULL DEFAULT '',
    clinical_notes TEXT NOT NULL DEFAULT '',
    diagnosis_code TEXT,
    diagnosis_label TEXT,
    signed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS lab_radiology_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    admission_id UUID REFERENCES admissions(id) ON DELETE SET NULL,
    encounter_id UUID REFERENCES encounters(id) ON DELETE SET NULL,
    order_type TEXT NOT NULL CHECK (order_type IN ('lab', 'radiology')),
    test_name TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'urgent', 'stat')),
    status TEXT NOT NULL DEFAULT 'ORDERED' CHECK (status IN ('ORDERED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
    result_summary TEXT,
    report_url TEXT,
    ordered_by UUID NOT NULL,
    ordered_by_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS discharge_summaries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    admission_id UUID NOT NULL REFERENCES admissions(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    clinician_id UUID NOT NULL,
    clinician_name TEXT NOT NULL,
    summary_text TEXT NOT NULL,
    follow_up_instructions TEXT NOT NULL DEFAULT '',
    approved_at TIMESTAMPTZ,
    released_to_patient BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (admission_id)
);

-- 7. Pharmacy: Medicines, Batches, Movements, Prescriptions, Dispensing, MAR
CREATE TABLE IF NOT EXISTS medicines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    sku TEXT NOT NULL,
    name TEXT NOT NULL,
    generic_name TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT 'tablet',
    unit_price_inr NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    reorder_threshold INTEGER NOT NULL DEFAULT 20,
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (hospital_id, sku)
);

CREATE TABLE IF NOT EXISTS inventory_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    medicine_id UUID NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
    batch_number TEXT NOT NULL,
    quantity_available INTEGER NOT NULL CHECK (quantity_available >= 0),
    expiry_date DATE NOT NULL,
    unit_cost_inr NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (hospital_id, medicine_id, batch_number)
);

CREATE TABLE IF NOT EXISTS inventory_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    medicine_id UUID NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
    batch_id UUID NOT NULL REFERENCES inventory_batches(id) ON DELETE CASCADE,
    movement_type TEXT NOT NULL CHECK (movement_type IN ('RESTOCK', 'DISPENSE', 'RETURN', 'ADJUSTMENT')),
    quantity_delta INTEGER NOT NULL,
    reference_id TEXT,
    performed_by UUID NOT NULL,
    performed_by_name TEXT NOT NULL,
    idempotency_key TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_inv_movements_idem
    ON inventory_movements(hospital_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS prescriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    prescription_code TEXT NOT NULL,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    admission_id UUID REFERENCES admissions(id) ON DELETE SET NULL,
    encounter_id UUID REFERENCES encounters(id) ON DELETE SET NULL,
    clinician_id UUID NOT NULL,
    clinician_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DISPENSED', 'CLARIFICATION_NEEDED', 'CANCELLED')),
    idempotency_key TEXT,
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (hospital_id, prescription_code)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_prescriptions_idem
    ON prescriptions(hospital_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS prescription_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    prescription_id UUID NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
    medicine_id UUID REFERENCES medicines(id) ON DELETE SET NULL,
    medicine_name TEXT NOT NULL,
    dose TEXT NOT NULL,
    route TEXT NOT NULL DEFAULT 'Oral',
    frequency TEXT NOT NULL DEFAULT 'Once daily',
    duration TEXT NOT NULL DEFAULT '5 days',
    quantity_requested INTEGER NOT NULL DEFAULT 1,
    instructions TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS prescriptions_dispensed (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    prescription_id UUID NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
    batch_id UUID REFERENCES inventory_batches(id) ON DELETE SET NULL,
    medicine_id UUID REFERENCES medicines(id) ON DELETE SET NULL,
    quantity_dispensed INTEGER NOT NULL,
    unit_price_inr NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    total_cost_inr NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    dispensed_by UUID NOT NULL,
    dispensed_by_name TEXT NOT NULL,
    idempotency_key TEXT,
    dispensed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_dispensed_idem
    ON prescriptions_dispensed(hospital_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS medication_administration_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    admission_id UUID REFERENCES admissions(id) ON DELETE SET NULL,
    prescription_id UUID NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
    prescription_item_id UUID REFERENCES prescription_items(id) ON DELETE SET NULL,
    medicine_name TEXT NOT NULL,
    dose TEXT NOT NULL,
    route TEXT NOT NULL DEFAULT 'Oral',
    scheduled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    pharmacy_status TEXT NOT NULL DEFAULT 'PENDING_DISPENSE' CHECK (pharmacy_status IN ('PENDING_DISPENSE', 'READY_FOR_ADMINISTRATION')),
    admin_status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (admin_status IN ('SCHEDULED', 'ADMINISTERED', 'NOT_ADMINISTERED', 'DELAYED', 'REFUSED')),
    administered_by UUID,
    administered_by_name TEXT,
    administered_at TIMESTAMPTZ,
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. Billing: Invoices, Items, Payments
CREATE TABLE IF NOT EXISTS invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    invoice_number TEXT NOT NULL,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    admission_id UUID REFERENCES admissions(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'PENDING_FINAL', 'PAID', 'VOID')),
    subtotal_inr NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    tax_inr NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    total_inr NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    paid_inr NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    insurance_provider TEXT,
    insurance_claim_status TEXT NOT NULL DEFAULT 'none',
    finalized_at TIMESTAMPTZ,
    paid_at TIMESTAMPTZ,
    receipt_number TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (hospital_id, invoice_number)
);

CREATE TABLE IF NOT EXISTS invoice_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    category TEXT NOT NULL CHECK (category IN ('ROOM', 'BED', 'PHARMACY', 'DIAGNOSTIC', 'CONSULTATION', 'OTHER')),
    description TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    unit_price_inr NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    amount_inr NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    source_event_type TEXT,
    source_event_id TEXT,
    idempotency_key TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoice_items_idem
    ON invoice_items(hospital_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS payment_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    amount_inr NUMERIC(12, 2) NOT NULL,
    payment_method TEXT NOT NULL,
    payment_reference TEXT NOT NULL,
    verified_server_side BOOLEAN NOT NULL DEFAULT true,
    recorded_by UUID NOT NULL,
    recorded_by_name TEXT NOT NULL,
    idempotency_key TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_records_idem
    ON payment_records(hospital_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- 9. Alerts & Event Outbox
CREATE TABLE IF NOT EXISTS hms_alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    target_roles TEXT[] NOT NULL DEFAULT ARRAY['administrator']::TEXT[],
    patient_id UUID REFERENCES patients(id) ON DELETE SET NULL,
    severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
    alert_type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    entity_id TEXT,
    acknowledged_by UUID,
    acknowledged_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hms_alerts_hospital ON hms_alerts(hospital_id, created_at DESC);

CREATE TABLE IF NOT EXISTS event_outbox (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'processed' CHECK (status IN ('pending', 'processed', 'failed')),
    idempotency_key TEXT,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_event_outbox_idem
    ON event_outbox(hospital_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- 10. Enable RLS on all new HMS tables
DO $$
DECLARE
    tbl TEXT;
    hms_tables TEXT[] := ARRAY[
        'wards', 'beds', 'doctors', 'appointments', 'admissions',
        'vitals', 'care_plans', 'nursing_notes', 'encounters',
        'lab_radiology_orders', 'discharge_summaries', 'medicines',
        'inventory_batches', 'inventory_movements', 'prescriptions',
        'prescription_items', 'prescriptions_dispensed',
        'medication_administration_records', 'invoices', 'invoice_items',
        'payment_records', 'hms_alerts', 'event_outbox'
    ];
BEGIN
    FOREACH tbl IN ARRAY hms_tables LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
        IF NOT EXISTS (
            SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = tbl AND policyname = 'tenant_isolation_' || tbl
        ) THEN
            EXECUTE format(
                'CREATE POLICY %I ON %I USING (EXISTS (SELECT 1 FROM memberships m WHERE m.hospital_id = %I.hospital_id AND m.user_id = auth.uid() AND m.status = ''active''))',
                'tenant_isolation_' || tbl, tbl, tbl
            );
        END IF;
    END LOOP;
END $$;

-- 11. Atomic concurrency-safe RPC functions
CREATE OR REPLACE FUNCTION allocate_bed_atomic(
    p_hospital_id UUID,
    p_bed_id UUID,
    p_patient_id UUID,
    p_admission_id UUID
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_updated INTEGER;
BEGIN
    UPDATE beds
    SET status = 'OCCUPIED',
        current_patient_id = p_patient_id,
        current_admission_id = p_admission_id,
        updated_at = now()
    WHERE id = p_bed_id
      AND hospital_id = p_hospital_id
      AND status = 'AVAILABLE';
    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated = 1;
END;
$$;

CREATE OR REPLACE FUNCTION deduct_inventory_batch_atomic(
    p_hospital_id UUID,
    p_batch_id UUID,
    p_quantity INTEGER
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_remaining INTEGER;
BEGIN
    IF p_quantity <= 0 THEN
        RAISE EXCEPTION 'Quantity must be positive';
    END IF;
    UPDATE inventory_batches
    SET quantity_available = quantity_available - p_quantity,
        updated_at = now()
    WHERE id = p_batch_id
      AND hospital_id = p_hospital_id
      AND quantity_available >= p_quantity
    RETURNING quantity_available INTO v_remaining;
    IF NOT FOUND THEN
        RETURN -1;
    END IF;
    RETURN v_remaining;
END;
$$;
