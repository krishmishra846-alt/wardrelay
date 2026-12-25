"""Targeted regression tests for Gemini extraction resilience, evidence grounding,
secret redaction, and honest fallback semantics.

Mocked unit tests run by default.
Real Gemini API integration test runs ONLY when RUN_LIVE_GEMINI=1 is set in the environment.
"""
import json
import os
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from app.models.schemas import AIExtractionPayload, DocumentType, ExtractedField, SignatureMarker
from app.services.ai_extractor import (
    AIConfigurationError,
    _classify_extraction_error,
    _ground_evidence_fields,
    _redact_secret,
    run_gemini_extraction,
)


SYNTHETIC_PAGES = [
    {
        "page": 1,
        "text": (
            "SYNTHETIC DEMO DATA — NOT FOR CLINICAL USE\n"
            "Northside General (Demo)\n"
            "Nursing Clearance Form (Synthetic)\n"
            "Case Reference: WR-TEST-901\n"
            "Date: 24 Dec 2026\n"
        ),
    },
    {
        "page": 2,
        "text": (
            "SYNTHETIC DEMO DATA — NOT FOR CLINICAL USE\n"
            "Administrative Verification Block\n"
            "Signature: Verified - Demo Nursing Lead\n"
        ),
    },
]


def _valid_gemini_json() -> str:
    return json.dumps(
        {
            "document_type": "nursing_clearance",
            "case_reference": "WR-TEST-901",
            "document_date": "24 Dec 2026",
            "facility_name": "Northside General (Demo)",
            "signature_marker": "present",
            "fields": [
                {
                    "key": "case_reference",
                    "label": "Case Reference",
                    "value": "WR-TEST-901",
                    "confidence": 0.96,
                    "page": 1,
                    "snippet": "Case Reference: WR-TEST-901",
                },
                {
                    "key": "signature_detected",
                    "label": "Signature Detected",
                    "value": "Verified - Demo Nursing Lead",
                    "confidence": 0.92,
                    "page": 2,
                    "snippet": "Signature: Verified - Demo Nursing Lead",
                },
            ],
        }
    )


def test_secret_redaction_strips_api_keys_and_tokens():
    sample = "Failed calling key=AQ.Ab8RN6K4u_FAKE1234567890 token=Bearer eyJhbGciOiJIUzI1NiJ9.abc"
    cleaned = _redact_secret(sample)
    assert "AQ.Ab8RN6K4u_FAKE1234567890" not in cleaned
    assert "eyJhbGciOiJIUzI1NiJ9" not in cleaned
    assert "[REDACTED]" in cleaned


def test_error_classification_categories():
    class FakeErr(Exception):
        def __init__(self, msg, code=None):
            super().__init__(msg)
            self.code = code

    assert _classify_extraction_error(FakeErr("API key invalid", 401)) == ("GEMINI_AUTH_ERROR", False, 401)
    assert _classify_extraction_error(FakeErr("model not found", 404)) == ("GEMINI_MODEL_UNAVAILABLE", False, 404)
    assert _classify_extraction_error(FakeErr("RESOURCE_EXHAUSTED quota", 429)) == ("GEMINI_RATE_LIMITED", True, 429)
    assert _classify_extraction_error(FakeErr("503 UNAVAILABLE", 503)) == ("GEMINI_SERVICE_UNAVAILABLE", True, 503)
    assert _classify_extraction_error(FakeErr("Request timed out")) == ("GEMINI_TIMEOUT", True, None)


def test_evidence_grounding_fixes_page_and_flags_unmatched_snippet():
    payload = AIExtractionPayload(
        document_type=DocumentType.nursing_clearance,
        fields=[
            ExtractedField(
                key="sig_shifted",
                label="Signature",
                value="Verified",
                confidence=0.95,
                page=1,  # Wrong page; snippet is actually on page 2
                snippet="Signature: Verified - Demo Nursing Lead",
                confirmed=True,  # Must be forced False by grounding
            ),
            ExtractedField(
                key="invented",
                label="Invented Field",
                value="Ghost Value",
                confidence=0.99,
                page=99,  # Out of bounds
                snippet="Text that does not exist anywhere",
                confirmed=True,
            ),
        ],
    )
    _ground_evidence_fields(payload, SYNTHETIC_PAGES)
    assert payload.fields[0].page == 2
    assert payload.fields[0].extraction_status == "extracted"
    assert payload.fields[0].confirmed is False
    assert payload.fields[1].page == 1
    assert payload.fields[1].extraction_status == "ambiguous"
    assert payload.fields[1].confirmed is False


