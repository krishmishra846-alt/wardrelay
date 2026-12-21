"use client";

import React, { useEffect, useState } from "react";
import { Download } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Breadcrumbs,
  Card,
  EmptyState,
  PageHeader,
  SkeletonBlock,
} from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api/client";

interface AnalyticsPayload {
  range_days: "today" | "7d" | "30d";
  cases_opened: number;
  moved_to_review: number;
  median_checklist_minutes: number | null;
  open_blockers: number;
  blockers_by_department: { department: string; blockers: number }[];
  tasks_completed_by_department?: { department: string; completed: number; open: number }[];
  cases_by_status?: { status: string; count: number }[];
  movement_by_day: { day: string; count: number }[];
}

export default function AnalyticsPage() {
  const [range, setRange] = useState<"today" | "7d" | "30d">("7d");
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    apiFetch<AnalyticsPayload>(`/api/v1/analytics/summary?range_days=${range}`, {
      signal: controller.signal,
    })
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active && !(err instanceof Error && err.message === "Request was cancelled.")) {
          setData(null);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [range]);

  const handleExportCsv = () => {
    if (!data) return;
    const rows = [
      ["Metric", "Value"],
      ["Cases Opened", String(data.cases_opened)],
      ["Moved to Human Review", String(data.moved_to_review)],
      [
        "Median Checklist Time (min)",
        data.median_checklist_minutes !== null ? String(data.median_checklist_minutes) : "N/A",
      ],
      ["Open Blockers", String(data.open_blockers)],
      ...data.blockers_by_department.map((b) => [`Blockers - ${b.department}`, String(b.blockers)]),
    ];
    const csv = rows.map((r) => r.join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `wardrelay_analytics_${range}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[{ label: "Overview", href: "/app/dashboard" }, { label: "Analytics" }]}
      />
      <PageHeader
        title="Operations analytics"
        subtitle="Track workflow throughput and administrative bottlenecks from live workspace records."
        actions={
          <div className="flex flex-wrap items-center gap-2">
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
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    range === tab.id ? "bg-[#192F36] text-white" : "text-[#718389]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!data || data.cases_opened === 0}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-4 py-2.5 text-sm font-medium text-[#192F36] disabled:opacity-50"
            >
              <Download className="h-4 w-4 text-[#147D78]" />
              <span>Export CSV</span>
            </button>
          </div>
        }
      />

      {loading || !data ? (
        <SkeletonBlock className="h-72" />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="p-4">
              <div className="text-xs text-[#718389]">Cases opened</div>
              <div className="mt-2 text-3xl font-semibold text-[#192F36]">{data.cases_opened}</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[#718389]">Moved to review</div>
              <div className="mt-2 text-3xl font-semibold text-[#192F36]">
                {data.moved_to_review}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[#718389]">Median checklist time</div>
              <div className="mt-2 text-3xl font-semibold text-[#192F36]">
                {data.median_checklist_minutes !== null ? `${data.median_checklist_minutes} min` : "—"}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[#718389]">Open blockers</div>
              <div className="mt-2 text-3xl font-semibold text-[#192F36]">{data.open_blockers}</div>
            </Card>
          </div>

          {data.cases_opened === 0 ? (
            <EmptyState
              title="Analytics will appear when your workspace has operational activity"
              description="Once cases are created and checklist items are reviewed, throughput and department blocker charts will populate automatically."
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <Card className="lg:col-span-7 p-5">
                <h2 className="text-base font-semibold text-[#192F36]">Case movement by day</h2>
                <p className="text-xs text-[#718389] mb-4">Live counts from your hospital</p>
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.movement_by_day}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E3ECE9" vertical={false} />
                      <XAxis dataKey="day" tick={{ fill: "#718389", fontSize: 12 }} axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fill: "#718389", fontSize: 12 }} axisLine={false} tickLine={false} />
                      <Tooltip />
                      <Bar dataKey="count" name="Cases" fill="#147D78" radius={[8, 8, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="lg:col-span-5 p-5">
                <h2 className="text-base font-semibold text-[#192F36]">Blockers by department</h2>
                <p className="text-xs text-[#718389] mb-4">
                  Unconfirmed administrative requirements
                </p>
                <div className="space-y-4">
                  {data.blockers_by_department.map((b) => (
                    <div key={b.department}>
                      <div className="flex justify-between text-xs font-medium mb-1">
                        <span>{b.department}</span>
                        <span className="text-[#718389]">{b.blockers}</span>
                      </div>
                      <div className="h-2.5 w-full rounded-full bg-[#E7F4F0] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-amber-600"
                          style={{ width: `${Math.min(b.blockers * 20, 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </Card>

              {data.tasks_completed_by_department && (
                <Card className="lg:col-span-6 p-5">
                  <h2 className="text-base font-semibold text-[#192F36]">
                    Tasks completed by department
                  </h2>
                  <p className="text-xs text-[#718389] mb-4">
                    Persisted task completion vs open workload
                  </p>
                  <div className="space-y-3">
                    {data.tasks_completed_by_department.map((row) => (
                      <div key={row.department} className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[#192F36]">{row.department}</span>
                        <span className="text-[#718389]">
                          <strong className="text-[#147D78]">{row.completed}</strong> done •{" "}
                          <strong>{row.open}</strong> open
                        </span>
                      </div>
                    ))}
                  </div>
                </Card>
              )}

              {data.cases_by_status && (
                <Card className="lg:col-span-6 p-5">
                  <h2 className="text-base font-semibold text-[#192F36]">Cases by workflow status</h2>
                  <p className="text-xs text-[#718389] mb-4">
                    Current readiness distribution across active cases
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {data.cases_by_status.map((s) => (
                      <div
                        key={s.status}
                        className="rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 px-3 py-2"
                      >
                        <div className="text-[11px] text-[#718389] capitalize">
                          {s.status.replace(/_/g, " ")}
                        </div>
                        <div className="text-lg font-semibold text-[#192F36] mt-0.5">{s.count}</div>
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
