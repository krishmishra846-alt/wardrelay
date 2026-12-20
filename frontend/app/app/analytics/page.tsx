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
import { useRole } from "@/components/providers/role-provider";
import { Breadcrumbs, Card, PageHeader, SkeletonBlock } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api/client";

interface AnalyticsPayload {
  is_synthetic: boolean;
  cases_opened: number;
  moved_to_review: number;
  median_checklist_minutes: number;
  open_blockers: number;
  blockers_by_department: { department: string; blockers: number }[];
  movement_by_day: { day: string; count: number }[];
}

export default function AnalyticsPage() {
  const { role } = useRole();
  const [range, setRange] = useState<"today" | "7d" | "30d">("7d");
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    apiFetch<AnalyticsPayload>(`/api/v1/analytics/summary?range_days=${range}`, {}, role)
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {
        if (active) setData(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [range, role]);

  const handleExportCsv = () => {
    if (!data) return;
    const rows = [
      ["Metric", "Value"],
      ["Cases Opened (Synthetic)", String(data.cases_opened)],
      ["Moved to Human Review (Synthetic)", String(data.moved_to_review)],
      ["Median Checklist Time (min, Demo)", String(data.median_checklist_minutes)],
      ["Open Blockers (Synthetic)", String(data.open_blockers)],
      ...data.blockers_by_department.map((b) => [`Blockers - ${b.department}`, String(b.blockers)]),
    ];
    const csv = rows.map((r) => r.join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "wardrelay_synthetic_analytics.csv";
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
        subtitle="Track workflow throughput and bottlenecks. All demo metrics are synthetic."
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
                    range === tab.id ? "bg-[#192F36] text-white" : "text-[#73858A]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!data}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-4 py-2.5 text-sm font-medium text-[#192F36]"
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
              <div className="text-xs text-[#73858A]">Cases opened (Demo)</div>
              <div className="mt-2 text-3xl font-semibold text-[#192F36]">{data.cases_opened}</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[#73858A]">Moved to review (Demo)</div>
              <div className="mt-2 text-3xl font-semibold text-[#192F36]">
                {data.moved_to_review}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[#73858A]">Median checklist time (Demo)</div>
              <div className="mt-2 text-3xl font-semibold text-[#192F36]">
                {data.median_checklist_minutes} min
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[#73858A]">Open blockers (Demo)</div>
              <div className="mt-2 text-3xl font-semibold text-[#192F36]">{data.open_blockers}</div>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <Card className="lg:col-span-7 p-5">
              <h2 className="text-base font-semibold text-[#192F36]">
                Case movement by day (Synthetic Demo Data)
              </h2>
              <p className="text-xs text-[#73858A] mb-4">
                Counts from the current synthetic demo dataset
              </p>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.movement_by_day}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E3ECE9" vertical={false} />
                    <XAxis dataKey="day" tick={{ fill: "#73858A", fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "#73858A", fontSize: 12 }} axisLine={false} tickLine={false} />
                    <Tooltip />
                    <Bar dataKey="count" name="Cases" fill="#147D78" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="lg:col-span-5 p-5">
              <h2 className="text-base font-semibold text-[#192F36]">
                Blockers by department (Synthetic)
              </h2>
              <p className="text-xs text-[#73858A] mb-4">
                Unconfirmed administrative requirements
              </p>
              <div className="space-y-4">
                {data.blockers_by_department.map((b) => (
                  <div key={b.department}>
                    <div className="flex justify-between text-xs font-medium mb-1">
                      <span>{b.department}</span>
                      <span className="text-[#73858A]">{b.blockers}</span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-[#E7F4F0] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-amber-600"
                        style={{ width: `${Math.min(b.blockers * 25, 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
