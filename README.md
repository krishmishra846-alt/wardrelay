# WardRelay AI

> **DEMO DATA — NOT FOR CLINICAL USE**
> Hackathon prototype built with synthetic inpatient records only. WardRelay AI does not diagnose, prescribe, assess clinical risk, or authorize discharge.

WardRelay turns discharge paperwork into a verified, role-based administrative workflow so hospital teams can spot missing clearances, assign the next action, and prepare a source-backed packet for human review.

## Architecture

- **Frontend (`frontend/`)**: Next.js App Router, React, TypeScript, Tailwind CSS v4, Recharts, Lucide icons.
- **Backend (`backend/`)**: Python 3.12+, FastAPI, Pydantic v2, Uvicorn, PyMuPDF (`pymupdf`), `google-genai` SDK.
- **Database & Storage (`supabase/migrations/`)**: PostgreSQL schema with `hospital_id` tenant isolation, Row Level Security (RLS), and private `case-documents` bucket design.
- **Demo Mode**: When `DEMO_MODE=true` and `MOCK_AI=true` (or when Gemini/Supabase credentials are unset), the backend runs a persistent local JSON store (`backend/data/demo_state.json`) with bundled synthetic PDFs and deterministic mock extraction clearly labelled `Sample AI output / Demo mode`.

## Local Development

### 1. Backend (FastAPI)

```powershell
cd backend
uv sync --python 3.12
uv run uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Health check: `http://localhost:8000/health`

### 2. Frontend (Next.js)

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000` (redirects directly into the seeded demo dashboard `/app/dashboard`, or visit `/login` to pick a role).

## Environment Variables

Copy `.env.example` to `.env` in `frontend/` and `backend/` if customizing:

### Frontend (`frontend/.env.example`)
- `NEXT_PUBLIC_API_BASE_URL` (default `http://localhost:8000`)
- `NEXT_PUBLIC_DEMO_MODE` (`true` for demo role switching)
- `NEXT_PUBLIC_SUPABASE_URL` (optional for demo mode)
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (optional for demo mode)

### Backend (`backend/.env.example`)
- `DEMO_MODE` (`true` for local demo adapter)
- `MOCK_AI` (`true` for deterministic mock extraction; set `false` when `GEMINI_API_KEY` and `GEMINI_MODEL` are set)
- `GEMINI_API_KEY` (optional in demo mode; kept server-side)
- `GEMINI_MODEL` (optional in demo mode; e.g. `gemini-2.5-flash`)
- `CORS_ORIGINS` (`http://localhost:3000`)
- `MAX_UPLOAD_MB` (`10`)
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_JWKS_URL` (optional in demo mode)

## Demo Walkthrough

1. Start on `/app/dashboard` as **Administrator** (`Alex Morgan`).
2. Open case **WR-26018 (Aarav Mehta)** -> **Documents** tab.
3. Inspect the bundled synthetic PDFs or click **Use demo document pack** on any case.
4. Click **Run extraction** on `billing_clearance_demo.pdf` or **Review fields** on `nursing_clearance_demo.pdf` (shows low-confidence `signature_detected` at 54% with page/snippet evidence).
5. Confirm extracted fields -> open **Readiness** -> notice AI output alone never marks a requirement `confirmed`.
6. Switch roles via the top-right profile menu to **Nurse** and **Billing** to complete their department tasks on `/app/tasks` (trying to update another department's task returns `403 Forbidden`).
7. Re-evaluate readiness on `WR-26018` -> status moves to **Ready for Human Review**.
8. Switch to **Clinician** (`Dr. Vikram Nair`) -> open **Approvals** (`/app/approvals`) -> **Acknowledge review** (or **Return** with a required reason).
9. Inspect **Audit log** (`/app/audit`) to see the full chronological trail.
10. To reset seeded state anytime, go to **Settings -> Profile -> Reset demo data**.

## Testing

```powershell
# Backend tests
cd backend; uv run pytest -v

# Frontend lint & production build
cd frontend; npm run lint; npm run build
```

## Deployment

- **Frontend (Vercel)**: Deploy `frontend/` with `NEXT_PUBLIC_API_BASE_URL` pointing to your Render backend URL.
- **Backend (Render)**: `render.yaml` is included in the repo root, binding Uvicorn to `0.0.0.0` and `$PORT`.
- **Database (Supabase Mumbai `ap-south-1`)**: Run `supabase/migrations/001_initial_schema.sql` and create a private storage bucket named `case-documents`.
