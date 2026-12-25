import json
import re
from typing import List, Optional, Tuple
from app.core.config import get_settings
from app.models.schemas import (
    AIExtractionPayload,
    CaseChecklistItem,
    CaseDocument,
    DischargeCase,
    DocumentExtraction,
    DocumentProcessingStatus,
    DocumentType,
    ExtractedField,
    SignatureMarker,
    TaskItem,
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
    if any(k in combined for k in ("investigation", "pathology", "radiology", "lab report", "diagnostic")):
        return DocumentType.investigation_report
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


def run_demo_fallback_extraction(
    filename: str,
    case_code: str,
    pages: List[dict],
) -> Tuple[AIExtractionPayload, str]:
    """Deterministic fallback ONLY for validated Judge Demo sessions when Gemini is unavailable."""
    full_text = "\n".join(p.get("text", "") for p in pages)
    doc_type = _detect_type_from_text_or_name(filename, full_text)
    case_page, case_ref, case_snip = _find_snippet(pages, r"Case(?:\s*Reference|\s*ID)?:\s*([A-Z0-9-]+)")
    date_page, doc_date, date_snip = _find_snippet(pages, r"Date:\s*([0-9]{1,2}\s+[A-Za-z]{3,9}\s+[0-9]{4}|[0-9]{4}-[0-9]{2}-[0-9]{2})")
    sig_page, sig_text, sig_snip = _find_snippet(pages, r"Signature:\s*(.+)")

    sig_marker = SignatureMarker.unclear
    sig_conf = 0.54
    sig_val = "Unclear - review"
    if sig_text and ("verified" in sig_text.lower() or "signed" in sig_text.lower()):
        sig_marker = SignatureMarker.present
        sig_conf = 0.91
        sig_val = sig_text

    fields = [
        ExtractedField(
            key="document_type",
            label="Document type",
            value=doc_type.value.replace("_", " ").title(),
            confidence=0.95,
            confidence_source="heuristic",
            extraction_status="extracted" if doc_type != DocumentType.other else "ambiguous",
            page=1,
            snippet=(pages[0]["text"][:140] if pages and pages[0].get("text") else f"Filename: {filename}"),
            confirmed=False,
        ),
        ExtractedField(
            key="case_reference",
            label="Case reference",
            value=case_ref or None,
            confidence=0.91 if case_snip else 0.35,
            confidence_source="heuristic",
            extraction_status="extracted" if case_ref else "missing",
            page=case_page,
            snippet=case_snip,
            confirmed=False,
        ),
        ExtractedField(
            key="document_date",
            label="Document date",
            value=doc_date or None,
            confidence=0.88 if date_snip else 0.35,
            confidence_source="heuristic",
            extraction_status="extracted" if doc_date else "missing",
            page=date_page,
            snippet=date_snip,
            confirmed=False,
        ),
        ExtractedField(
            key="signature_detected",
            label="Signature detected",
            value=sig_val if sig_snip else None,
            confidence=sig_conf if sig_snip else 0.35,
            confidence_source="heuristic",
            extraction_status=("ambiguous" if sig_marker == SignatureMarker.unclear else "extracted") if sig_snip else "missing",
            page=sig_page,
            snippet=sig_snip,
            confirmed=False,
        ),
    ]
    return (
        AIExtractionPayload(
            document_type=doc_type,
            case_reference=case_ref,
            document_date=doc_date,
            facility_name="Northside General (Demo)",
            signature_marker=sig_marker,
            fields=fields,
        ),
        "SIMULATED AI OUTPUT — DEMO MODE",
    )


def run_gemini_extraction(
    filename: str,
    case_code: str,
    pages: List[dict],
    allow_demo_fallback: bool = False,
) -> Tuple[AIExtractionPayload, str, bool]:
    """Run structured extraction via google-genai.

    Only uses demo fallback if `allow_demo_fallback=True` (validated demo session) AND Gemini fails/is unconfigured.
    Returns (payload, model_used, is_mock).
    """
    settings = get_settings()
    if not settings.gemini_configured:
        if allow_demo_fallback:
            p, m = run_demo_fallback_extraction(filename, case_code, pages)
            return p, m, True
        raise AIConfigurationError(
            "AI extraction is not configured. Contact your workspace administrator."
        )

    from google import genai
    from google.genai import types

    client = genai.Client(
        api_key=settings.clean_gemini_api_key,
        http_options=types.HttpOptions(timeout=25000),
    )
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
                model=settings.clean_gemini_model,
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
            for f in parsed.fields:
                f.confidence_source = "model_reported"
                if not f.value or not str(f.value).strip():
                    f.extraction_status = "missing"
                elif f.confidence < 0.7:
                    f.extraction_status = "ambiguous"
                else:
                    f.extraction_status = "extracted"
            return parsed, settings.clean_gemini_model, False
        except Exception as exc:
            last_error = exc

    if allow_demo_fallback:
        p, m = run_demo_fallback_extraction(filename, case_code, pages)
        return p, m, True
    raise RuntimeError(f"Gemini structured extraction failed after retry: {last_error}")


def compute_document_warnings(
    doc: CaseDocument,
    case: Optional[DischargeCase],
    extraction: Optional[DocumentExtraction],
    sibling_docs: List[CaseDocument],
) -> List[dict]:
    """Detect missing fields, conflicting references, duplicates, and unreadable text."""
    warnings: List[dict] = []

    if doc.is_duplicate:
        warnings.append(
            {
                "code": "duplicate_hash",
                "severity": "warning",
                "title": "Exact duplicate file detected",
                "detail": f"Content SHA-256 matches '{doc.duplicate_of_filename or 'an existing file'}'. Verify whether this upload is redundant.",
            }
        )
    else:
        similar = [
            d
            for d in sibling_docs
            if d.id != doc.id
            and d.filename.lower() == doc.filename.lower()
            and d.file_hash != doc.file_hash
        ]
        if similar:
            warnings.append(
                {
                    "code": "similar_filename",
                    "severity": "warning",
                    "title": "Same filename with different content",
                    "detail": f"Another file named '{doc.filename}' exists with a different hash; kept separate for manual review.",
                }
            )

    if doc.processing_status == DocumentProcessingStatus.manual_review_required:
        warnings.append(
            {
                "code": "manual_review_required",
                "severity": "warning",
                "title": "Scanned or low-text document",
                "detail": "Little or no machine-readable text was extracted. Inspect the original preview and enter/confirm fields manually.",
            }
        )
    elif doc.processing_status == DocumentProcessingStatus.extraction_failed:
        warnings.append(
            {
                "code": "extraction_failed",
                "severity": "critical",
                "title": "AI extraction failed",
                "detail": doc.extraction_error or "Extraction did not complete. Retry extraction or review manually.",
            }
        )

    if extraction:
        if extraction.document_type == DocumentType.other:
            warnings.append(
                {
                    "code": "uncertain_classification",
                    "severity": "warning",
                    "title": "Document category needs confirmation",
                    "detail": "Classified as 'Other'. Select the appropriate administrative category if known.",
                }
            )

        if case and extraction.case_reference:
            norm_ext = re.sub(r"[^A-Z0-9]", "", extraction.case_reference.upper())
            norm_case = re.sub(r"[^A-Z0-9]", "", case.case_code.upper())
            if norm_ext and norm_case and norm_ext != norm_case:
                warnings.append(
                    {
                        "code": "conflicting_case_reference",
                        "severity": "critical",
                        "title": "Conflicting case reference",
                        "detail": f"Document mentions '{extraction.case_reference}', which does not match case '{case.case_code}'.",
                    }
                )

        if not extraction.case_reference:
            warnings.append(
                {
                    "code": "missing_case_reference",
                    "severity": "warning",
                    "title": "Case reference not found",
                    "detail": "No case reference was matched in the text; verify against the original document.",
                }
            )

        if not extraction.document_date:
            warnings.append(
                {
                    "code": "missing_document_date",
                    "severity": "warning",
                    "title": "Document date not found",
                    "detail": "No document date was extracted; verify visually before confirming.",
                }
            )

        low_fields = [f.label for f in extraction.fields if f.confidence < 0.7]
        if low_fields:
            warnings.append(
                {
                    "code": "low_confidence",
                    "severity": "warning",
                    "title": "Low-confidence extraction",
                    "detail": f"Review carefully: {', '.join(low_fields)}.",
                }
            )

        if extraction.signature_marker in (SignatureMarker.unclear, SignatureMarker.absent):
            warnings.append(
                {
                    "code": "signature_check",
                    "severity": "info",
                    "title": "Signature marker unclear or absent",
                    "detail": "Verify signature visually in preview. Missing signature metadata does not invalidate the document automatically.",
                }
            )

    return warnings


def run_ai_assist(
    prompt: str,
    case: Optional[DischargeCase],
    checklist_items: List[CaseChecklistItem],
    allow_demo_fallback: bool = False,
    tasks: Optional[List[TaskItem]] = None,
    documents: Optional[List[CaseDocument]] = None,
    readiness_explanation: Optional[str] = None,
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
            "references": [],
            "model_used": "policy-guardrail",
        }

    case_tasks = tasks or []
    case_docs = documents or []
    references: List[dict] = []
    if case is not None:
        references.append({"label": f"{case.case_code} Readiness", "href": f"/app/cases/{case.case_code}/readiness"})
        for d in case_docs[:3]:
            references.append({"label": d.filename, "href": f"/app/documents/{d.id}/review"})
        if case_tasks:
            references.append({"label": f"Open Tasks ({len([t for t in case_tasks if t.status.value != 'done'])})", "href": "/app/tasks"})

    open_tasks = [t for t in case_tasks if t.status.value != "done"]
    overdue_tasks = [t for t in open_tasks if t.overdue]
    unverified_docs = [d for d in case_docs if d.processing_status.value != "reviewed"]
    pending_items = [i for i in checklist_items if i.status.value != "confirmed"]

    def _demo_fallback_response() -> dict:
        confirmed = [i for i in checklist_items if i.status.value == "confirmed"]
        lines = [
            f"SIMULATED AI OUTPUT — DEMO MODE ({case.case_code}, {case.ward} / {case.bed}):",
            f"• Status: {case.status.value.replace('_', ' ').title()} ({len(confirmed)}/{len(checklist_items)} confirmed)",
        ]
        if readiness_explanation:
            lines.append(f"• Readiness Engine: {readiness_explanation}")
        if overdue_tasks:
            lines.append(f"• Overdue Tasks ({len(overdue_tasks)}): {', '.join(t.title for t in overdue_tasks[:3])}")
        if unverified_docs:
            lines.append(f"• Documents Awaiting Review ({len(unverified_docs)}): {', '.join(d.filename for d in unverified_docs[:3])}")
        for item in pending_items[:4]:
            lines.append(f"• Pending: {item.title} [{item.owner_department.value}] ({item.status.value})")
        return {
            "reply": "\n".join(lines),
            "refused": False,
            "configured": True,
            "is_mock": True,
            "references": references,
            "model_used": "SIMULATED AI OUTPUT — DEMO MODE",
        }

    settings = get_settings()
    if not settings.gemini_configured:
        if allow_demo_fallback and case is not None:
            return _demo_fallback_response()
        return {
            "reply": "AI Copilot is not configured. Contact your workspace administrator.",
            "refused": False,
            "configured": False,
            "is_mock": False,
            "references": references,
            "model_used": "unconfigured",
        }

    if case is None:
        return {
            "reply": "Select or open a discharge case first so I can summarize its administrative blockers, open tasks, and supporting evidence.",
            "refused": False,
            "configured": True,
            "references": [],
            "model_used": settings.clean_gemini_model,
        }

    from google import genai
    from google.genai import types

    client = genai.Client(
        api_key=settings.clean_gemini_api_key,
        http_options=types.HttpOptions(timeout=25000),
    )
    summary_context = {
        "case_code": case.case_code,
        "status": case.status.value,
        "ward": case.ward,
        "bed": case.bed,
        "readiness_explanation": readiness_explanation,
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
        "open_tasks": [
            {
                "title": t.title,
                "department": t.department.value,
                "status": t.status.value,
                "priority": t.priority.value,
                "overdue": t.overdue,
                "owner": t.assigned_to_name,
            }
            for t in open_tasks
        ],
        "documents": [
            {
                "filename": d.filename,
                "detected_type": d.detected_type.value if d.detected_type else None,
                "processing_status": d.processing_status.value,
            }
            for d in case_docs
        ],
    }
    try:
        resp = client.models.generate_content(
            model=settings.clean_gemini_model,
            contents=f"User question: {prompt}\n\nCase Administrative Context:\n{json.dumps(summary_context)}",
            config=types.GenerateContentConfig(
                system_instruction=(
                    "You are WardRelay Copilot, an administrative discharge-readiness assistant. "
                    "Ground your answer strictly in the provided persisted case facts (checklist items, open/overdue tasks, documents, and readiness explanation). "
                    "Clearly state what is persisted fact vs recommended administrative next step. "
                    "Never invent missing records, never give medical advice or clinical risk assessments, and never authorize discharge."
                ),
                temperature=0.2,
            ),
        )
        return {
            "reply": resp.text or "No administrative summary generated.",
            "refused": False,
            "configured": True,
            "references": references,
            "model_used": settings.clean_gemini_model,
        }
    except Exception:
        if allow_demo_fallback:
            return _demo_fallback_response()
        raise
