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
- [x] **Milestone 8**: Public WardRelay SaaS website (`/`, `/product`, `/how-it-works`, `/about`, `/security`, `/contact`, `/privacy`, `/terms`), `/app/my-work`, `/app/notifications`, upgraded `/app/documents` filters, secure `/invite/accept`, and login account-switching (`005_invitation_security_and_expiry.sql`).
- [x] **Milestone 9**: Multi-Role Hospital Management System (HMS) expansion — 7 interconnected portals (`/admin/*`, `/ward-coordinator/*`, `/nurse/*`, `/clinician/*`, `/pharmacy/*`, `/billing/*`, `/patient/*`), 6 invitation-only staff login portals (no Google OAuth), separate Patient Google OAuth portal with one-time UHID + verification-code linking, exact RBAC matrix (`backend/app/core/hms_permissions.py`), transactional/idempotent cross-role workflows (`backend/app/services/hms_workflows.py`), additive migration (`supabase/migrations/006_hms_multi_role_schema.sql`), Resend transactional invitation email service (`backend/app/services/email_service.py`), and 27/27 passing backend tests + 137/137 compiled Next.js routes.

## Optional Environment Variables for Full Production Delivery
- `FRONTEND_BASE_URL` (backend): Canonical app origin for invitation links (defaults to `https://wardrelay.vercel.app`).
- `RESEND_API_KEY` & `INVITE_FROM_EMAIL` (backend): Enables transactional staff invitation emails (otherwise honestly returns `email_delivered: false` with copyable link).
- `PAYMENT_GATEWAY_CONFIGURED` (backend): Set `true` only after integrating and server-verifying a live payment gateway webhook (otherwise patient online payments return `503` instead of faking `PAID`).
