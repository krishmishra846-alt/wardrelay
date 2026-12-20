import json
from typing import List, Optional, Tuple
from app.core.config import get_settings
from app.models.schemas import (
    AIExtractionPayload,
    CaseChecklistItem,
    DischargeCase,
)

CLINICAL_REFUSAL_KEYWORDS = (
    "diagnos",
    "prescrib",
    "medication",
    "dosage",
    "dose",
    "treatment",
    "fit for discharge",
    "medically fit",
    "authorize discharge",
    "clinical risk",
    "prognosis",
    "lab result",
    "antibiotic",
    "insulin",
)


class AIConfigurationError(RuntimeError):
    pass


def run_gemini_extraction(
    filename: str,
    case_code: str,
    pages: List[dict],
) -> Tuple[AIExtractionPayload, str]:
    """Run structured extraction via google-genai. Never fabricates mock output."""
    settings = get_settings()
    if not settings.gemini_configured:
        raise AIConfigurationError(
            "AI extraction is not configured. Contact your workspace administrator."
        )

    from google import genai
    from google.genai import types

    client = genai.Client(api_key=settings.gemini_api_key)
    trimmed_pages = [
        {"page": p["page"], "text": p["text"][:3500]}
        for p in pages[:6]
    ]
    system_instruction = (
        "You are an administrative document metadata extractor for a hospital discharge-readiness workflow. "
        "Extract ONLY administrative metadata: document_type (from the allowed enum), case_reference, "
        "document_date, facility_name (only if explicitly present), signature_marker (present/absent/unclear), "
        "and fields with confidence (0.0-1.0), page (1-indexed), and short verbatim snippet from the text. "
        "Do NOT diagnose, prescribe, assess clinical risk, or recommend treatment. "
        "Do NOT invent or infer missing values; return null if absent."
    )
    prompt = (
        f"Filename: {filename}\nExpected Case Reference Context: {case_code}\n\n"
        f"Pages JSON:\n{json.dumps(trimmed_pages, ensure_ascii=False)}"
    )

    last_error: Optional[Exception] = None
    for _attempt in range(2):
        try:
            response = client.models.generate_content(
                model=settings.gemini_model,
                contents=prompt,
                config=types.GenerateContentConfig(
                    system_instruction=system_instruction,
                    response_mime_type="application/json",
                    response_schema=AIExtractionPayload,
                    temperature=0.1,
                ),
            )
            raw_text = response.text or ""
            parsed = AIExtractionPayload.model_validate_json(raw_text)
            return parsed, settings.gemini_model
        except Exception as exc:
            last_error = exc

    raise RuntimeError(f"Gemini structured extraction failed after retry: {last_error}")


def run_ai_assist(
    prompt: str,
    case: Optional[DischargeCase],
    checklist_items: List[CaseChecklistItem],
) -> dict:
    """Contextual administrative summary for the AI Copilot drawer."""
    lowered = prompt.lower()
    if any(kw in lowered for kw in CLINICAL_REFUSAL_KEYWORDS):
        return {
            "reply": (
                "I cannot diagnose, prescribe, assess clinical risk, recommend treatment, "
                "or determine whether a patient is medically fit for discharge. "
                "WardRelay AI only assists with administrative document metadata, checklist blockers, "
                "and task ownership."
            ),
            "refused": True,
            "configured": True,
            "model_used": "policy-guardrail",
        }

    settings = get_settings()
    if not settings.gemini_configured:
        return {
            "reply": "AI Copilot is not configured. Contact your workspace administrator.",
            "refused": False,
            "configured": False,
            "model_used": "unconfigured",
        }

    if case is None:
        return {
            "reply": "Select or open a discharge case first so I can summarize its administrative blockers and supporting evidence.",
            "refused": False,
            "configured": True,
            "model_used": settings.gemini_model,
        }

    from google import genai
    from google.genai import types

    client = genai.Client(api_key=settings.gemini_api_key)
    summary_context = {
        "case_code": case.case_code,
        "status": case.status.value,
        "ward": case.ward,
        "bed": case.bed,
        "checklist": [
            {
                "title": item.title,
                "department": item.owner_department.value,
                "status": item.status.value,
                "evidence": item.evidence_label,
                "page": item.evidence_page,
                "blocker_reason": item.blocker_reason,
            }
            for item in checklist_items
        ],
    }
    resp = client.models.generate_content(
        model=settings.gemini_model,
        contents=f"User question: {prompt}\n\nCase Administrative Context:\n{json.dumps(summary_context)}",
        config=types.GenerateContentConfig(
            system_instruction=(
                "You are WardRelay Copilot, an administrative discharge-readiness assistant. "
                "Only summarize administrative blockers, checklist status, and supporting document evidence. "
                "Never give medical advice, clinical risk assessments, or discharge authorization."
            ),
            temperature=0.2,
        ),
    )
    return {
        "reply": resp.text or "No administrative summary generated.",
        "refused": False,
        "configured": True,
        "model_used": settings.gemini_model,
    }
