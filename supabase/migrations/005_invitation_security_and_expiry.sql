-- WardRelay AI: Secure Invitation Tokens, Expiry, Lifecycle & Duplicate Prevention

ALTER TABLE invitations
    ADD COLUMN IF NOT EXISTS token_hash TEXT,
    ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '72 hours'),
    ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS accepted_user_id UUID,
    ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;

-- Backfill token_hash for any legacy rows using pgcrypto sha256 if token looks raw
UPDATE invitations
SET token_hash = encode(digest(token, 'sha256'), 'hex')
WHERE token_hash IS NULL AND token IS NOT NULL;

ALTER TABLE invitations
    DROP CONSTRAINT IF EXISTS invitations_status_check;

ALTER TABLE invitations
    ADD CONSTRAINT invitations_status_check
    CHECK (status IN ('pending', 'accepted', 'revoked', 'expired'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_invitations_token_hash
    ON invitations(token_hash)
    WHERE token_hash IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_invitations_unique_pending_email
    ON invitations(hospital_id, lower(email))
    WHERE status = 'pending';
