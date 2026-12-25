# WardRelay AI — Live Demo Recording Runbook (3:45 – 3:55)

**Goal:** Show **real browser clicks, live Gemini extraction, source-page evidence highlighting, human confirmation, checklist persistence, and second-role coordination** — not static slides.  
**Target Site:** `https://wardrelay.vercel.app` (after deploying `fix/wardrelay-live-demo-reliability`).  
**Safety:** Zero real patient data, zero passwords/keys shown on screen, zero internal bug IDs (`F1`/`F2`).

---

## Pre-Recording Checklist (Do Off-Camera)
1. Wake Render backend: open `https://wardrelay.onrender.com/health/ready` and confirm `"status": "ready"` and `"gemini": "configured"`.
2. Open two separate browser windows (or profiles) if demonstrating a real HMS role pair (e.g., Admin + Nurse). For the isolated **Discharge Readiness Hub** flow, a single clean Incognito window at `1920×1080` works with `/judge-demo` Role Switcher.
3. Have a **synthetic text-based discharge PDF** ready (e.g., `nursing_clearance_demo.pdf` clearly labeled `SYNTHETIC DEMO DATA — NOT FOR CLINICAL USE`, fictional case reference, date, and signature line).
4. Close extra tabs, disable browser notifications, hide bookmarks bar.

---

## Live Recording Script & Actions

| Time | Screen / Route | Exact Live Actions (Visible Cursor) | Expected Result |
|---|---|---|---|
| **00:00–00:15** | `/` (Landing) | Briefly introduce the discharge handoff problem (7 roles, siloed documents) and click **Explore Interactive Demo** (or go to `/judge-demo`). | Opens isolated Judge Demo launcher. |
| **00:15–00:35** | `/app/dashboard` | Click **Explore Interactive Demo** → wait for KPI cards & chart. Show live snapshot vs period metrics (`Today` / `7 days` / `30 days`) and **Department workload** bars. | Dashboard loads dynamically from isolated demo DB workspace. |
| **00:35–01:00** | `/app/cases` → `/app/cases/WR-DEMO-001` | Click **Cases**, open `WR-DEMO-001`, show active ward/bed context, documents list, and pending readiness items. | Real case detail loaded with `Blocked` status and pending clearances. |
| **01:00–02:05** | `/app/cases/WR-DEMO-001/documents` → `/app/documents/[id]/review` | Upload the synthetic text PDF (or click **Re-run extraction** on the uploaded synthetic document). Wait visibly for Gemini processing. Show the green **`LIVE AI EXTRACTION`** banner naming the Gemini model (if Gemini is available). | Structured metadata fields appear (`document_type`, `case_reference`, `document_date`, `signature_detected`) with confidence badges and `p.1` citations. |
| **02:05–02:35** | `/app/documents/[id]/review` | Switch to **Extracted Text (1p)** tab, click **Highlight p.1** on a field so the exact verbatim snippet highlights in yellow. Review the fields and click **Confirm selected fields**. | Confirmation persists via backend `PATCH /api/v1/extractions/{id}/review`. Toast confirms save. |
| **02:35–03:10** | `/app/cases/WR-DEMO-001/readiness` + `/app/tasks` | Open **Readiness checklist** → show progress bar updated after human confirmation → **refresh page (`F5`)** to prove persistence. Switch role (or open second browser session for real HMS workspace) and update a task from **To Do → In Progress → Done** on `/app/tasks` (or acknowledge a private Department Order in **Messages**). | Checklist and task state persist after refresh; second role sees the exact updated state. |
| **03:10–03:35** | `/app/audit` | Briefly show the **Audit Log** recording the upload, extraction, confirmation, and task state change. State: *"AI assists. Rules validate. Humans decide."* | Real timestamped audit events appear for the actions just performed. |
| **03:35–03:50** | Closing frame or `/app/dashboard` | Short wrap-up: 7 coordinated roles, evidence-backed human review, honest scope boundaries (text-layer PDFs only, no clinical diagnosis/discharge authority). | Clean end card with `wardrelay.vercel.app`. |

---

## Fallback & Honesty Rules During Recording
- **If Gemini returns `SIMULATED AI OUTPUT — DEMO MODE`** during recording: **Do NOT** call it live Gemini output and **do NOT** hide the amber banner. Check Render logs for `gemini_extraction_attempt_failed` (`GEMINI_SERVICE_UNAVAILABLE`, `GEMINI_RATE_LIMITED`, `GEMINI_AUTH_ERROR`, etc.) and retry once the transient spike clears.
- **Do not claim** OCR for scanned PDFs, live payment gateway settlement, or clinical decision automation.
- **Do not show** internal audit labels (`F1`, `F2`) or expose any real email, API key, token, or password.
