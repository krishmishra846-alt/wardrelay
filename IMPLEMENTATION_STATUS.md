# WardRelay AI — Implementation Status

> **DEMO DATA — NOT FOR CLINICAL USE**
> Prototype built with synthetic inpatient records only.

## Completed Milestones

- [x] **Milestone 1**: Workspace scaffolding, design system (`#F4F7F6` canvas, `#147D78` clinical teal), responsive app shell, `/login`, `/app/dashboard` with Recharts & seeded KPIs.
- [x] **Milestone 2**: `/app/cases`, `/app/cases/new`, `/app/cases/[caseId]` with persisted JSON demo state.
- [x] **Milestone 3**: `/app/documents`, `/app/cases/[caseId]/documents`, `/app/documents/[documentId]/review` with PDF/image preview, PyMuPDF text view, and demo document pack.
- [x] **Milestone 4**: FastAPI extraction service with PyMuPDF + `google-genai` structured output (`AIExtractionPayload`) + deterministic mock fallback + duplicate SHA-256 hash detection.
- [x] **Milestone 5**: Deterministic readiness engine, `/app/cases/[caseId]/readiness`, `/app/tasks` board, `/app/audit` timeline, server-side RBAC (403 enforcement), and Supabase SQL migration (`supabase/migrations/001_initial_schema.sql`).
- [x] **Milestone 6**: `/app/approvals` clinician acknowledgement queue, `/app/analytics` with CSV export, `/app/settings` (checklist rules, team roles, departments, demo reset), and AI Copilot slide-over drawer with clinical refusal guardrails.
- [x] **Milestone 7**: `README.md`, `.env.example` files, `render.yaml`, `pytest` suite, `npm run lint`, and `npm run build`.
