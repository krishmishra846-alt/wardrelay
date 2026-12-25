"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  FolderKanban,
  FolderPlus,
  Settings,
  Sparkles,
  UserPlus,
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
import { Card, EmptyState, SkeletonBlock, StatusChip } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api/client";
import type { AuditEvent, DischargeCase, TaskItem } from "@/types/wardrelay";

interface DashboardSummary {
  range_days: "today" | "7d" | "30d";
  range_label: string;
  timezone?: string;
  kpis: {
    active_cases: number;
    blocked: number;
    ready_for_human_review: number;
    overdue_tasks: number;
  };
  period_metrics?: {
    cases_created: number;
    tasks_completed: number;
    documents_uploaded: number;
    reviews_acknowledged: number;
  };
  department_focus?: {
    department: string;
    open_tasks: number;
    overdue_tasks: number;
  };
  activity_series: { day: string; moved: number; blocked: number; completed?: number }[];
  insight: string;
  needs_attention: {
    overdue_tasks: number;
    documents_needing_review: number;
  };
  recent_cases: DischargeCase[];
  department_workload: { department: string; open: number; total: number; completed_in_period?: number }[];
  upcoming_tasks: TaskItem[];
  recent_updates: AuditEvent[];
}

function getGreeting(): string {
  const hr = new Date().getHours();
  if (hr < 12) return "Good morning";
  if (hr < 17) return "Good afternoon";
  return "Good evening";
}

