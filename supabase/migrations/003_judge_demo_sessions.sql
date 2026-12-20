-- WardRelay AI: Isolated Judge Demo Sessions

ALTER TABLE hospitals
    ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS demo_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    session_token_hash TEXT UNIQUE NOT NULL,
    current_role TEXT NOT NULL DEFAULT 'administrator' CHECK (
        current_role IN ('administrator', 'ward_coordinator', 'nurse', 'pharmacy', 'billing', 'clinician')
    ),
    current_department TEXT NOT NULL DEFAULT 'Coordination',
    revoked BOOLEAN NOT NULL DEFAULT false,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_demo_sessions_token_hash ON demo_sessions(session_token_hash);
CREATE INDEX IF NOT EXISTS idx_demo_sessions_expires ON demo_sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_hospitals_is_demo ON hospitals(is_demo);

ALTER TABLE demo_sessions ENABLE ROW LEVEL SECURITY;

-- Deny all direct anon/authenticated PostgREST access to demo_sessions;
-- managed strictly server-side by FastAPI via service-role.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'deny_direct_demo_sessions') THEN
        CREATE POLICY deny_direct_demo_sessions ON demo_sessions
            FOR ALL USING (false);
    END IF;
END $$;