def test_missing_api_key_raises_in_real_mode_and_falls_back_in_demo_mode():
    unconfigured = SimpleNamespace(gemini_configured=False, clean_gemini_api_key="", clean_gemini_model="")
    with patch("app.services.ai_extractor.get_settings", return_value=unconfigured):
        with pytest.raises(AIConfigurationError):
            run_gemini_extraction("doc.pdf", "WR-TEST-901", SYNTHETIC_PAGES, allow_demo_fallback=False)

        payload, model_used, is_mock = run_gemini_extraction(
            "nursing_clearance_demo.pdf", "WR-TEST-901", SYNTHETIC_PAGES, allow_demo_fallback=True
        )
        assert is_mock is True
        assert "SIMULATED" in model_used
        assert payload.document_type == DocumentType.nursing_clearance


def test_mocked_gemini_retries_503_and_succeeds():
    """MOCKED unit test: proves transient 503 retries with backoff and returns genuine schema."""
    fake_settings = SimpleNamespace(
        gemini_configured=True,
        clean_gemini_api_key="AIzaFakeKeyForUnitTest000000",
        clean_gemini_model="gemini-3.5-flash-lite",
    )

    class Temp503(Exception):
        code = 503

    mock_client = MagicMock()
    mock_client.models.generate_content.side_effect = [
        Temp503("503 UNAVAILABLE"),
        SimpleNamespace(text=_valid_gemini_json()),
    ]
    with (
        patch("app.services.ai_extractor.get_settings", return_value=fake_settings),
        patch("app.services.ai_extractor.time.sleep") as mock_sleep,
        patch("google.genai.Client", return_value=mock_client),
    ):
        payload, model_used, is_mock = run_gemini_extraction(
            "nursing_clearance_demo.pdf", "WR-TEST-901", SYNTHETIC_PAGES, allow_demo_fallback=True
        )
        assert is_mock is False
        assert model_used == "gemini-3.5-flash-lite"
        assert payload.case_reference == "WR-TEST-901"
        assert payload.signature_marker == SignatureMarker.present
        assert mock_client.models.generate_content.call_count == 2
        assert mock_sleep.call_count == 1
        assert all(not f.confirmed for f in payload.fields)


def test_mocked_gemini_invalid_json_falls_back_honestly_in_demo_mode():
    fake_settings = SimpleNamespace(
        gemini_configured=True,
        clean_gemini_api_key="AIzaFakeKeyForUnitTest000000",
        clean_gemini_model="gemini-3.5-flash-lite",
    )
    mock_client = MagicMock()
    mock_client.models.generate_content.return_value = SimpleNamespace(text="{not-valid-json")
    with (
        patch("app.services.ai_extractor.get_settings", return_value=fake_settings),
        patch("app.services.ai_extractor.time.sleep"),
        patch("google.genai.Client", return_value=mock_client),
    ):
        payload, model_used, is_mock = run_gemini_extraction(
            "nursing_clearance_demo.pdf", "WR-TEST-901", SYNTHETIC_PAGES, allow_demo_fallback=True
        )
        assert is_mock is True
        assert "SIMULATED" in model_used
        assert payload.document_type == DocumentType.nursing_clearance


@pytest.mark.skipif(os.getenv("RUN_LIVE_GEMINI") != "1", reason="Live Gemini test gated behind RUN_LIVE_GEMINI=1")
def test_live_gemini_real_extraction():
    """REAL live Gemini API integration test (NOT mocked)."""
    payload, model_used, is_mock = run_gemini_extraction(
        "nursing_clearance_demo.pdf", "WR-TEST-901", SYNTHETIC_PAGES, allow_demo_fallback=False
    )
    assert is_mock is False
    assert model_used
    assert payload.document_type == DocumentType.nursing_clearance
    assert payload.case_reference == "WR-TEST-901"
    assert len(payload.fields) >= 2
    assert all(not f.confirmed for f in payload.fields)
    # Every extracted snippet with a value must reference a valid page
    assert all(1 <= f.page <= len(SYNTHETIC_PAGES) for f in payload.fields)