export default function DashboardPage() {
  const router = useRouter();
  const { user, role, isDemoSession, setCopilotOpen } = useRole();

  useEffect(() => {
    if (role === "administrator" && !isDemoSession && user) {
      router.replace("/admin/dashboard");
    }
  }, [role, isDemoSession, user, router]);

  const [range, setRange] = useState<"today" | "7d" | "30d">("today");
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (active) setRefreshing(true);
    }, 0);

    apiFetch<DashboardSummary>(`/api/v1/dashboard/summary?range_days=${range}`, {
      signal: controller.signal,
    })
      .then((res) => {
        if (active) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (active && !(err instanceof DOMException && err.name === "AbortError")) {
          if (!(err instanceof Error && err.message === "Request was cancelled.")) {
            setError(err instanceof Error ? err.message : "Failed to load dashboard");
          }
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      });
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [range, user]);

  const firstName = (user?.name || "Team").split(" ")[0];
  const greeting = getGreeting();

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#192F36]">
            {greeting}, {firstName}
          </h1>
          <p className="text-xs text-[#718389] mt-0.5">
            {user?.hospital_name} | {data?.range_label || "Live workspace"}
            {data?.department_focus
              ? ` • ${data.department_focus.department}: ${data.department_focus.open_tasks} open task(s)`
              : ""}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-full bg-white border border-[#E3ECE9] p-1">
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
                  className={`rounded-full px-3.5 py-1 text-xs font-medium transition-all duration-150 ${
                    range === tab.id ? "bg-[#192F36] text-white shadow-xs" : "text-[#718389] hover:text-[#192F36]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {data?.timezone && (
              <span className="text-[11px] text-[#718389]">
                Window: {data.range_label} ({data.timezone})
              </span>
            )}
            {refreshing && (
              <span className="text-[11px] font-medium text-[#147D78]">Updating...</span>
            )}
          </div>
        </div>

        {(role === "administrator" || role === "ward_coordinator") && (
          <Link
            href="/app/cases/new"
            className="inline-flex items-center gap-2 rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2.5 text-sm font-medium text-white transition-colors min-h-[44px]"
          >
            <FolderPlus className="h-4 w-4" />
            <span>New case</span>
          </Link>
        )}
      </div>

      {error && (
        <Card className="p-4 border-red-200 bg-red-50 text-sm text-red-800 flex items-center justify-between">
          <span>{error}</span>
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
          <Link href="/app/cases" className="block group animate-stagger-in" style={{ animationDelay: "0ms" }}>
            <Card className="p-4 hover:border-[#147D78]/40 hover:shadow-sm hover:-translate-y-0.5 transition-all duration-150">
              <div className="flex items-center justify-between text-xs font-medium text-[#718389]">
                <span className="inline-flex items-center gap-1.5">
                  <FolderKanban className="h-3.5 w-3.5 text-[#147D78]" />
                  <span>Active cases</span>
                </span>
                <ArrowUpRight className="h-4 w-4 group-hover:text-[#147D78]" />
              </div>
              <div className="mt-3 flex items-baseline justify-between gap-2">
                <span className="text-3xl font-semibold text-[#192F36]">{data.kpis.active_cases}</span>
                <span className="text-[11px] font-medium text-[#718389]">Current snapshot</span>
              </div>
            </Card>
          </Link>

          <Link href="/app/cases?status=blocked" className="block group animate-stagger-in" style={{ animationDelay: "45ms" }}>
            <Card className="p-4 hover:border-[#147D78]/40 hover:shadow-sm hover:-translate-y-0.5 transition-all duration-150">
              <div className="flex items-center justify-between text-xs font-medium text-[#718389]">
                <span className="inline-flex items-center gap-1.5">
                  <AlertCircle className="h-3.5 w-3.5 text-red-600" />
                  <span>Blocked cases</span>
                </span>
                <ArrowUpRight className="h-4 w-4 group-hover:text-[#147D78]" />
              </div>
              <div className="mt-3 flex items-baseline justify-between gap-2">
                <span className="text-3xl font-semibold text-[#192F36]">{data.kpis.blocked}</span>
                <span className="text-[11px] font-medium text-red-700">Current snapshot</span>
              </div>
            </Card>
          </Link>

          <Link href="/app/cases?status=ready_for_human_review" className="block group animate-stagger-in" style={{ animationDelay: "90ms" }}>
            <Card className="p-4 hover:border-[#147D78]/40 hover:shadow-sm hover:-translate-y-0.5 transition-all duration-150">
              <div className="flex items-center justify-between text-xs font-medium text-[#718389]">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Ready for Human Review</span>
                </span>
                <ArrowUpRight className="h-4 w-4 group-hover:text-[#147D78]" />
              </div>
              <div className="mt-3 flex items-baseline justify-between gap-2">
                <span className="text-3xl font-semibold text-[#192F36]">{data.kpis.ready_for_human_review}</span>
                <span className="text-[11px] font-medium text-[#147D78]">Current snapshot</span>
              </div>
            </Card>
          </Link>

          <Link href="/app/tasks" className="block group animate-stagger-in" style={{ animationDelay: "135ms" }}>
            <Card className="p-4 hover:border-[#147D78]/40 hover:shadow-sm hover:-translate-y-0.5 transition-all duration-150">
              <div className="flex items-center justify-between text-xs font-medium text-[#718389]">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-amber-600" />
                  <span>Overdue tasks</span>
                </span>
                <ArrowUpRight className="h-4 w-4 group-hover:text-[#147D78]" />
              </div>
              <div className="mt-3 flex items-baseline justify-between gap-2">
                <span className="text-3xl font-semibold text-[#192F36]">{data.kpis.overdue_tasks}</span>
                <span className="text-[11px] font-medium text-amber-700">Current snapshot</span>
              </div>
            </Card>
          </Link>
        </div>
      )}

      {!loading && data?.period_metrics && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card className="px-4 py-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] text-[#718389]">New cases ({data.range_label})</div>
              <div className="text-xl font-semibold text-[#192F36]">{data.period_metrics.cases_created}</div>
            </div>
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#147D78]">Period</span>
          </Card>
          <Card className="px-4 py-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] text-[#718389]">Tasks completed ({data.range_label})</div>
              <div className="text-xl font-semibold text-[#192F36]">{data.period_metrics.tasks_completed}</div>
            </div>
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#147D78]">Period</span>
          </Card>
          <Card className="px-4 py-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] text-[#718389]">Documents uploaded ({data.range_label})</div>
              <div className="text-xl font-semibold text-[#192F36]">{data.period_metrics.documents_uploaded}</div>
            </div>
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#147D78]">Period</span>
          </Card>
          <Card className="px-4 py-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] text-[#718389]">Reviews acknowledged ({data.range_label})</div>
              <div className="text-xl font-semibold text-[#192F36]">{data.period_metrics.reviews_acknowledged}</div>
            </div>
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#147D78]">Period</span>
          </Card>
        </div>
      )}

      {/* Middle row */}
      {!loading && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-8 p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-semibold text-[#192F36]">Readiness activity</h2>
                <p className="text-xs text-[#718389]">{data.range_label} • Live workspace counts</p>
              </div>
            </div>
            {data.activity_series.length === 0 ? (
              <div className="h-60 flex flex-col items-center justify-center rounded-xl border border-dashed border-[#E3ECE9] bg-[#F4F7F6]/60 p-6 text-center">
                <p className="text-sm font-medium text-[#192F36]">No readiness activity yet</p>
                <p className="text-xs text-[#718389] mt-1 max-w-sm">
                  Activity will appear here once your team creates discharge cases and updates
                  checklist items.
                </p>
              </div>
            ) : (
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.activity_series}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E3ECE9" vertical={false} />
                    <XAxis dataKey="day" tick={{ fill: "#718389", fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fill: "#718389", fontSize: 12 }} axisLine={false} tickLine={false} />
                    <Tooltip />
                    <Bar dataKey="moved" name="Moved to review" fill="#147D78" radius={[8, 8, 0, 0]} />
                    <Bar dataKey="completed" name="Tasks completed" fill="#5BB5B0" radius={[8, 8, 0, 0]} />
                    <Bar dataKey="blocked" name="Blocked" fill="#D9E8E4" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>

          <div className="lg:col-span-4 flex flex-col gap-4">
            <Card className="p-5 bg-[#F0F8F5] border-[#CFE5DF]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wider text-[#105F5B] uppercase">
                  WardRelay Insight
                </span>
                <Sparkles className="h-4 w-4 text-[#147D78]" />
              </div>
              <p className="mt-2 text-sm text-[#192F36] leading-relaxed">{data.insight}</p>
              <button
                type="button"
                onClick={() => setCopilotOpen(true)}
                className="mt-3 text-xs font-semibold text-[#147D78] hover:text-[#105F5B]"
              >
                Open AI Copilot →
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
                    <span className="text-sm font-medium text-[#192F36]">
                      {data.needs_attention.overdue_tasks} tasks overdue
                    </span>
                  </div>
                  <span className="text-xs text-[#718389]">View →</span>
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
                  <span className="text-xs text-[#718389]">Review →</span>
                </Link>
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* Recent cases + Department workload */}
      {!loading && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8">
            {data.recent_cases.length === 0 ? (
              <EmptyState
                title="No cases yet"
                description="Create your first discharge case to begin coordinating administrative readiness across departments."
                action={
                  <>
                    <Link
                      href="/app/cases/new"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2 text-xs font-semibold text-white"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                      <span>Create your first case</span>
                    </Link>
                    <Link
                      href="/app/settings"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F4F7F6] px-4 py-2 text-xs font-semibold text-[#192F36]"
                    >
                      <Settings className="h-3.5 w-3.5" />
                      <span>Configure checklist rules</span>
                    </Link>
                    <Link
                      href="/app/settings"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F4F7F6] px-4 py-2 text-xs font-semibold text-[#192F36]"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>Invite your team</span>
                    </Link>
                  </>
                }
              />
            ) : (
              <Card className="p-5">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-base font-semibold text-[#192F36]">Recent discharge cases</h2>
                    <p className="text-xs text-[#718389]">Latest activity across departments</p>
                  </div>
                  <Link href="/app/cases" className="text-xs font-semibold text-[#147D78]">
                    View all cases
                  </Link>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#E3ECE9] text-[11px] font-semibold uppercase tracking-wider text-[#718389]">
                        <th className="pb-2.5 pr-4">Case / Patient</th>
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
                          className="cursor-pointer hover:bg-[#F0F8F5]/60"
                        >
                          <td className="py-3 pr-4">
                            <span className="font-semibold text-[#192F36]">{c.case_code}</span>{" "}
                            <span className="text-[#718389]">{c.patient_display_name}</span>
                          </td>
                          <td className="py-3 pr-4 text-[#718389]">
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
            )}
          </div>

          <Card className="lg:col-span-4 p-5">
            <h2 className="text-base font-semibold text-[#192F36]">Department workload</h2>
            <p className="text-xs text-[#718389] mb-4">Current open vs total tasks (Period completed: {data.range_label})</p>
            <div className="space-y-4">
              {data.department_workload.map((d) => {
                const pct = d.total > 0 ? Math.round((d.open / d.total) * 100) : 0;
                return (
                  <div key={d.department}>
                    <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                      <span className="text-[#192F36]">{d.department}</span>
                      <span className="text-[#718389]">
                        {d.open} open / {d.total}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[#E7F4F0] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#147D78] transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      )}

      {/* Bottom row */}
      {!loading && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-6 p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-semibold text-[#192F36]">Upcoming tasks</h2>
              <Link href="/app/tasks" className="text-xs font-semibold text-[#147D78]">
                Open board →
              </Link>
            </div>
            {data.upcoming_tasks.length === 0 ? (
              <p className="text-xs text-[#718389] py-4">
                No pending tasks. Tasks assigned to your department will appear here.
              </p>
            ) : (
              <div className="divide-y divide-[#E3ECE9]">
                {data.upcoming_tasks.map((t) => (
                  <div key={t.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#192F36] truncate">{t.title}</div>
                      <div className="text-xs text-[#718389]">
                        {t.case_code} • {t.department} • {t.assigned_to_name || "Unassigned"}
                      </div>
                    </div>
                    <StatusChip status={t.overdue ? "overdue" : t.priority} />
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="lg:col-span-6 p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-semibold text-[#192F36]">Recent updates</h2>
              <Link href="/app/audit" className="text-xs font-semibold text-[#147D78]">
                Audit log →
              </Link>
            </div>
            {data.recent_updates.length === 0 ? (
              <p className="text-xs text-[#718389] py-4">No workspace activity recorded yet.</p>
            ) : (
              <ul className="space-y-2.5">
                {data.recent_updates.map((ev) => (
                  <li key={ev.id} className="flex items-start justify-between gap-2 text-xs">
                    <div className="flex items-start gap-2">
                      <Activity className="h-3.5 w-3.5 text-[#147D78] mt-0.5 shrink-0" />
                      <div>
                        <span className="font-semibold text-[#192F36]">{ev.actor_name}</span>{" "}
                        <span className="text-[#718389]">{ev.summary}</span>
                      </div>
                    </div>
                    {ev.case_code && (
                      <Link href={`/app/cases/${ev.case_code}`} className="font-semibold text-[#147D78] shrink-0">
                        {ev.case_code}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
