"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Flag, RefreshCw, Search, ZoomIn, ZoomOut } from "lucide-react";
import { useRole } from "@/components/providers/role-provider";
import {
  Breadcrumbs,
  Card,
  PageHeader,
  SkeletonBlock,
  StatusChip,
} from "@/components/ui/primitives";
import { apiFetch, getDemoToken, getDocumentContentUrl } from "@/lib/api/client";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type {
  CaseDocument,
  DischargeCase,
  DocumentExtraction,
  DocumentWarning,
  ExtractedField,
} from "@/types/wardrelay";

interface DocumentDetailPayload {
  document: CaseDocument;
  extraction: DocumentExtraction | null;
  case: DischargeCase | null;
  warnings?: DocumentWarning[];
}

const DOC_TYPE_OPTIONS = [
  { value: "admission_record", label: "Admission Record" },
  { value: "discharge_summary", label: "Discharge Summary" },
  { value: "nursing_clearance", label: "Nursing Clearance" },
  { value: "pharmacy_clearance", label: "Pharmacy Clearance" },
  { value: "billing_clearance", label: "Billing Clearance" },
  { value: "investigation_report", label: "Investigation Report" },
  { value: "other", label: "Other" },
];

function renderHighlightedText(text: string, snippet: string | null) {
  if (!snippet || !text) return text;
  const idx = text.toLowerCase().indexOf(snippet.toLowerCase());
  if (idx === -1) return text;
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + snippet.length);
  const after = text.slice(idx + snippet.length);
  return (
    <>
      {before}
      <mark className="rounded bg-amber-200/90 px-0.5 text-[#192F36] font-semibold">
        {match}
      </mark>
      {after}
    </>
  );
}

