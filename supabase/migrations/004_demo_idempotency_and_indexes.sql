-- WardRelay AI: Demo Session Idempotency & Tenant Composite Indexes

ALTER TABLE demo_sessions
    ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_demo_sessions_idempotency_key
    ON demo_sessions(idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- Composite tenant-scoped indexes for multi-workspace isolation & lookup speed
CREATE INDEX IF NOT EXISTS idx_tasks_hospital_id ON tasks(hospital_id, id);
CREATE INDEX IF NOT EXISTS idx_checklist_hospital_id ON case_checklist_items(hospital_id, id);
CREATE INDEX IF NOT EXISTS idx_docs_hospital_id ON documents(hospital_id, id);
CREATE INDEX IF NOT EXISTS idx_extractions_hospital_id ON document_extractions(hospital_id, id);
