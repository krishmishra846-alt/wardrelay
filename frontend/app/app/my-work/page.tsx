"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  ListChecks,
  RefreshCw,
} from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import {
  Breadcrumbs,
  Card,
  EmptyState,
  PageHeader,
  SkeletonBlock,
  StatusChip,
} from "@/components/ui/primitives";
import { useRole } from "@/components/providers/role-provider";

interface MyWorkTask {
  id: string;
  case_id: string;
  case_code: string | null;
  patient_label: string | null;
  ward: string | null;
  title: string;
  department: string;
  status: string;
  priority: string;
  assigned_to_name: string | null;
  due_at: string | null;
  is_overdue: boolean;
  assigned_to_me: boolean;
}

interface PendingConfirmation {
  id: string;
  case_id: string;
  case_code: string;
  patient_label: string;
  ward: string;
  rule_title: string;
  owner_department: string;
  status: string;
  blocker_reason: string | null;
  evidence_document_id: string | null;
}

interface ReadyCase {
  id: string;
  case_code: string;
  patient_label: string;
  ward: string;
  target_discharge_date: string | null;
  updated_at: string;
}

interface MyWorkResponse {
  user: {
    user_id: string;
    name: string;
    role: string;
    department: string;
    is_demo: boolean;
  };
  counts: {
    open_tasks: number;
    overdue_tasks: number;
    pending_confirmations: number;
    ready_for_review: number;
  };
  open_tasks: MyWorkTask[];
  pending_confirmations: PendingConfirmation[];
  ready_for_review_cases: ReadyCase[];
}

