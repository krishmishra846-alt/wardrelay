"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { FileText } from "lucide-react";
import { useRole } from "@/components/providers/role-provider";
import {
  Breadcrumbs,
  Card,
  EmptyState,
  PageHeader,
  SkeletonBlock,
  StatusChip,
} from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api/client";
import type { CaseDocument } from "@/types/wardrelay";

export default function DocumentsIndexPage() {
  const { role } = useRole();
  const [docs, setDocs] = useState<CaseDocument[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<CaseDocument[]>("/api/v1/documents", {}, role)
      .then((res) => setDocs(res))
      .catch(() => setDocs([]))
      .finally(() => setLoading(false));
  }, [role]);

  return (
    <div>
      <Breadcrumbs items={[{ label: "Overview", href: "/app/dashboard" }, { label: "Documents" }]} />
      <PageHeader
        title="Case documents"
        subtitle="Private synthetic document intake across active discharge cases."
      />

      {loading ? (
        <SkeletonBlock className="h-64" />
      ) : docs.length === 0 ? (
        <EmptyState
          title="No documents uploaded yet"
          description="Open a discharge case to upload a synthetic PDF/image or load the demo document pack."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#F4F7F6] border-b border-[#E3ECE9] text-[11px] font-semibold uppercase tracking-wider text-[#73858A]">
                <tr>
                  <th className="py-3 px-5">File</th>
                  <th className="py-3 px-4">Case</th>
                  <th className="py-3 px-4">Detected Type</th>
                  <th className="py-3 px-4">Uploaded By</th>
                  <th className="py-3 px-4">Processing</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3ECE9]">
                {docs.map((d) => (
                  <tr key={d.id} className="hover:bg-[#F0F8F5]/50">
                    <td className="py-3 px-5 font-medium text-[#192F36] flex items-center gap-2">
                      <FileText className="h-4 w-4 text-[#147D78] shrink-0" />
                      <span>{d.filename}</span>
                    </td>
                    <td className="py-3 px-4">
                      <Link
                        href={`/app/cases/${d.case_code || d.case_id}/documents`}
                        className="font-medium text-[#147D78] hover:underline"
                      >
                        {d.case_code || d.case_id}
                      </Link>
                    </td>
                    <td className="py-3 px-4 text-[#73858A]">
                      {d.detected_type ? d.detected_type.replace(/_/g, " ") : "Unclassified"}
                    </td>
                    <td className="py-3 px-4 text-[#73858A]">{d.uploaded_by}</td>
                    <td className="py-3 px-4">
                      <StatusChip status={d.processing_status} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <Link
                        href={`/app/documents/${d.id}/review`}
                        className="inline-flex items-center rounded-lg border border-[#E3ECE9] bg-white px-3 py-1.5 text-xs font-semibold text-[#192F36] hover:bg-[#F0F8F5]"
                      >
                        Open review
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
