-- WardRelay AI: Initial Tenant-Isolated Schema (Synthetic Demo Data Only)
-- Enable pgcrypto for UUID generation
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS hospitals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS departments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (hospital_id, name)
);

CREATE TABLE IF NOT EXISTS memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    display_name TEXT NOT NULL,
    email TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('administrator', 'ward_coordinator', 'nurse', 'pharmacy', 'billing', 'clinician')),
    department TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (hospital_id, user_id)
);

CREATE TABLE IF NOT EXISTS patients (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    synthetic_display_name TEXT NOT NULL,
    synthetic_patient_code TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (hospital_id, synthetic_patient_code)
);

CREATE TABLE IF NOT EXISTS discharge_cases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    patient_id UUID REFERENCES patients(id) ON DELETE SET NULL,
    case_code TEXT NOT NULL,
    patient_display_name TEXT NOT NULL,
    patient_code TEXT NOT NULL,
    ward TEXT NOT NULL,
    bed TEXT NOT NULL,
    admission_reference TEXT NOT NULL,
    assigned_coordinator TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'in_progress', 'blocked', 'ready_for_human_review', 'review_acknowledged')),
    owner_department TEXT NOT NULL DEFAULT 'Coordination',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (hospital_id, case_code),
    UNIQUE (hospital_id, admission_reference)
);

CREATE TABLE IF NOT EXISTS documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    case_id UUID NOT NULL REFERENCES discharge_cases(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    file_hash TEXT NOT NULL,
    storage_key TEXT NOT NULL,
    uploaded_by TEXT NOT NULL,
    uploaded_by_role TEXT NOT NULL,
    processing_status TEXT NOT NULL,
    detected_type TEXT,
    is_duplicate BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS document_extractions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    case_id UUID NOT NULL REFERENCES discharge_cases(id) ON DELETE CASCADE,
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    document_type TEXT NOT NULL,
    case_reference TEXT,
    document_date TEXT,
    facility_name TEXT,
    signature_marker TEXT NOT NULL DEFAULT 'unclear',
    fields_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_mock BOOLEAN NOT NULL DEFAULT false,
    model_used TEXT NOT NULL,
    human_reviewed BOOLEAN NOT NULL DEFAULT false,
    reviewed_by TEXT,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS checklist_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    requirement_type TEXT NOT NULL,
    document_type TEXT,
    owner_department TEXT NOT NULL,
    required BOOLEAN NOT NULL DEFAULT true,
    human_confirmation_required BOOLEAN NOT NULL DEFAULT true,
    active BOOLEAN NOT NULL DEFAULT true,
    sort_order INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS case_checklist_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    case_id UUID NOT NULL REFERENCES discharge_cases(id) ON DELETE CASCADE,
    rule_id UUID NOT NULL REFERENCES checklist_rules(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    owner_department TEXT NOT NULL,
    required BOOLEAN NOT NULL DEFAULT true,
    status TEXT NOT NULL CHECK (status IN ('not_found', 'needs_confirmation', 'confirmed', 'blocked')),
    evidence_document_id UUID REFERENCES documents(id) ON DELETE SET NULL,
    evidence_page INTEGER,
    evidence_snippet TEXT,
    confirmed_by TEXT,
    confirmed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    case_id UUID NOT NULL REFERENCES discharge_cases(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    department TEXT NOT NULL,
    assigned_to UUID,
    priority TEXT NOT NULL DEFAULT 'normal',
    status TEXT NOT NULL CHECK (status IN ('todo', 'in_progress', 'done')),
    due_at TIMESTAMPTZ,
    checklist_item_id UUID REFERENCES case_checklist_items(id) ON DELETE SET NULL,
    completed_by TEXT,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS review_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    case_id UUID NOT NULL REFERENCES discharge_cases(id) ON DELETE CASCADE,
    action TEXT NOT NULL CHECK (action IN ('acknowledged', 'returned')),
    reason TEXT,
    actor_id UUID NOT NULL,
    actor_role TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
    case_id UUID REFERENCES discharge_cases(id) ON DELETE SET NULL,
    actor_id TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    event_type TEXT NOT NULL,
    summary TEXT NOT NULL,
    is_mock BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_cases_hospital_status ON discharge_cases(hospital_id, status);
CREATE INDEX IF NOT EXISTS idx_docs_hospital_case ON documents(hospital_id, case_id);
CREATE INDEX IF NOT EXISTS idx_tasks_hospital_assigned_status ON tasks(hospital_id, assigned_to, status, due_at);
CREATE INDEX IF NOT EXISTS idx_audit_hospital_case_created ON audit_events(hospital_id, case_id, created_at DESC);

-- Enable Row Level Security
ALTER TABLE hospitals ENABLE ROW LEVEL SECURITY;
ALTER TABLE departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE discharge_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_extractions ENABLE ROW LEVEL SECURITY;
ALTER TABLE checklist_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE case_checklist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;

-- Tenant isolation policies (authenticated user must belong to hospital_id)
CREATE POLICY tenant_isolation_cases ON discharge_cases
    USING (
        EXISTS (
            SELECT 1 FROM memberships m
            WHERE m.hospital_id = discharge_cases.hospital_id
              AND m.user_id = auth.uid()
        )
    );

CREATE POLICY tenant_isolation_documents ON documents
    USING (
        EXISTS (
            SELECT 1 FROM memberships m
            WHERE m.hospital_id = documents.hospital_id
              AND m.user_id = auth.uid()
        )
    );

CREATE POLICY tenant_isolation_tasks ON tasks
    USING (
        EXISTS (
            SELECT 1 FROM memberships m
            WHERE m.hospital_id = tasks.hospital_id
              AND m.user_id = auth.uid()
        )
    );

CREATE POLICY tenant_isolation_audit ON audit_events
    USING (
        EXISTS (
            SELECT 1 FROM memberships m
            WHERE m.hospital_id = audit_events.hospital_id
              AND m.user_id = auth.uid()
        )
    );

-- Private storage bucket reminder:
-- Create private bucket `case-documents` in Supabase Storage with public = false.