export default function DocumentReviewPage() {
  const params = useParams<{ documentId: string }>();
  const documentId = params.documentId;
  const router = useRouter();
  const { toast } = useRole();

  const [data, setData] = useState<DocumentDetailPayload | null>(null);
  const [fields, setFields] = useState<ExtractedField[]>([]);
  const [selectedDocType, setSelectedDocType] = useState<string>("other");
  const [activeEvidence, setActiveEvidence] = useState<{ page: number; snippet: string | null } | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [previewMode, setPreviewMode] = useState<"file" | "text">("file");
  const [zoom, setZoom] = useState(100);

  const load = () => {
    apiFetch<DocumentDetailPayload>(`/api/v1/documents/${documentId}`)
      .then((res) => {
        setData(res);
        setFields(res.extraction?.fields || []);
        if (res.extraction?.document_type) {
          setSelectedDocType(res.extraction.document_type);
        }
      })
      .catch((err) => toast(err instanceof Error ? err.message : "Failed to load document", "error"))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  useEffect(() => {
    let objectUrl: string | null = null;
    const fetchProtectedBlob = async () => {
      try {
        const headers = new Headers();
        const supabase = getSupabaseBrowserClient();
        const token = supabase ? (await supabase.auth.getSession()).data.session?.access_token : null;
        if (token) {
          headers.set("Authorization", `Bearer ${token}`);
        } else {
          const demoToken = getDemoToken();
          if (demoToken) headers.set("X-Judge-Demo-Token", demoToken);
        }
        const res = await fetch(getDocumentContentUrl(documentId), {
          headers,
          credentials: "include",
        });
        if (res.ok) {
          const blob = await res.blob();
          objectUrl = URL.createObjectURL(blob);
          setBlobUrl(objectUrl);
        }
      } catch {
        // Fallback to extracted text preview tab when binary preview is unreachable
      }
    };
    fetchProtectedBlob();
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [documentId]);

  const handleReExtract = async () => {
    setSaving(true);
    try {
      await apiFetch(`/api/v1/documents/${documentId}/extract`, { method: "POST", timeoutMs: 60000 });
      toast("Extraction refreshed. Confirm every field before readiness updates.", "success");
      if (typeof window !== "undefined") window.dispatchEvent(new Event("wardrelay:mutated"));
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Extraction failed", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleReviewSubmit = async (action: "confirm" | "flag") => {
    if (!data?.extraction) return;
    setSaving(true);
    try {
      const updatedFields = fields.map((f) => ({
        ...f,
        confirmed: action === "confirm",
        flagged: action === "flag",
      }));
      await apiFetch(`/api/v1/extractions/${data.extraction.id}/review`, {
        method: "PATCH",
        body: JSON.stringify({
          document_type: selectedDocType,
          fields: updatedFields,
          action,
        }),
      });
      toast(
        action === "confirm"
          ? "Extracted fields confirmed. Checklist readiness updated."
          : "Document flagged for human follow-up.",
        action === "confirm" ? "success" : "info"
      );
      if (typeof window !== "undefined") window.dispatchEvent(new Event("wardrelay:mutated"));
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save review", "error");
    } finally {
      setSaving(false);
    }
  };

  if (loading || !data) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-20" />
        <SkeletonBlock className="h-96" />
      </div>
    );
  }

  const { document: doc, extraction: ext, case: c } = data;

  return (
    <div className="space-y-5">
      <Breadcrumbs
        items={[
          { label: "Overview", href: "/app/dashboard" },
          { label: "Cases", href: "/app/cases" },
          { label: c?.case_code || doc.case_id, href: `/app/cases/${c?.case_code || doc.case_id}` },
          { label: doc.filename },
        ]}
      />

      <PageHeader
        title="Review AI extraction"
        subtitle="Confirm every field before it can satisfy a readiness requirement."
        actions={
          <>
            {c && (
              <Link
                href={`/app/cases/${c.case_code}/readiness`}
                className="rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-4 py-2.5 text-sm font-medium text-[#192F36]"
              >
                Open readiness checklist
              </Link>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={handleReExtract}
              className="inline-flex items-center gap-2 rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50"
            >
              <RefreshCw className="h-4 w-4" />
              <span>Re-run extraction</span>
            </button>
          </>
        }
      />

      {ext?.is_mock ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <strong>SIMULATED AI OUTPUT — DEMO MODE:</strong> Deterministic fallback extraction shown
          because live Gemini extraction was unavailable.
        </div>
      ) : ext ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900">
          <strong>LIVE AI EXTRACTION:</strong> Structured metadata extracted by{" "}
          <span className="font-mono font-semibold">{ext.model_used}</span>. Review evidence and
          confirm every field before readiness updates.
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Authenticated PDF / Image Preview */}
        <Card className="lg:col-span-6 p-4 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="text-xs font-semibold text-[#192F36]">{doc.filename}</div>
            <div className="flex items-center gap-2">
              <div className="inline-flex items-center gap-1 rounded-lg border border-[#E3ECE9] bg-[#F4F7F6] px-1.5 py-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(75, z - 25))}
                  aria-label="Zoom out"
                  className="p-1 text-[#718389] hover:text-[#192F36]"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[38px] text-center font-medium text-[#192F36]">{zoom}%</span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(150, z + 25))}
                  aria-label="Zoom in"
                  className="p-1 text-[#718389] hover:text-[#192F36]"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="inline-flex rounded-lg border border-[#E3ECE9] p-0.5 bg-[#F4F7F6]">
                <button
                  type="button"
                  onClick={() => setPreviewMode("file")}
                  className={`px-2.5 py-1 text-xs rounded-md font-medium ${
                    previewMode === "file" ? "bg-white text-[#192F36] shadow-xs" : "text-[#718389]"
                  }`}
                >
                  PDF / Image
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode("text")}
                  className={`px-2.5 py-1 text-xs rounded-md font-medium ${
                    previewMode === "text" ? "bg-white text-[#192F36] shadow-xs" : "text-[#718389]"
                  }`}
                >
                  Extracted Text ({doc.page_count}p)
                </button>
              </div>
            </div>
          </div>

          {previewMode === "file" ? (
            <div className="h-[540px] overflow-auto rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]">
              {!blobUrl ? (
                <div className="h-full flex items-center justify-center text-xs text-[#718389]">
                  Loading secure document preview...
                </div>
              ) : doc.content_type === "application/pdf" ? (
                <iframe
                  title={doc.filename}
                  src={blobUrl}
                  style={{ width: `${zoom}%`, height: `${zoom}%`, minHeight: "536px" }}
                  className="border-0 bg-white"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={blobUrl}
                  alt={doc.filename}
                  style={{ width: `${zoom}%` }}
                  className="object-contain mx-auto"
                />
              )}
            </div>
          ) : (
            <div className="h-[540px] overflow-y-auto space-y-3 rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] p-4">
              {doc.extracted_pages.map((p) => {
                const highlightSnippet =
                  activeEvidence && activeEvidence.page === p.page ? activeEvidence.snippet : null;
                return (
                  <div
                    key={p.page}
                    className={`rounded-xl bg-white border p-3 ${
                      highlightSnippet ? "border-amber-400 ring-1 ring-amber-200" : "border-[#E3ECE9]"
                    }`}
                  >
                    <div className="text-[11px] font-semibold text-[#147D78] mb-1">
                      Page {p.page} / {doc.page_count}
                    </div>
                    <pre className="whitespace-pre-wrap text-xs text-[#192F36] font-mono">
                      {p.text
                        ? renderHighlightedText(p.text, highlightSnippet)
                        : "(No machine-readable text found on this page — manual review required)"}
                    </pre>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* Right: Extracted Fields & Evidence */}
        <Card className="lg:col-span-6 p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xs font-semibold tracking-wider text-[#718389] uppercase">
                Extracted Fields
              </h2>
              {ext ? (
                <StatusChip
                  status={ext.human_reviewed ? "reviewed" : "needs_review"}
                  label={ext.human_reviewed ? "Human reviewed" : "Awaiting confirmation"}
                />
              ) : (
                <StatusChip status={doc.processing_status} />
              )}
            </div>

            {data.warnings && data.warnings.length > 0 && (
              <div className="mb-4 space-y-2">
                {data.warnings.map((w, i) => (
                  <div
                    key={`${w.code}-${i}`}
                    className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2.5 ${
                      w.severity === "critical"
                        ? "border-red-200 bg-red-50 text-red-900"
                        : w.severity === "warning"
                        ? "border-amber-200 bg-amber-50 text-amber-900"
                        : "border-sky-200 bg-sky-50 text-sky-900"
                    }`}
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold">{w.title}</div>
                      <div className="opacity-90 mt-0.5">{w.detail}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {ext && (
              <div className="mb-4">
                <label htmlFor="doc-type-select" className="block text-xs font-medium text-[#718389] mb-1">
                  Document category (editable before confirming)
                </label>
                <select
                  id="doc-type-select"
                  value={selectedDocType}
                  onChange={(e) => setSelectedDocType(e.target.value)}
                  className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm font-medium text-[#192F36]"
                >
                  {DOC_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!ext ? (
              <div className="rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] p-6 text-center space-y-3">
                <p className="text-sm text-[#192F36] font-medium">
                  No AI extraction run yet for this document.
                </p>
                <p className="text-xs text-[#718389]">
                  Run extraction to classify the document and populate administrative metadata with
                  page/snippet evidence.
                </p>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleReExtract}
                  className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2 text-xs font-semibold text-white"
                >
                  Run extraction now
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {fields.map((field, idx) => {
                  const pct = Math.round(field.confidence * 100);
                  const lowConfidence = field.confidence < 0.7;
                  return (
                    <div
                      key={field.key}
                      className={`rounded-xl border p-3.5 ${
                        lowConfidence ? "border-amber-300 bg-amber-50/50" : "border-[#E3ECE9] bg-white"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label htmlFor={`field-${field.key}`} className="text-xs font-medium text-[#718389]">
                          {field.label}
                        </label>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            lowConfidence ? "bg-amber-100 text-amber-900" : "bg-[#E7F4F0] text-[#105F5B]"
                          }`}
                        >
                          {pct}% • {field.confidence_source === "model_reported" ? "Model" : "Heuristic"}
                          {field.extraction_status === "missing"
                            ? " • Missing"
                            : lowConfidence
                            ? " • Low confidence"
                            : ""}
                        </span>
                      </div>

                      <input
                        id={`field-${field.key}`}
                        type="text"
                        value={field.value || ""}
                        onChange={(e) => {
                          const val = e.target.value;
                          setFields((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, value: val } : item))
                          );
                        }}
                        className="w-full rounded-lg border border-[#E3ECE9] bg-white px-3 py-1.5 text-sm font-medium text-[#192F36] focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                      />

                      <div className="mt-2 text-[11px] text-[#718389] flex items-start justify-between gap-2">
                        <div className="flex items-start gap-1.5">
                          <span className="font-semibold text-[#147D78] shrink-0">p.{field.page}:</span>
                          <span className="italic">
                            {field.snippet || "No verbatim snippet matched; verify in preview."}
                          </span>
                        </div>
                        {field.snippet && (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveEvidence({ page: field.page, snippet: field.snippet });
                              setPreviewMode("text");
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-[#E3ECE9] bg-[#F4F7F6] hover:bg-[#E7F4F0] px-2 py-0.5 text-[10px] font-semibold text-[#105F5B] shrink-0"
                          >
                            <Search className="h-2.5 w-2.5" />
                            <span>Highlight p.{field.page}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {ext && (
            <div className="mt-5 pt-4 border-t border-[#E3ECE9] space-y-3">
              <p className="text-xs text-[#718389]">
                Source evidence is shown with page and snippet. Human confirmation is mandatory.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleReviewSubmit("confirm")}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2.5 text-sm font-semibold text-white min-h-[44px] disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Confirm selected fields</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleReviewSubmit("flag")}
                  className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 px-4 py-2.5 text-sm font-semibold text-amber-900 min-h-[44px] disabled:opacity-50"
                >
                  <Flag className="h-4 w-4" />
                  <span>Flag for review</span>
                </button>
                <button
                  type="button"
                  onClick={() => router.push(`/app/cases/${c?.case_code || doc.case_id}/documents`)}
                  className="ml-auto rounded-xl border border-[#E3ECE9] px-4 py-2.5 text-sm font-medium text-[#192F36] hover:bg-[#F4F7F6]"
                >
                  Back to pack
                </button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
