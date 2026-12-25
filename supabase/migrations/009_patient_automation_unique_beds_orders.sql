-- WardRelay AI: Automatic Patient UHID & Hashed Verification Codes, Strict Hospital-Wide Unique Beds,
-- Department Orders & Personal Messages, and Single Initial Hospital Owner Guard.
-- Strictly additive & idempotent migration: preserves migrations 001 through 008, all existing records,
-- RLS policies, triggers, functions, and storage buckets.
--
-- IMPORTANT SAFETY NOTE:
-- Before creating the unique hospital-wide bed number index, this migration checks for any existing
-- duplicate normalized bed numbers within the same hospital. If duplicates exist, it ABORTS with a clear
-- exception listing the offending rows so nothing is ever silently deleted or renamed.

-- 1. Hospital initial owner tracking
ALTER TABLE hospitals
    ADD COLUMN IF NOT EXISTS owner_user_id UUID;

UPDATE hospitals h
SET owner_user_id = sub.user_id
FROM (
    SELECT DISTINCT ON (hospital_id) hospital_id, user_id
    FROM memberships
    WHERE role = 'administrator' AND status = 'active'
    ORDER BY hospital_id, created_at ASC
) sub
WHERE h.id = sub.hospital_id AND h.owner_user_id IS NULL;

-- 2. Partial unique index on patient email per hospital (case-insensitive)
CREATE UNIQUE INDEX IF NOT EXISTS idx_patients_hospital_email
    ON patients (hospital_id, lower(email))
    WHERE email IS NOT NULL AND btrim(email) <> '';

