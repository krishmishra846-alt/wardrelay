-- WardRelay AI: Automated Gmail Sending Integration, Email Outbox & Maintenance Reset Reports
-- Additive migration: preserves 001 through 007, all RLS policies, functions, triggers, and storage buckets.

-- 1. Hospital-scoped Gmail OAuth integration (encrypted refresh tokens, server-only access)
CREATE TABLE IF NOT EXISTS mail_integrations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    provider TEXT NOT NULL DEFAULT 'gmail' CHECK (provider IN ('gmail')),
    sender_email TEXT,
    encrypted_refresh_token TEXT,
    token_encryption_version TEXT NOT NULL DEFAULT 'v1',
    granted_scopes TEXT NOT NULL DEFAULT '',
    auto_send_invitations BOOLEAN NOT NULL DEFAULT false,
    connected_by UUID,
    connected_at TIMESTAMPTZ,
    last_used_at TIMESTAMPTZ,
    last_error_code TEXT,
    status TEXT NOT NULL DEFAULT 'disconnected' CHECK (
        status IN ('connected', 'disconnected', 'reauth_required', 'error')
    ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (hospital_id, provider)
);

ALTER TABLE mail_integrations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mail_integrations_deny_client ON mail_integrations;
CREATE POLICY mail_integrations_deny_client ON mail_integrations
    FOR ALL USING (false) WITH CHECK (false);

-- 2. Short-lived, single-use OAuth CSRF states (SHA-256 hash stored, never raw state)
CREATE TABLE IF NOT EXISTS oauth_states (
    state_hash TEXT PRIMARY KEY,
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    return_to TEXT NOT NULL DEFAULT '/app/settings',
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE oauth_states ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS oauth_states_deny_client ON oauth_states;
CREATE POLICY oauth_states_deny_client ON oauth_states
    FOR ALL USING (false) WITH CHECK (false);

-- 3. Persistent invitation & test email outbox (idempotent send tracking; NO passwords or raw tokens)
CREATE TABLE IF NOT EXISTS invitation_email_outbox (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    invitation_id UUID REFERENCES invitations(id) ON DELETE SET NULL,
    idempotency_key TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'staff_invitation' CHECK (kind IN ('staff_invitation', 'test_email')),
    recipient_email TEXT NOT NULL,
    recipient_role TEXT,
    recipient_department TEXT,
    created_by UUID,
    created_by_name TEXT,
    sender_email TEXT,
    subject TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
        status IN ('PENDING', 'SENT', 'FAILED', 'NOT_CONFIGURED', 'REAUTH_REQUIRED')
    ),
    attempt_count INTEGER NOT NULL DEFAULT 0,
    gmail_message_id TEXT,
    last_error_code TEXT,
    last_error_message TEXT,
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (hospital_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_invitation_email_outbox_hosp
    ON invitation_email_outbox (hospital_id, created_at DESC);

ALTER TABLE invitation_email_outbox ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS invitation_email_outbox_deny_client ON invitation_email_outbox;
CREATE POLICY invitation_email_outbox_deny_client ON invitation_email_outbox
    FOR ALL USING (false) WITH CHECK (false);

-- 4. Extend invitations with Gmail send metadata (never stores passwords or raw activation tokens)
ALTER TABLE invitations
    ADD COLUMN IF NOT EXISTS last_gmail_message_id TEXT,
    ADD COLUMN IF NOT EXISTS last_send_status TEXT,
    ADD COLUMN IF NOT EXISTS last_send_error TEXT,
    ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS sender_email TEXT,
    ADD COLUMN IF NOT EXISTS send_attempt_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE invitations
    DROP CONSTRAINT IF EXISTS invitations_delivery_status_check;

ALTER TABLE invitations
    ADD CONSTRAINT invitations_delivery_status_check
    CHECK (
        delivery_status IN (
            'prepared',
            'ready_for_manual_send',
            'manually_marked_sent',
            'sent_via_gmail',
            'send_failed',
            'accepted',
            'expired',
            'revoked'
        )
    );

-- 5. Persistent maintenance reset reports (outside target operational/demo data)
CREATE TABLE IF NOT EXISTS maintenance_reset_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    operation_id TEXT NOT NULL UNIQUE,
    project_ref TEXT NOT NULL,
    environment TEXT NOT NULL,
    reset_mode TEXT NOT NULL CHECK (reset_mode IN ('clear_demo_seed', 'full_dev_workspace_reset')),
    actor_id UUID NOT NULL,
    actor_name TEXT NOT NULL DEFAULT '',
    started_at TIMESTAMPTZ NOT NULL,
    finished_at TIMESTAMPTZ,
    backup_reference TEXT,
    tables_processed JSONB NOT NULL DEFAULT '[]'::jsonb,
    rows_removed JSONB NOT NULL DEFAULT '{}'::jsonb,
    auth_users_handled JSONB NOT NULL DEFAULT '{}'::jsonb,
    storage_objects_removed INTEGER NOT NULL DEFAULT 0,
    preserved_records JSONB NOT NULL DEFAULT '{}'::jsonb,
    failed_operations JSONB NOT NULL DEFAULT '[]'::jsonb,
    final_status TEXT NOT NULL CHECK (final_status IN ('completed', 'partial_failure', 'failed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE maintenance_reset_reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS maintenance_reset_reports_deny_client ON maintenance_reset_reports;
CREATE POLICY maintenance_reset_reports_deny_client ON maintenance_reset_reports
    FOR ALL USING (false) WITH CHECK (false);
