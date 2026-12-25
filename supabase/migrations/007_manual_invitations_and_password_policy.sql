-- WardRelay AI: AI-Powered Manual Staff Invitations & Mandatory First-Login Password Change
-- Additive migration: preserves 001 through 006 and never stores plaintext passwords.

ALTER TABLE memberships
    ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS staff_employee_code TEXT;

ALTER TABLE memberships
    DROP CONSTRAINT IF EXISTS memberships_status_check;

ALTER TABLE memberships
    ADD CONSTRAINT memberships_status_check
    CHECK (status IN ('active', 'disabled', 'pending_activation'));

ALTER TABLE invitations
    ADD COLUMN IF NOT EXISTS full_name TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS employee_code TEXT,
    ADD COLUMN IF NOT EXISTS invitation_notes TEXT,
    ADD COLUMN IF NOT EXISTS provisioned_user_id UUID,
    ADD COLUMN IF NOT EXISTS existing_account BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS delivery_status TEXT NOT NULL DEFAULT 'ready_for_manual_send',
    ADD COLUMN IF NOT EXISTS manually_sent_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS manually_sent_by UUID,
    ADD COLUMN IF NOT EXISTS last_email_subject TEXT,
    ADD COLUMN IF NOT EXISTS last_email_template TEXT,
    ADD COLUMN IF NOT EXISTS email_generated_by TEXT;

ALTER TABLE invitations
    DROP CONSTRAINT IF EXISTS invitations_delivery_status_check;

ALTER TABLE invitations
    ADD CONSTRAINT invitations_delivery_status_check
    CHECK (delivery_status IN ('prepared', 'ready_for_manual_send', 'manually_marked_sent', 'accepted', 'expired', 'revoked'));
