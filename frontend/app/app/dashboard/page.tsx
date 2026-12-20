"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowUpRight,
  Clock,
  FolderPlus,
  Sparkles,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useRole } from "@/components/providers/role-provider";
import { Card, SkeletonBlock, StatusChip } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api/client";
import type { DischargeCase } from "@/types/wardrelay";

interface DashboardSummary {
  kpis: {
    active_cases: number;
    blocked: number;
    ready_for_human_review: number;
    overdue_tasks: number;
  };
  activity_series: { day: string; moved: number; blocked: number }[];
  insight: string;
  needs_attention: {
    overdue_tasks: number;
    documents_needing_review: number;
  };
  recent_cases: DischargeCase[];
  department_workload: { department: string; open: number; total: number }[];
}

export default function DashboardPage() {
  const router = useRouter();
  const { user, role, setCopilotOpen } = useRole();
  const [range, setRange] = useState<"today" | "7d" | "30d">("today");
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<DashboardSummary>(`/api/v1/dashboard/summary?range_days=${range}`, {}, role)
      .then((res) => {
        if (active) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load dashboard");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [range, role]);

  const firstName = user.name.split(" ")[0];

  return (
    <div className="space-y-6">
      {/* Greeting & controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#192F36]">
            Good morning, {firstName}
          </h1>
          <p className="text-xs text-[#73858A] mt-0.5">
            Tuesday, 22 December 2026 | 4 departments active | Synthetic Demo Workspace
          </p>
          <div className="mt-3 inline-flex items-center gap-1 rounded-full bg-white border border-[#E3ECE9] p-1">
            {(
              [
                { id: "today", label: "Today" },
                { id: "7d", label: "7 days" },
                { id: "30d", label: "30 days" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRange(tab.id)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  range === tab.id
                    ? "bg-[#192F36] text-white"
                    : "text-[#73858A] hover:text-[#192F36]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/app/cases/new"
            className="inline-flex items-center gap-2 rounded-xl bg-[#147D78] hover:bg-[#0F625F] px-4 py-2.5 text-sm font-medium text-white transition-colors min-h-[44px]"
          >
            <FolderPlus className="h-4 w-4" />
            <span>New case</span>
          </Link>
        </div>
      </div>

      {error && (
        <Card className="p-4 border-red-200 bg-red-50 text-sm text-red-800 flex items-center justify-between">
          <span>{error} — Is the FastAPI backend running on port 8000?</span>
          <button
            type="button"
            onClick={() => setRange(range)}
            className="rounded-lg border border-red-300 bg-white px-3 py-1 text-xs font-medium"
          >
            Retry
          </button>
        </Card>
      )}

      {/* KPI Cards */}
      {loading || !data ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <Link href="/app/cases" className="block group">
            <Card className="p-4 hover:border-[#147D78]/40 transition-colors">
              <div className="flex items-center justify-between text-xs font-medium text-[#73858A]">
                <span>Active cases</span>
                <ArrowUpRight className="h-4 w-4 group-hover:text-[#147D78]" />
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-3xl font-semibold text-[#192F36]">
                  {data.kpis.active_cases}
                </span>
                <span className="text-xs font-medium text-emerald-700">+2 today</span>
              </div>
            </Card>
          </Link>

          <Link href="/app/cases?status=blocked" className="block group">
            <Card className="p-4 hover:border-[#147D78]/40 transition-colors">
              <div className="flex items-center justify-between text-xs font-medium text-[#73858A]">
                <span>Blocked</span>
                <ArrowUpRight className="h-4 w-4 group-hover:text-[#147D78]" />
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-3xl font-semibold text-[#192F36]">{data.kpis.blocked}</span>
                <span className="text-xs font-medium text-red-700">Needs action</span>
              </div>
            </Card>
          </Link>

          <Link href="/app/cases?status=ready_for_human_review" className="block group">
            <Card className="p-4 hover:border-[#147D78]/40 transition-colors">
              <div className="flex items-center justify-between text-xs font-medium text-[#73858A]">
                <span>Ready for Human Review</span>
                <ArrowUpRight className="h-4 w-4 group-hover:text-[#147D78]" />
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-3xl font-semibold text-[#192F36]">
                  {data.kpis.ready_for_human_review}
                </span>
                <span className="text-xs font-medium text-[#147D78]">Clinician queue</span>
              </div>
            </Card>
          </Link>

          <Link href="/app/tasks" className="block group">
            <Card className="p-4 hover:border-[#147D78]/40 transition-colors">
              <div className="flex items-center justify-between text-xs font-medium text-[#73858A]">
                <span>Overdue tasks</span>
                <ArrowUpRight className="h-4 w-4 group-hover:text-[#147D78]" />
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-3xl font-semibold text-[#192F36]">
                  {data.kpis.overdue_tasks}
                </span>
                <span className="text-xs font-medium text-amber-700">Department follow-up</span>
              </div>
            </Card>
          </Link>
        </div>
      )}

      {/* Middle row: Readiness activity chart + Insight & Needs attention */}
      {!loading && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-8 p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-semibold text-[#192F36]">Readiness activity</h2>
                <p className="text-xs text-[#73858A]">
                  Cases moved through administrative workflow (Demo dataset)
                </p>
              </div>
              <span className="rounded-full bg-[#F0F8F5] px-2.5 py-1 text-[11px] font-medium text-[#0F625F]">
                Synthetic metrics
              </span>
            </div>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.activity_series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E3ECE9" vertical={false} />
                  <XAxis dataKey="day" tick={{ fill: "#73858A", fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: "#73858A", fontSize: 12 }} axisLine={false} tickLine={false} />
                  <Tooltip />
                  <Bar dataKey="moved" name="Moved to review" fill="#147D78" radius={[8, 8, 0, 0]} />
                  <Bar dataKey="blocked" name="Blocked" fill="#D9E8E4" radius={[8, 8, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div className="lg:col-span-4 flex flex-col gap-4">
            <Card className="p-5 bg-[#F0F8F5] border-[#CFE5DF]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wider text-[#0F625F] uppercase">
                  WardRelay Insight
                </span>
                <Sparkles className="h-4 w-4 text-[#147D78]" />
              </div>
              <p className="mt-2 text-sm text-[#192F36] leading-relaxed">{data.insight}</p>
              <button
                type="button"
                onClick={() => setCopilotOpen(true)}
                className="mt-3 text-xs font-semibold text-[#147D78] hover:text-[#0F625F]"
              >
                Ask Copilot about blockers →
              </button>
            </Card>

            <Card className="p-5 flex-1">
              <h2 className="text-sm font-semibold text-[#192F36]">Needs attention</h2>
              <div className="mt-3 space-y-2.5">
                <Link
                  href="/app/tasks"
                  className="flex items-center justify-between rounded-xl border border-[#E3ECE9] p-3 hover:bg-[#F4F7F6]"
                >
                  <div className="flex items-center gap-2.5">
                    <Clock className="h-4 w-4 text-red-600" />
                    <span className="text-sm font-medium text-red-800">
                      {data.needs_attention.overdue_tasks} tasks overdue
                    </span>
                  </div>
                  <span className="text-xs text-[#73858A]">View →</span>
                </Link>

                <Link
                  href="/app/documents"
                  className="flex items-center justify-between rounded-xl border border-[#E3ECE9] p-3 hover:bg-[#F4F7F6]"
                >
                  <div className="flex items-center gap-2.5">
                    <AlertCircle className="h-4 w-4 text-amber-600" />
                    <span className="text-sm font-medium text-[#192F36]">
                      {data.needs_attention.documents_needing_review} documents need review
                    </span>
                  </div>
                  <span className="text-xs text-[#73858A]">Review →</span>
                </Link>
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* Bottom row: Recent discharge cases + Department workload */}
      {!loading && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-8 p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-semibold text-[#192F36]">Recent discharge cases</h2>
                <p className="text-xs text-[#73858A]">Latest activity across departments</p>
              </div>
              <Link
                href="/app/cases"
                className="text-xs font-semibold text-[#147D78] hover:text-[#0F625F]"
              >
                View all cases
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E3ECE9] text-[11px] font-semibold uppercase tracking-wider text-[#73858A]">
                    <th className="pb-2.5 pr-4">Case / Synthetic Patient</th>
                    <th className="pb-2.5 pr-4">Ward</th>
                    <th className="pb-2.5 pr-4">Coordinator</th>
                    <th className="pb-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E3ECE9]">
                  {data.recent_cases.map((c) => (
                    <tr
                      key={c.id}
                      onClick={() => router.push(`/app/cases/${c.case_code}`)}
                      className="cursor-pointer hover:bg-[#F0F8F5]/60 transition-colors"
                    >
                      <td className="py-3 pr-4">
                        <span className="font-semibold text-[#192F36]">{c.case_code}</span>{" "}
                        <span className="text-[#73858A]">{c.patient_display_name}</span>
                      </td>
                      <td className="py-3 pr-4 text-[#73858A]">
                        {c.ward} / {c.bed}
                      </td>
                      <td className="py-3 pr-4 text-[#192F36]">{c.assigned_coordinator}</td>
                      <td className="py-3">
                        <StatusChip status={c.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="lg:col-span-4 p-5">
            <h2 className="text-base font-semibold text-[#192F36]">Department workload</h2>
            <p className="text-xs text-[#73858A] mb-4">Open vs total tasks</p>
            <div className="space-y-4">
              {data.department_workload.map((d) => {
                const pct = d.total > 0 ? Math.round((d.open / d.total) * 100) : 0;
                const isHigh = d.open >= 2;
                return (
                  <div key={d.department}>
                    <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                      <span className="text-[#192F36]">{d.department}</span>
                      <span className="text-[#73858A]">
                        {d.open} open / {d.total}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[#E7F4F0] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          isHigh ? "bg-amber-600" : "bg-[#147D78]"
                        }`}
                        style={{ width: `${Math.max(pct, 8)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