export default function MyWorkPage() {
  const { role } = useRole();
  const [data, setData] = useState<MyWorkResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<MyWorkResponse>("/api/v1/my-work");
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load your work queue.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<MyWorkResponse>("/api/v1/my-work")
      .then((res) => {
        if (active) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load your work queue.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [role]);

  async function handleTaskTransition(task: MyWorkTask, nextStatus: "in_progress" | "done") {
    setUpdatingTaskId(task.id);
    try {
      await apiFetch(`/api/v1/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: nextStatus,
          expected_status: task.status,
        }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update task status.");
    } finally {
      setUpdatingTaskId(null);
    }
  }

  return (
    <div className="space-y-6 animate-page-enter">
      <Breadcrumbs items={[{ label: "Overview", href: "/app/dashboard" }, { label: "My Work" }]} />

      <PageHeader
        title="My Work"
        subtitle={
          data
            ? `Focused queue for ${data.user.name} • ${data.user.department} (${data.user.role.replace("_", " ")})`
            : "Role-aware personal and department action queue."
        }
        actions={
          <button
            type="button"
            onClick={() => void load()}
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

      {loading && !data ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <SkeletonBlock key={i} className="h-24" />
          ))}
        </div>
      ) : data ? (
        <>
          {/* KPI Strip */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#718389]">Open Department Tasks</span>
                <ListChecks className="h-4 w-4 text-[#147D78]" />
              </div>
              <p className="mt-2 text-2xl font-semibold text-[#192F36]">{data.counts.open_tasks}</p>
            </Card>
            <Card className="p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#718389]">Overdue Tasks</span>
                <Clock className="h-4 w-4 text-red-600" />
              </div>
              <p className="mt-2 text-2xl font-semibold text-red-700">{data.counts.overdue_tasks}</p>
            </Card>
            <Card className="p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#718389]">Pending Confirmations</span>
                <FileCheck2 className="h-4 w-4 text-amber-600" />
              </div>
              <p className="mt-2 text-2xl font-semibold text-[#192F36]">
                {data.counts.pending_confirmations}
              </p>
            </Card>
            <Card className="p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#718389]">Ready for Human Review</span>
                <ClipboardCheck className="h-4 w-4 text-[#147D78]" />
              </div>
              <p className="mt-2 text-2xl font-semibold text-[#105F5B]">
                {data.counts.ready_for_review}
              </p>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Department / Personal Tasks */}
            <Card className="lg:col-span-7">
              <div className="flex items-center justify-between border-b border-[#E3ECE9] px-5 py-4">
                <div>
                  <h2 className="text-sm font-semibold text-[#192F36]">
                    Actionable Tasks ({data.open_tasks.length})
                  </h2>
                  <p className="text-xs text-[#718389]">
                    Ordered by overdue status, priority, and due date.
                  </p>
                </div>
                <Link
                  href="/app/tasks"
                  className="text-xs font-medium text-[#147D78] hover:text-[#105F5B]"
                >
                  Open full board →
                </Link>
              </div>
              <div className="divide-y divide-[#E3ECE9]">
                {data.open_tasks.length === 0 ? (
                  <div className="p-6">
                    <EmptyState
                      title="No open tasks in your queue"
                      description="All assigned and department tasks are currently completed."
                    />
                  </div>
                ) : (
                  data.open_tasks.map((task) => (
                    <div
                      key={task.id}
                      className="flex flex-col justify-between gap-3 px-5 py-4 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-[#192F36]">{task.title}</span>
                          {task.is_overdue && (
                            <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700">
                              Overdue
                            </span>
                          )}
                          {task.assigned_to_me && (
                            <span className="rounded-full bg-[#E7F4F0] px-2 py-0.5 text-[11px] font-medium text-[#105F5B]">
                              Assigned to you
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-[#718389]">
                          {task.case_code || "Case"} • {task.department} • Priority: {task.priority}
                          {task.assigned_to_name ? ` • Owner: ${task.assigned_to_name}` : ""}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {task.status === "todo" && (
                          <button
                            type="button"
                            disabled={updatingTaskId === task.id}
                            onClick={() => void handleTaskTransition(task, "in_progress")}
                            className="rounded-lg border border-[#E3ECE9] bg-white px-3 py-1.5 text-xs font-medium text-[#192F36] hover:bg-[#F0F8F5] disabled:opacity-50"
                          >
                            Start
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={updatingTaskId === task.id}
                          onClick={() => void handleTaskTransition(task, "done")}
                          className="rounded-lg bg-[#147D78] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#105F5B] disabled:opacity-50"
                        >
                          Mark Done
                        </button>
                        <Link
                          href={`/app/cases/${task.case_id}`}
                          className="rounded-lg p-1.5 text-[#718389] hover:bg-[#F0F8F5] hover:text-[#192F36]"
                          aria-label={`Open case ${task.case_code || ""}`}
                        >
                          <ArrowRight className="h-4 w-4" />
                        </Link>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Card>

            {/* Right column: Pending confirmations & Ready for review */}
            <div className="space-y-6 lg:col-span-5">
              <Card>
                <div className="border-b border-[#E3ECE9] px-5 py-4">
                  <h2 className="text-sm font-semibold text-[#192F36]">
                    Pending Checklist Confirmations ({data.pending_confirmations.length})
                  </h2>
                  <p className="text-xs text-[#718389]">
                    Unconfirmed rules belonging to your scope.
                  </p>
                </div>
                <div className="divide-y divide-[#E3ECE9]">
                  {data.pending_confirmations.length === 0 ? (
                    <div className="p-5 text-xs text-[#718389]">
                      No pending checklist confirmations in your department.
                    </div>
                  ) : (
                    data.pending_confirmations.slice(0, 6).map((item) => (
                      <Link
                        key={item.id}
                        href={`/app/cases/${item.case_id}/readiness`}
                        className="block px-5 py-3.5 transition-colors hover:bg-[#F4F7F6]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#192F36]">
                            {item.rule_title}
                          </span>
                          <StatusChip status={item.status} />
                        </div>
                        <p className="mt-1 text-xs text-[#718389]">
                          {item.case_code} • {item.ward} • {item.owner_department}
                        </p>
                        {item.blocker_reason && (
                          <p className="mt-1 text-[11px] text-amber-800">{item.blocker_reason}</p>
                        )}
                      </Link>
                    ))
                  )}
                </div>
              </Card>

              <Card>
                <div className="flex items-center justify-between border-b border-[#E3ECE9] px-5 py-4">
                  <div>
                    <h2 className="text-sm font-semibold text-[#192F36]">
                      Ready for Human Review ({data.ready_for_review_cases.length})
                    </h2>
                    <p className="text-xs text-[#718389]">
                      Packets awaiting authorized clinician acknowledgment.
                    </p>
                  </div>
                  <Link
                    href="/app/approvals"
                    className="text-xs font-medium text-[#147D78] hover:text-[#105F5B]"
                  >
                    Queue →
                  </Link>
                </div>
                <div className="divide-y divide-[#E3ECE9]">
                  {data.ready_for_review_cases.length === 0 ? (
                    <div className="p-5 text-xs text-[#718389]">
                      No cases currently awaiting human review.
                    </div>
                  ) : (
                    data.ready_for_review_cases.map((c) => (
                      <Link
                        key={c.id}
                        href="/app/approvals"
                        className="flex items-center justify-between px-5 py-3.5 transition-colors hover:bg-[#F4F7F6]"
                      >
                        <div>
                          <p className="text-xs font-semibold text-[#192F36]">
                            {c.case_code} • {c.patient_label}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[#718389]">{c.ward}</p>
                        </div>
                        <ArrowRight className="h-4 w-4 text-[#718389]" />
                      </Link>
                    ))
                  )}
                </div>
              </Card>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
