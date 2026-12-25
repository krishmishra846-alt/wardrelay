# WardRelay AI — Regression Test & Verification Report

**Branch:** `fix/wardrelay-live-demo-reliability`  
**Date:** `2026-12-25`

---

## 1. Baseline vs Final Test Results

| Check | Command | Baseline | Final | Notes |
|---|---|---:|---:|---|
| **Backend full unit/API suite** | `cd backend; uv run pytest -q` | `68 passed` (`9.65s`) | **`74 passed, 1 skipped` (`6.48s`)** | Existing 68 tests + 6 new mocked unit tests (`1` live Gemini test gated by `RUN_LIVE_GEMINI=1`) |
| **Real LIVE Gemini integration test** | `RUN_LIVE_GEMINI=1 uv run pytest -v tests/test_gemini_and_demo_reliability.py` | Not present | **`7 passed in 3.33s` (incl. `test_live_gemini_real_extraction PASSED`)** | Real unmocked call to `gemini-3.5-flash-lite` succeeded with valid Pydantic schema, page bounds, and `confirmed=False` |
| **Frontend TypeScript** | `cd frontend; npx tsc --noEmit` | `0 errors` | **`0 errors`** | Verified clean before and after F1/F2/review edits |
| **Frontend ESLint** | `cd frontend; npm run lint` | `0 errors, 6 warnings` | **`0 errors, 6 warnings`** | Pre-existing 6 unused-var/navigation warnings unchanged |

---

## 2. Tests Added (`backend/tests/test_gemini_and_demo_reliability.py`)

### Mocked Unit Tests (Run by Default)
1. `test_secret_redaction_strips_api_keys_and_tokens` — verifies `AQ....`, `AIza...`, and `Bearer ...` are redacted.
2. `test_error_classification_categories` — verifies `401` (`GEMINI_AUTH_ERROR`, non-retryable), `404` (`GEMINI_MODEL_UNAVAILABLE`, non-retryable), `429` (`GEMINI_RATE_LIMITED`, retryable), `503` (`GEMINI_SERVICE_UNAVAILABLE`, retryable), and timeout (`GEMINI_TIMEOUT`, retryable).
3. `test_evidence_grounding_fixes_page_and_flags_unmatched_snippet` — verifies out-of-bounds page clamping, off-by-one page attribution fix, unmatched snippet flagged `ambiguous`, and `confirmed` forced `False`.
4. `test_missing_api_key_raises_in_real_mode_and_falls_back_in_demo_mode` — verifies fail-closed `AIConfigurationError` in production mode and honest `SIMULATED` fallback in demo mode.
5. `test_mocked_gemini_retries_503_and_succeeds` — verifies transient `503` triggers jittered backoff retry and succeeds on attempt 2.
6. `test_mocked_gemini_invalid_json_falls_back_honestly_in_demo_mode` — verifies malformed JSON never crashes or mislabels output as live Gemini.

### Real Live Provider Test (Gated by `RUN_LIVE_GEMINI=1`)
7. `test_live_gemini_real_extraction` — **REAL, UNMOCKED** request to configured `GEMINI_MODEL` (`gemini-3.5-flash-lite`) with synthetic 2-page nursing clearance document. **PASSED.**

---

## 3. F1 & F2 Verification

| ID | Issue | Status | Evidence |
|---|---|---|---|
| **F1** | `/patient/activate` missing from `frontend/middleware.ts` `publicPaths` | **Fixed locally** | Added `"/patient/activate"` strictly inside `/patient` `publicPaths`. All other `/patient/*` routes stay auth-protected. |
| **F2** | `patient-registration-panel.tsx` called `/api/v1/gmail/status` | **Fixed locally** | Changed to canonical `"/api/v1/integrations/gmail/status"` matching `app.include_router(gmail_router, prefix="/api/v1/integrations/gmail")` in `backend/app/main.py:157`. |

---

## 4. Local vs Deployed Status
- **Local (`fix/wardrelay-live-demo-reliability`):** All fixes applied, real live Gemini extraction verified (`PASSED`).
- **Deployed (`wardrelay.vercel.app` / `wardrelay.onrender.com`):** **Not yet deployed** from this branch. Prior deployed `main` (`5d357e6`) still runs the old `ai_extractor.py`, `middleware.ts`, and `patient-registration-panel.tsx` until this branch is pushed and deployed.
