# WardRelay AI — Judge Feedback Fix Report

**Branch:** `fix/wardrelay-live-demo-reliability`  
**Date:** `2026-12-25`  
**Status:** Locally fixed & verified (live Gemini integration test **PASSED**). Deployment to Render/Vercel pending push.

---

## 1. Original Problems Identified

1. **Gemini extraction showed fallback mode in demo video (`SIMULATED AI OUTPUT — DEMO MODE`)**:
   - Real cause needed investigation without hiding or removing the fallback warning.
2. **No live product interactions shown** in the previous video (too many static frames).
3. **Excessive backend/database explanation** vs live AI extraction & multi-role workflow.
4. **Two previously reported route defects**:
   - **F1:** `/patient/activate` missing from `publicPaths` in `frontend/middleware.ts`.
   - **F2:** `frontend/components/hms/patient-registration-panel.tsx` called `/api/v1/gmail/status` instead of `/api/v1/integrations/gmail/status`.

---

## 2. Root-Cause Analysis

### A. Gemini Extraction (`backend/app/services/ai_extractor.py`)
- Live diagnostic against `GEMINI_API_KEY` (length `53`, valid) and `GEMINI_MODEL=gemini-3.5-flash-lite` (confirmed available via `client.models.list()`) proved the API key and model **are valid**.
- When tested live with `response_schema=AIExtractionPayload`, attempt 1 encountered a **transient `503 UNAVAILABLE` spike** from Gemini (`"This model is currently experiencing high demand"`).
- In the existing `ai_extractor.py`:
  1. It retried **immediately with zero backoff** (only 2 attempts back-to-back, hitting the same `503` spike).
  2. It **swallowed every exception silently** with zero structured logging (`logger.warning`), making diagnosis impossible.
  3. It used `response_schema=AIExtractionPayload` instead of `response_json_schema=AIExtractionPayload.model_json_schema()` (which succeeded cleanly on live `gemini-3.5-flash-lite` with `google-genai 3.12.0`).
  4. It did not verify verbatim `snippet` presence or clamp out-of-bounds `page` numbers against extracted PDF text.

### B. F1 — `/patient/activate` Middleware Redirect
- **Confirmed still broken** at `frontend/middleware.ts:14`: `publicPaths` for `/patient` only listed `["/patient/login", "/patient/signup", "/patient/forgot-password"]`. Unauthenticated patients clicking their emailed activation link were redirected to `/patient/login?next=/patient/activate`.

### C. F2 — Gmail Status Endpoint Mismatch
- **Confirmed still broken** at `frontend/components/hms/patient-registration-panel.tsx:55`: called `apiFetch<GmailStatus>("/api/v1/gmail/status")`, while `backend/app/main.py:157` mounts `gmail_router` at **`/api/v1/integrations/gmail`**.

---

## 3. Exact Files Modified & Added

### Modified (Minimal, Targeted Fixes)
1. **`backend/app/services/ai_extractor.py`**:
   - Added `_redact_secret()` (strips `AIza...`, `AQ....`, `sb_secret_...`, `Bearer ...` from logs/errors).
   - Added `_classify_extraction_error()` returning `(category, retryable, http_status)` for `GEMINI_AUTH_ERROR`, `GEMINI_MODEL_UNAVAILABLE`, `GEMINI_RATE_LIMITED`, `GEMINI_SERVICE_UNAVAILABLE`, `GEMINI_TIMEOUT`, `GEMINI_RESPONSE_INVALID`, `GEMINI_INVALID_REQUEST`.
   - Added `_ground_evidence_fields()` validating `page` bounds `[1, len(pages)]`, fixing off-by-one page attribution if a verbatim snippet is found on another page, marking missing/unmatched snippets as `ambiguous`, and always forcing `confirmed=False`.
   - Upgraded `run_gemini_extraction()` to 3 attempts with jittered exponential backoff (`0.8s`, `1.6s`) on retryable errors only, `response_json_schema=AIExtractionPayload.model_json_schema()`, explicit `page`/`snippet` prompt requirement, and structured redacted logging.
   - Preserved `allow_demo_fallback` and honest `SIMULATED AI OUTPUT — DEMO MODE` label untouched.
2. **`frontend/middleware.ts`**:
   - **F1 fix:** Added `"/patient/activate"` to `/patient` `publicPaths` only (all other patient routes remain protected).
3. **`frontend/components/hms/patient-registration-panel.tsx`**:
   - **F2 fix:** Changed `"/api/v1/gmail/status"` to `"/api/v1/integrations/gmail/status"`.
4. **`frontend/app/app/documents/[documentId]/review/page.tsx`**:
   - Increased re-extract `timeoutMs` from `45000` to `60000` so backend retry backoff completes cleanly.
   - Added an explicit emerald **`LIVE AI EXTRACTION`** banner when `ext && !ext.is_mock` (showing `ext.model_used`), while preserving the amber **`SIMULATED AI OUTPUT — DEMO MODE`** banner whenever `ext.is_mock === true`.

### Added
5. **`backend/tests/test_gemini_and_demo_reliability.py`**:
   - 6 mocked unit tests (secret redaction, error classification, evidence grounding, missing key behavior, 503 retry recovery, invalid JSON fallback) + 1 gated **real live Gemini integration test** (`RUN_LIVE_GEMINI=1`).
6. **`docs/demo/WardRelay_Live_Demo_Runbook.md`** — Recording-ready live browser runbook.
7. **`docs/WardRelay_Regression_Test_Report.md`** — Baseline vs final test evidence.

### Unchanged
- Zero database migrations, zero table changes, zero dependency upgrades, zero auth/RBAC weakening, zero changes to `supabase/`.

---

## 4. Security Impact
- **Positive:** Redacted error logging prevents accidental API key or token leakage. Evidence grounding forces `confirmed=False` and prevents fabricated citations. F1 only exposes the activation page itself (already designed for unauthenticated entry + server-side verification code check). F2 fixes a broken 404 call to an authenticated endpoint without altering permissions.

---

## 5. Remaining Limitations & Manual Actions
- **Deploy branch `fix/wardrelay-live-demo-reliability`** (push & let Render/Vercel deploy) to update `wardrelay.onrender.com` and `wardrelay.vercel.app`.
- **Render env check:** Confirm `GEMINI_API_KEY` and `GEMINI_MODEL=gemini-3.5-flash-lite` (or another available model from `client.models.list()`) are set in Render's environment dashboard (this session has no Render dashboard access to inspect live Render env values directly).
- **Known product boundaries:** Text-layer PDFs only (no OCR for scanned images); simulated invoice payments (no live payment gateway).
