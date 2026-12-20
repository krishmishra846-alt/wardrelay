"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FolderPlus, Search } from "lucide-react";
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
import type { DischargeCase } from "@/types/wardrelay";

const FILTERS: { label: string; value: string }[] = [
  { label: "All cases", value: "all" },
  { label: "Pending", value: "pending" },
  { label: "In progress", value: "in_progress" },
  { label: "Blocked", value: "blocked" },
  { label: "Ready for Human Review", value: "ready_for_human_review" },
];

function CasesDirectoryInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { role } = useRole();

  const initialStatus = searchParams.get("status") || "all";
  const initialQ = searchParams.get("q") || "";

  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [departmentFilter, setDepartmentFilter] = useState("all");
  const [sortBy, setSortBy] = useState("updated_desc");
  const [query, setQuery] = useState(initialQ);
  const [page, setPage] = useState(1);
  const [cases, setCases] = useState<DischargeCase[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (departmentFilter !== "all") params.set("department", departmentFilter);
    params.set("sort", sortBy);
    if (query.trim()) params.set("q", query.trim());
    params.set("page", String(page));
    params.set("page_size", "10");

    apiFetch<{ items: DischargeCase[]; total: number }>(
      `/api/v1/cases?${params.toString()}`,
      {},
      role
    )
      .then((res) => {
        if (active) {
          setCases(res.items);
          setTotal(res.total);
        }
      })
      .catch(() => {
        if (active) setCases([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [statusFilter, departmentFilter, sortBy, query, page, role]);

  const canCreate = role === "administrator" || role === "ward_coordinator";

  return (
    <div>
      <Breadcrumbs items={[{ label: "Overview", href: "/app/dashboard" }, { label: "Cases" }]} />
      <PageHeader
        title="Discharge cases"
        subtitle="Track every synthetic case, department owner and readiness state."
        actions={
          canCreate ? (
            <Link
              href="/app/cases/new"
              className="inline-flex items-center gap-2 rounded-xl bg-[#147D78] hover:bg-[#0F625F] px-4 py-2.5 text-sm font-medium text-white min-h-[44px]"
            >
              <FolderPlus className="h-4 w-4" />
              <span>Create case</span>
            </Link>
          ) : null
        }
      />

      {/* Filters & search */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between mb-4">
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => {
                setStatusFilter(f.value);
                setPage(1);
              }}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors min-h-[36px] ${
                statusFilter === f.value
                  ? "bg-[#192F36] text-white"
                  : "bg-white border border-[#E3ECE9] text-[#73858A] hover:text-[#192F36]"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          <select
            aria-label="Filter by department"
            value={departmentFilter}
            onChange={(e) => {
              setDepartmentFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-xs font-medium text-[#192F36]"
          >
            <option value="all">All departments</option>
            <option value="Coordination">Coordination</option>
            <option value="Nursing">Nursing</option>
            <option value="Pharmacy">Pharmacy</option>
            <option value="Billing">Billing</option>
            <option value="Clinician">Clinician</option>
          </select>

          <select
            aria-label="Sort cases"
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-xs font-medium text-[#192F36]"
          >
            <option value="updated_desc">Sort: Recent activity</option>
            <option value="case_asc">Sort: Case ID</option>
            <option value="status_asc">Sort: Readiness status</option>
          </select>

          <div className="relative flex-1 md:w-64">
            <Search className="h-4 w-4 text-[#73858A] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search case, code, ward..."
              className="w-full rounded-xl border border-[#E3ECE9] bg-white pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
            />
          </div>
        </div>
      </div>

      {loading ? (
        <SkeletonBlock className="h-72" />
      ) : cases.length === 0 ? (
        <EmptyState
          title="No discharge cases match these filters"
          description="Try clearing the search query or status filter, or create a new synthetic case."
          action={
            <button
              type="button"
              onClick={() => {
                setStatusFilter("all");
                setQuery("");
              }}
              className="rounded-xl border border-[#E3ECE9] bg-white px-4 py-2 text-xs font-semibold text-[#192F36] hover:bg-[#F4F7F6]"
            >
              Clear filters
            </button>
          }
        />
      ) : (
        <>
          {/* Desktop table */}
          <Card className="hidden md:block overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#F4F7F6] border-b border-[#E3ECE9] text-[11px] font-semibold uppercase tracking-wider text-[#73858A]">
                  <tr>
                    <th className="py-3 px-5">Case / Synthetic Patient</th>
                    <th className="py-3 px-4">Ward / Bed</th>
                    <th className="py-3 px-4">Coordinator</th>
                    <th className="py-3 px-4">Readiness</th>
                    <th className="py-3 px-4">Last Activity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E3ECE9]">
                  {cases.map((c) => (
                    <tr
                      key={c.id}
                      onClick={() => router.push(`/app/cases/${c.case_code}`)}
                      className="cursor-pointer hover:bg-[#F0F8F5]/60 transition-colors"
                    >
                      <td className="py-3.5 px-5">
                        <div className="font-semibold text-[#192F36]">
                          {c.case_code}{" "}
                          <span className="font-normal text-[#192F36]">
                            {c.patient_display_name}
                          </span>
                        </div>
                        <div className="text-xs text-[#73858A]">{c.patient_code}</div>
                      </td>
                      <td className="py-3.5 px-4 text-[#73858A]">
                        {c.ward} / {c.bed}
                      </td>
                      <td className="py-3.5 px-4 text-[#192F36]">{c.assigned_coordinator}</td>
                      <td className="py-3.5 px-4">
                        <StatusChip status={c.status} />
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[#73858A]">
                        {c.updated_at.replace("T", " ").slice(0, 16)} UTC
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Mobile cards */}
          <div className="grid grid-cols-1 gap-3 md:hidden">
            {cases.map((c) => (
              <Link key={c.id} href={`/app/cases/${c.case_code}`}>
                <Card className="p-4 hover:border-[#147D78]/40">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-[#192F36]">
                        {c.case_code} {c.patient_display_name}
                      </div>
                      <div className="text-xs text-[#73858A] mt-0.5">
                        {c.patient_code} • {c.ward} / {c.bed}
                      </div>
                    </div>
                    <StatusChip status={c.status} />
                  </div>
                  <div className="mt-2 text-xs text-[#73858A]">
                    Coordinator: {c.assigned_coordinator}
                  </div>
                </Card>
              </Link>
            ))}
          </div>

          <div className="mt-4 flex items-center justify-between text-xs text-[#73858A]">
            <span>
              Showing {cases.length} of {total} synthetic cases
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-[#E3ECE9] bg-white px-3 py-1.5 font-medium text-[#192F36] disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page * 10 >= total}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-[#E3ECE9] bg-white px-3 py-1.5 font-medium text-[#192F36] disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default function CasesPage() {
  return (
    <Suspense fallback={<SkeletonBlock className="h-72" />}>
      <CasesDirectoryInner />
    </Suspense>
  );
}
