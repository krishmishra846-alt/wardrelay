-- WardRelay AI: Onboarding, Invitations, Extended Columns, and Complete RLS Policies

ALTER TABLE hospitals
    ADD COLUMN IF NOT EXISTS organization_type TEXT NOT NULL DEFAULT 'General Hospital',
    ADD COLUMN IF NOT EXISTS location TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS contact_email TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata';

ALTER TABLE memberships
    ADD COLUMN IF NOT EXISTS designation TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS contact_phone TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled'));

ALTER TABLE documents
    ADD COLUMN IF NOT EXISTS duplicate_of_filename TEXT,
    ADD COLUMN IF NOT EXISTS page_count INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS extracted_pages JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS extraction_id UUID,
    ADD COLUMN IF NOT EXISTS extraction_error TEXT;

ALTER TABLE case_checklist_items
    ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS requirement_type TEXT NOT NULL DEFAULT 'document_present',
    ADD COLUMN IF NOT EXISTS document_type TEXT,
    ADD COLUMN IF NOT EXISTS evidence_label TEXT,
    ADD COLUMN IF NOT EXISTS blocker_reason TEXT;

ALTER TABLE tasks
    ADD COLUMN IF NOT EXISTS case_code TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS description TEXT,
    ADD COLUMN IF NOT EXISTS assigned_to_name TEXT,
    ADD COLUMN IF NOT EXISTS overdue BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS completion_note TEXT;

ALTER TABLE review_events
    ADD COLUMN IF NOT EXISTS actor_name TEXT NOT NULL DEFAULT '';

ALTER TABLE audit_events
    ADD COLUMN IF NOT EXISTS case_code TEXT;

CREATE TABLE IF NOT EXISTS invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('administrator', 'ward_coordinator', 'nurse', 'pharmacy', 'billing', 'clinician')),
    department TEXT NOT NULL,
    invited_by UUID NOT NULL,
    invited_by_name TEXT NOT NULL,
    token TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_invitations_email_status ON invitations(email, status);
CREATE INDEX IF NOT EXISTS idx_memberships_user_status ON memberships(user_id, status);

ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;

-- Complete RLS policies for remaining tenant tables
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_hospitals') THEN
        CREATE POLICY tenant_isolation_hospitals ON hospitals
            USING (
                EXISTS (
                    SELECT 1 FROM memberships m
                    WHERE m.hospital_id = hospitals.id AND m.user_id = auth.uid() AND m.status = 'active'
                )
            );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_departments') THEN
        CREATE POLICY tenant_isolation_departments ON departments
            USING (
                EXISTS (
                    SELECT 1 FROM memberships m
                    WHERE m.hospital_id = departments.hospital_id AND m.user_id = auth.uid() AND m.status = 'active'
                )
            );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_memberships') THEN
        CREATE POLICY tenant_isolation_memberships ON memberships
            USING (
                user_id = auth.uid() OR EXISTS (
                    SELECT 1 FROM memberships m
                    WHERE m.hospital_id = memberships.hospital_id AND m.user_id = auth.uid() AND m.status = 'active'
                )
            );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_patients') THEN
        CREATE POLICY tenant_isolation_patients ON patients
            USING (
                EXISTS (
                    SELECT 1 FROM memberships m
                    WHERE m.hospital_id = patients.hospital_id AND m.user_id = auth.uid() AND m.status = 'active'
                )
            );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_extractions') THEN
        CREATE POLICY tenant_isolation_extractions ON document_extractions
            USING (
                EXISTS (
                    SELECT 1 FROM memberships m
                    WHERE m.hospital_id = document_extractions.hospital_id AND m.user_id = auth.uid() AND m.status = 'active'
                )
            );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_rules') THEN
        CREATE POLICY tenant_isolation_rules ON checklist_rules
            USING (
                EXISTS (
                    SELECT 1 FROM memberships m
                    WHERE m.hospital_id = checklist_rules.hospital_id AND m.user_id = auth.uid() AND m.status = 'active'
                )
            );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_checklist_items') THEN
        CREATE POLICY tenant_isolation_checklist_items ON case_checklist_items
            USING (
                EXISTS (
                    SELECT 1 FROM memberships m
                    WHERE m.hospital_id = case_checklist_items.hospital_id AND m.user_id = auth.uid() AND m.status = 'active'
                )
            );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_review_events') THEN
        CREATE POLICY tenant_isolation_review_events ON review_events
            USING (
                EXISTS (
                    SELECT 1 FROM memberships m
                    WHERE m.hospital_id = review_events.hospital_id AND m.user_id = auth.uid() AND m.status = 'active'
                )
            );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tenant_isolation_invitations') THEN
        CREATE POLICY tenant_isolation_invitations ON invitations
            USING (
                lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) OR EXISTS (
                    SELECT 1 FROM memberships m
                    WHERE m.hospital_id = invitations.hospital_id AND m.user_id = auth.uid() AND m.status = 'active'
                )
            );
    END IF;
END $$;