-- 3. Atomic per-hospital UHID sequence counters
CREATE TABLE IF NOT EXISTS hospital_uhid_counters (
    hospital_id UUID PRIMARY KEY REFERENCES hospitals(id) ON DELETE CASCADE,
    last_seq BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE hospital_uhid_counters ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hospital_uhid_counters_deny_client ON hospital_uhid_counters;
CREATE POLICY hospital_uhid_counters_deny_client ON hospital_uhid_counters
    FOR ALL USING (false) WITH CHECK (false);

-- Seed counters from existing numeric suffixes so newly generated UHIDs never collide
INSERT INTO hospital_uhid_counters (hospital_id, last_seq, updated_at)
SELECT
    p.hospital_id,
    GREATEST(
        COUNT(*),
        COALESCE(MAX((regexp_match(COALESCE(p.uhid, ''), '(\d+)$'))[1]::BIGINT), 0)
    ) AS last_seq,
    now()
FROM patients p
GROUP BY p.hospital_id
ON CONFLICT (hospital_id) DO UPDATE
SET last_seq = GREATEST(hospital_uhid_counters.last_seq, EXCLUDED.last_seq),
    updated_at = now();

CREATE OR REPLACE FUNCTION generate_next_uhid(p_hospital_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_seq BIGINT;
    v_uhid TEXT;
BEGIN
    LOOP
        INSERT INTO hospital_uhid_counters (hospital_id, last_seq, updated_at)
        VALUES (p_hospital_id, 1, now())
        ON CONFLICT (hospital_id)
        DO UPDATE SET
            last_seq = hospital_uhid_counters.last_seq + 1,
            updated_at = now()
        RETURNING last_seq INTO v_seq;

        v_uhid := 'WR-UHID-' || lpad(v_seq::TEXT, 4, '0');
        EXIT WHEN NOT EXISTS (
            SELECT 1 FROM patients
            WHERE hospital_id = p_hospital_id
              AND upper(COALESCE(uhid, '')) = v_uhid
        );
    END LOOP;
    RETURN v_uhid;
END;
$$;

-- 4. Secure hashed patient verification challenges (never stores plaintext codes)
CREATE TABLE IF NOT EXISTS patient_verification_challenges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    code_salt TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 5,
    last_attempt_at TIMESTAMPTZ,
    created_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_patient_verif_challenges_lookup
    ON patient_verification_challenges (hospital_id, patient_id, created_at DESC);

ALTER TABLE patient_verification_challenges ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS patient_verification_challenges_deny_client ON patient_verification_challenges;
CREATE POLICY patient_verification_challenges_deny_client ON patient_verification_challenges
    FOR ALL USING (false) WITH CHECK (false);

-- 5. Extend invitation_email_outbox to track patient activation emails as well
ALTER TABLE invitation_email_outbox
    ADD COLUMN IF NOT EXISTS patient_id UUID REFERENCES patients(id) ON DELETE SET NULL;

ALTER TABLE invitation_email_outbox
    DROP CONSTRAINT IF EXISTS invitation_email_outbox_kind_check;

ALTER TABLE invitation_email_outbox
    ADD CONSTRAINT invitation_email_outbox_kind_check
    CHECK (kind IN ('staff_invitation', 'test_email', 'patient_activation'));

-- 6. Strict hospital-wide unique normalized bed numbers (with duplicate safety guard)
ALTER TABLE beds
    ADD COLUMN IF NOT EXISTS normalized_bed_number TEXT;

UPDATE beds
SET normalized_bed_number = upper(regexp_replace(btrim(bed_number), '\s+', ' ', 'g'))
WHERE normalized_bed_number IS NULL;

DO $$
DECLARE
    v_dup_report TEXT;
BEGIN
    SELECT string_agg(
        format('hospital_id=%s normalized_bed=%s count=%s bed_ids=[%s]',
               hospital_id, normalized_bed_number, cnt, bed_ids),
        E'\n'
    )
    INTO v_dup_report
    FROM (
        SELECT
            hospital_id,
            normalized_bed_number,
            COUNT(*) AS cnt,
            string_agg(id::TEXT, ', ' ORDER BY created_at) AS bed_ids
        FROM beds
        GROUP BY hospital_id, normalized_bed_number
        HAVING COUNT(*) > 1
    ) d;

    IF v_dup_report IS NOT NULL THEN
        RAISE EXCEPTION E'Duplicate bed numbers detected within the same hospital. Resolve these manually before applying migration 009:\n%', v_dup_report;
    END IF;
END;
$$;

ALTER TABLE beds
    ALTER COLUMN normalized_bed_number SET NOT NULL;

CREATE OR REPLACE FUNCTION beds_normalize_number_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.bed_number := regexp_replace(btrim(NEW.bed_number), '\s+', ' ', 'g');
    NEW.normalized_bed_number := upper(NEW.bed_number);
    IF NEW.normalized_bed_number = '' THEN
        RAISE EXCEPTION 'Bed number cannot be empty.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_beds_normalize_number ON beds;
CREATE TRIGGER trg_beds_normalize_number
    BEFORE INSERT OR UPDATE OF bed_number, normalized_bed_number ON beds
    FOR EACH ROW
    EXECUTE FUNCTION beds_normalize_number_fn();

CREATE UNIQUE INDEX IF NOT EXISTS idx_beds_hospital_normalized_number
    ON beds (hospital_id, normalized_bed_number);

-- 7. Department Orders & Personal Staff Messages
CREATE TABLE IF NOT EXISTS department_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    sender_user_id UUID NOT NULL,
    sender_name TEXT NOT NULL,
    sender_role TEXT NOT NULL,
    recipient_user_id UUID NOT NULL,
    recipient_name TEXT NOT NULL,
    recipient_role TEXT NOT NULL DEFAULT '',
    recipient_department TEXT NOT NULL,
    related_patient_id UUID REFERENCES patients(id) ON DELETE SET NULL,
    related_admission_id UUID REFERENCES admissions(id) ON DELETE SET NULL,
    subject TEXT NOT NULL,
    message_body TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
    status TEXT NOT NULL DEFAULT 'DELIVERED_TO_INBOX' CHECK (
        status IN (
            'SENT',
            'DELIVERED_TO_INBOX',
            'READ',
            'ACKNOWLEDGED',
            'IN_PROGRESS',
            'COMPLETED',
            'CANCELLED'
        )
    ),
    due_at TIMESTAMPTZ,
    read_at TIMESTAMPTZ,
    acknowledged_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_department_orders_recipient
    ON department_orders (hospital_id, recipient_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_department_orders_sender
    ON department_orders (hospital_id, sender_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_department_orders_status
    ON department_orders (hospital_id, status);

ALTER TABLE department_orders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS department_orders_deny_client ON department_orders;
CREATE POLICY department_orders_deny_client ON department_orders
    FOR ALL USING (false) WITH CHECK (false);
