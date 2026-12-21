"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertCircle, FileText, RefreshCw, Search } from "lucide-react";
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
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [caseFilter, setCaseFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState<"all" | "today" | "7d" | "30d">("all");
  const [referenceNow, setReferenceNow] = useState<number>(0);

  const loadDocs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<CaseDocument[]>("/api/v1/documents");
      setDocs(res);
      setReferenceNow(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load documents.");
      setDocs([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<CaseDocument[]>("/api/v1/documents")
      .then((res) => {
        if (active) {
          setDocs(res);
          setReferenceNow(Date.now());
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load documents.");
          setDocs([]);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [role]);

  const uniqueCases = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of docs) {
      const label = d.case_code || d.case_id;
      if (label && !map.has(label)) {
        map.set(label, label);
      }
    }
    return Array.from(map.values()).sort();
  }, [docs]);

  const uniqueTypes = useMemo(() => {
    const set = new Set<string>();
    for (const d of docs) {
      set.add(d.detected_type || "unclassified");
    }
    return Array.from(set).sort();
  }, [docs]);

  const uniqueStatuses = useMemo(() => {
    const set = new Set<string>();
    for (const d of docs) {
      if (d.processing_status) set.add(d.processing_status);
    }
    return Array.from(set).sort();
  }, [docs]);

  const filteredDocs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const now = referenceNow;
    const dayMs = 86400 * 1000;

    return docs.filter((d) => {
      const caseLabel = d.case_code || d.case_id;
      if (caseFilter !== "all" && caseLabel !== caseFilter) return false;
      const docType = d.detected_type || "unclassified";
      if (typeFilter !== "all" && docType !== typeFilter) return false;
      if (statusFilter !== "all" && d.processing_status !== statusFilter) return false;

      if (dateFilter !== "all" && d.created_at && now > 0) {
        const ts = new Date(d.created_at).getTime();
        if (!Number.isNaN(ts)) {
          if (dateFilter === "today") {
            const dDate = new Date(ts).toDateString();
            if (dDate !== new Date(now).toDateString()) return false;
          } else if (dateFilter === "7d" && now - ts > 7 * dayMs) {
            return false;
          } else if (dateFilter === "30d" && now - ts > 30 * dayMs) {
            return false;
          }
        }
      }

      if (q) {
        const hay = `${d.filename} ${caseLabel} ${d.uploaded_by} ${docType}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [docs, query, caseFilter, typeFilter, statusFilter, dateFilter, referenceNow]);

  return (
    <div className="space-y-6 animate-page-enter">
      <Breadcrumbs items={[{ label: "Overview", href: "/app/dashboard" }, { label: "Documents" }]} />
      <PageHeader
        title="Case documents"
        subtitle="Global document intake across active discharge cases with extraction status and review links."
        actions={
          <button
            type="button"
            onClick={() => void loadDocs()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#E3ECE9] bg-white px-3.5 py-2 text-xs font-medium text-[#192F36] hover:bg-[#F0F8F5]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        }
      />

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Filter Bar */}
      <Card className="p-4">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="relative md:col-span-4">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#718389]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search filename, case code, uploader..."
              aria-label="Search documents"
              className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] py-2 pl-9 pr-3 text-xs text-[#192F36] focus:border-[#147D78] focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={caseFilter}
            onChange={(e) => setCaseFilter(e.target.value)}
            aria-label="Filter by case"
            className="rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-xs text-[#192F36] md:col-span-2"
          >
            <option value="all">All cases</option>
            {uniqueCases.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Filter by document type"
            className="rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-xs text-[#192F36] md:col-span-2"
          >
            <option value="all">All document types</option>
            {uniqueTypes.map((t) => (
              <option key={t} value={t}>
                {t.replace(/_/g, " ")}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by processing status"
            className="rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-xs text-[#192F36] md:col-span-2"
          >
            <option value="all">All statuses</option>
            {uniqueStatuses.map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, " ")}
              </option>
            ))}
          </select>

          <select
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value as "all" | "today" | "7d" | "30d")}
            aria-label="Filter by upload date"
            className="rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-xs text-[#192F36] md:col-span-2"
          >
            <option value="all">Any upload date</option>
            <option value="today">Uploaded today</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
          </select>
        </div>
      </Card>

      {loading ? (
        <SkeletonBlock className="h-64" />
      ) : docs.length === 0 ? (
        <EmptyState
          title="No documents uploaded yet"
          description="Open a discharge case to upload a PDF/image or load the demo document pack."
        />
      ) : filteredDocs.length === 0 ? (
        <Card className="p-8">
          <EmptyState
            title="No documents match your filters"
            description="Adjust your search query, case, document type, status, or upload date filter."
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E3ECE9] bg-[#F4F7F6] text-[11px] font-semibold uppercase tracking-wider text-[#73858A]">
                <tr>
                  <th className="py-3 px-5">File</th>
                  <th className="py-3 px-4">Case</th>
                  <th className="py-3 px-4">Detected Type</th>
                  <th className="py-3 px-4">Uploaded By</th>
                  <th className="py-3 px-4">Uploaded At</th>
                  <th className="py-3 px-4">Processing</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3ECE9]">
                {filteredDocs.map((d) => (
                  <tr key={d.id} className="hover:bg-[#F0F8F5]/50">
                    <td className="flex items-center gap-2 py-3 px-5 font-medium text-[#192F36]">
                      <FileText className="h-4 w-4 shrink-0 text-[#147D78]" />
                      <span className="truncate max-w-[240px]">{d.filename}</span>
                      {d.is_duplicate && (
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                          Duplicate
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <Link
                        href={`/app/cases/${d.case_code || d.case_id}/documents`}
                        className="font-medium text-[#147D78] hover:underline"
                      >
                        {d.case_code || d.case_id}
                      </Link>
                    </td>
                    <td className="py-3 px-4 capitalize text-[#73858A]">
                      {d.detected_type ? d.detected_type.replace(/_/g, " ") : "Unclassified"}
                    </td>
                    <td className="py-3 px-4 text-[#73858A]">{d.uploaded_by}</td>
                    <td className="py-3 px-4 text-xs text-[#73858A]">
                      {d.created_at ? new Date(d.created_at).toLocaleString() : "—"}
                    </td>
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
