"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { AlertTriangle, FileText, PackagePlus, Sparkles, UploadCloud } from "lucide-react";
import { useRole } from "@/components/providers/role-provider";
import {
  Breadcrumbs,
  Card,
  PageHeader,
  SkeletonBlock,
  StatusChip,
} from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api/client";
import type { CaseDocument } from "@/types/wardrelay";

export default function CaseDocumentsPage() {
  const params = useParams<{ caseId: string }>();
  const caseId = params.caseId;
  const router = useRouter();
  const { role, toast } = useRole();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [docs, setDocs] = useState<CaseDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [extractingId, setExtractingId] = useState<string | null>(null);

  const load = () => {
    apiFetch<CaseDocument[]>(`/api/v1/cases/${caseId}/documents`, {}, role)
      .then((res) => setDocs(res))
      .catch((err) => toast(err instanceof Error ? err.message : "Failed to load documents", "error"))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, role]);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        if (file.size > 10 * 1024 * 1024) {
          toast(`${file.name} exceeds 10 MB limit.`, "error");
          continue;
        }
        const formData = new FormData();
        formData.append("file", file);
        const created = await apiFetch<CaseDocument>(
          `/api/v1/cases/${caseId}/documents`,
          { method: "POST", body: formData },
          role
        );
        if (created.is_duplicate) {
          toast(
            `Uploaded ${created.filename} — flagged as probable duplicate of ${created.duplicate_of_filename}.`,
            "info"
          );
        } else {
          toast(`Uploaded ${created.filename} to private storage.`, "success");
        }
      }
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Upload failed", "error");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDemoPack = async () => {
    setUploading(true);
    try {
      const res = await apiFetch<{ added_count: number }>(
        `/api/v1/cases/${caseId}/documents/demo-pack`,
        { method: "POST" },
        role
      );
      toast(
        res.added_count > 0
          ? `Added ${res.added_count} synthetic demo document(s).`
          : "Demo document pack already attached to this case.",
        "success"
      );
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to load demo pack", "error");
    } finally {
      setUploading(false);
    }
  };

  const handleExtract = async (docId: string) => {
    setExtractingId(docId);
    try {
      await apiFetch(`/api/v1/documents/${docId}/extract`, { method: "POST" }, role);
      toast("AI extraction complete — please review and confirm extracted fields.", "success");
      router.push(`/app/documents/${docId}/review`);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Extraction failed", "error");
      load();
    } finally {
      setExtractingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: "Overview", href: "/app/dashboard" },
          { label: "Cases", href: "/app/cases" },
          { label: caseId, href: `/app/cases/${caseId}` },
          { label: "Documents" },
        ]}
      />

      <PageHeader
        title="Documents"
        subtitle="Upload supporting synthetic documents and keep the original source attached."
        actions={
          <>
            <button
              type="button"
              disabled={uploading}
              onClick={handleDemoPack}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-4 py-2.5 text-sm font-medium text-[#192F36] min-h-[44px]"
            >
              <PackagePlus className="h-4 w-4 text-[#147D78]" />
              <span>Use demo document pack</span>
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl bg-[#147D78] hover:bg-[#0F625F] px-4 py-2.5 text-sm font-medium text-white min-h-[44px]"
            >
              <UploadCloud className="h-4 w-4" />
              <span>{uploading ? "Uploading..." : "Add documents"}</span>
            </button>
          </>
        }
      />

      {/* Dropzone */}
      <Card className="p-6 border-dashed border-2 border-[#147D78]/40 bg-[#F0F8F5]/40">
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
          multiple
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white border border-[#E3ECE9] text-[#147D78]">
              <UploadCloud className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-[#192F36]">
                Drop PDF, JPG or PNG files here
              </div>
              <div className="text-xs text-[#73858A]">
                Maximum 10 MB per file. Stored privately with hash duplicate checks.
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="rounded-xl bg-[#147D78] hover:bg-[#0F625F] px-4 py-2.5 text-xs font-semibold text-white min-h-[40px]"
          >
            Choose files
          </button>
        </div>
      </Card>

      {/* Document list */}
      {loading ? (
        <SkeletonBlock className="h-56" />
      ) : (
        <Card className="overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E3ECE9] flex items-center justify-between">
            <span className="text-xs font-semibold tracking-wider text-[#73858A] uppercase">
              Case Document Pack ({docs.length})
            </span>
            <Link
              href={`/app/cases/${caseId}/readiness`}
              className="text-xs font-semibold text-[#147D78] hover:text-[#0F625F]"
            >
              View readiness checklist →
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#F4F7F6] border-b border-[#E3ECE9] text-[11px] font-semibold uppercase tracking-wider text-[#73858A]">
                <tr>
                  <th className="py-3 px-5">File</th>
                  <th className="py-3 px-4">Detected Type</th>
                  <th className="py-3 px-4">Size</th>
                  <th className="py-3 px-4">Uploaded By</th>
                  <th className="py-3 px-4">Processing</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3ECE9]">
                {docs.map((d) => (
                  <tr key={d.id} className="hover:bg-[#F0F8F5]/50">
                    <td className="py-3.5 px-5">
                      <div className="flex items-center gap-2 font-medium text-[#192F36]">
                        <FileText className="h-4 w-4 text-[#147D78] shrink-0" />
                        <span>{d.filename}</span>
                      </div>
                      {d.is_duplicate && (
                        <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5">
                          <AlertTriangle className="h-3 w-3" />
                          <span>Duplicate hash of {d.duplicate_of_filename}</span>
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-[#73858A]">
                      {d.detected_type ? d.detected_type.replace(/_/g, " ") : "Not extracted"}
                    </td>
                    <td className="py-3.5 px-4 text-[#73858A]">
                      {(d.size_bytes / 1024).toFixed(1)} KB
                    </td>
                    <td className="py-3.5 px-4 text-[#73858A]">{d.uploaded_by}</td>
                    <td className="py-3.5 px-4">
                      <StatusChip status={d.processing_status} />
                    </td>
                    <td className="py-3.5 px-4 text-right space-x-2 whitespace-nowrap">
                      {d.extraction_id ? (
                        <Link
                          href={`/app/documents/${d.id}/review`}
                          className="inline-flex items-center rounded-xl bg-[#E7F4F0] hover:bg-[#d5ece5] px-3 py-1.5 text-xs font-semibold text-[#0F625F]"
                        >
                          Review fields
                        </Link>
                      ) : (
                        <button
                          type="button"
                          disabled={extractingId === d.id}
                          onClick={() => handleExtract(d.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#147D78] hover:bg-[#0F625F] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>{extractingId === d.id ? "Extracting..." : "Run extraction"}</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Privacy note */}
      <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900">
        <strong>Privacy note:</strong> The demo uses synthetic files only. Uploaded documents are
        stored privately and never shown in a public file listing.
      </div>
    </div>
  );
}
