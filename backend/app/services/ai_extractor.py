import json
import re
from typing import List, Optional, Tuple
from app.core.config import get_settings
from app.models.schemas import (
    AIExtractionPayload,
    CaseChecklistItem,
    DischargeCase,
    DocumentType,
    ExtractedField,
    SignatureMarker,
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


def _detect_type_from_text_or_name(filename: str, text: str) -> DocumentType:
    combined = f"{filename} {text}".lower()
    if "admission" in combined:
        return DocumentType.admission_record
    if "discharge_summary" in combined or "discharge summary" in combined:
        return DocumentType.discharge_summary
    if "nursing" in combined:
        return DocumentType.nursing_clearance
    if "pharmacy" in combined:
        return DocumentType.pharmacy_clearance
    if "billing" in combined or "settlement" in combined:
        return DocumentType.billing_clearance
    return DocumentType.other


def _find_snippet(pages: List[dict], pattern: str) -> Tuple[int, Optional[str], Optional[str]]:
    regex = re.compile(pattern, re.IGNORECASE)
    for p in pages:
        for line in p.get("text", "").splitlines():
            m = regex.search(line)
            if m:
                val = m.group(1).strip() if m.groups() else m.group(0).strip()
                return p["page"], val, line.strip()[:180]
    return 1, None, None


def run_deterministic_mock_extraction(
    filename: str,
    case_code: str,
    pages: List[dict],
) -> Tuple[AIExtractionPayload, str]:
    """Deterministic fixture extraction for DEMO_MODE / MOCK_AI.

    Never claims to be Gemini; always flagged as is_mock=True.
    """
    full_text = "\n".join(p.get("text", "") for p in pages)
    doc_type = _detect_type_from_text_or_name(filename, full_text)

    case_page, case_ref, case_snip = _find_snippet(pages, r"Case(?:\s*Reference|\s*ID)?:\s*([A-Z0-9-]+)")
    if not case_ref:
        case_ref = case_code
        case_snip = f"Matched workspace case context {case_code}" if not full_text else None

    date_page, doc_date, date_snip = _find_snippet(pages, r"Date:\s*([0-9]{1,2}\s+[A-Za-z]{3,9}\s+[0-9]{4}|[0-9]{4}-[0-9]{2}-[0-9]{2})")
    if not doc_date:
        doc_date = "22 Dec 2026"
        date_snip = date_snip or "Date field not explicitly matched; demo fixture default shown for review."

    fac_page, facility, fac_snip = _find_snippet(pages, r"Facility:\s*(.+)")
    if not facility and "northside" in full_text.lower():
        facility = "Northside General"
        fac_snip = "NORTHSIDE GENERAL — SYNTHETIC DEMO DOCUMENT"

    sig_page, sig_text, sig_snip = _find_snippet(pages, r"Signature:\s*(.+)")
    sig_marker = SignatureMarker.unclear
    sig_conf = 0.54
    sig_value = "Unclear - review"
    if sig_text:
        lowered = sig_text.lower()
        if "verified" in lowered or "signed" in lowered or "present" in lowered:
            sig_marker = SignatureMarker.present
            sig_conf = 0.91
            sig_value = sig_text
        elif "missing" in lowered or "absent" in lowered or "pending" in lowered:
            sig_marker = SignatureMarker.absent
            sig_conf = 0.87
            sig_value = sig_text
        else:
            sig_marker = SignatureMarker.unclear
            sig_conf = 0.54
            sig_value = sig_text

    # Make nursing_clearance_demo intentionally have low-confidence signature if not verified
    if doc_type == DocumentType.nursing_clearance and sig_marker != SignatureMarker.present:
        sig_marker = SignatureMarker.unclear
        sig_conf = 0.54
        sig_value = "Unclear - review"
        sig_snip = sig_snip or "Evidence: Demo signature block (awaiting supervisor check)"

    fields = [
        ExtractedField(
            key="document_type",
            label="Document type",
            value=doc_type.value.replace("_", " ").title(),
            confidence=0.96,
            page=1,
            snippet=(pages[0]["text"][:140] if pages and pages[0].get("text") else f"Filename: {filename}"),
            confirmed=False,
        ),
        ExtractedField(
            key="case_reference",
            label="Case reference",
            value=case_ref,
            confidence=0.92 if case_snip else 0.62,
            page=case_page,
            snippet=case_snip,
            confirmed=False,
        ),
        ExtractedField(
            key="document_date",
            label="Document date",
            value=doc_date,
            confidence=0.88 if date_snip else 0.58,
            page=date_page,
            snippet=date_snip,
            confirmed=False,
        ),
        ExtractedField(
            key="signature_detected",
            label="Signature detected",
            value=sig_value,
            confidence=sig_conf,
            page=sig_page,
            snippet=sig_snip,
            confirmed=False,
        ),
    ]

    if facility:
        fields.append(
            ExtractedField(
                key="facility_name",
                label="Facility name",
                value=facility,
                confidence=0.93,
                page=fac_page,
                snippet=fac_snip,
                confirmed=False,
            )
        )

    payload = AIExtractionPayload(
        document_type=doc_type,
        case_reference=case_ref,
        document_date=doc_date,
        facility_name=facility,
        signature_marker=sig_marker,
        fields=fields,
    )
    return payload, "demo-deterministic-fixture"


def run_gemini_extraction(
    filename: str,
    case_code: str,
    pages: List[dict],
) -> Tuple[AIExtractionPayload, str, bool]:
    """Run structured extraction via google-genai when configured, else deterministic mock.

    Returns (payload, model_used, is_mock).
    """
    settings = get_settings()
    if settings.mock_ai or not settings.gemini_configured:
        payload, model_used = run_deterministic_mock_extraction(filename, case_code, pages)
        return payload, model_used, True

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
            return parsed, settings.gemini_model, False
        except Exception as exc:
            last_error = exc

    raise RuntimeError(f"Gemini structured extraction failed after retry: {last_error}")


def run_ai_assist(
    prompt: str,
    case: Optional[DischargeCase],
    checklist_items: List[CaseChecklistItem],
) -> dict:
    """Contextual administrative summary for the AI Copilot drawer.

    Refuses clinical/medical questions and never authorizes discharge.
    """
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
            "is_mock": True,
            "model_used": "policy-guardrail",
        }

    settings = get_settings()
    if not settings.mock_ai and settings.gemini_configured and case is not None:
        try:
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
                "is_mock": False,
                "model_used": settings.gemini_model,
            }
        except Exception:
            pass

    # Deterministic mock / demo response
    if case is None:
        return {
            "reply": (
                "Sample AI output (Demo mode): Select or open a discharge case to inspect its "
                "administrative blockers, missing clearances, and source-backed evidence snippets."
            ),
            "refused": False,
            "is_mock": True,
            "model_used": "demo-deterministic-copilot",
        }

    confirmed = [i for i in checklist_items if i.status.value == "confirmed"]
    pending = [i for i in checklist_items if i.status.value != "confirmed"]
    lines = [
        f"Sample AI output (Demo mode) for {case.case_code} ({case.patient_display_name}, {case.ward} / {case.bed}):",
        f"• Current workflow status: {case.status.value.replace('_', ' ').title()}",
        f"• Confirmed requirements: {len(confirmed)} of {len(checklist_items)}",
    ]
    if pending:
        lines.append("• Remaining administrative blockers:")
        for item in pending:
            ev = f" (Evidence: {item.evidence_label}, p.{item.evidence_page})" if item.evidence_label else " (No confirmed evidence)"
            lines.append(f"  - {item.title} [{item.owner_department.value}] -> {item.status.value.replace('_', ' ')}{ev}")
    else:
        lines.append("• All active administrative checklist rules are human-confirmed. Ready for clinician review acknowledgement.")

    return {
        "reply": "\n".join(lines),
        "refused": False,
        "is_mock": True,
        "model_used": "demo-deterministic-copilot",
    }
