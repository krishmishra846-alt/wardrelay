"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Clock, Plus, Play } from "lucide-react";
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
import type {
  DepartmentName,
  DischargeCase,
  TaskItem,
  TaskPriority,
  TaskStatus,
} from "@/types/wardrelay";

const DEPT_FILTERS = [
  { label: "All tasks", value: "all" },
  { label: "My tasks", value: "mine" },
  { label: "Nursing", value: "Nursing" },
  { label: "Pharmacy", value: "Pharmacy" },
  { label: "Billing", value: "Billing" },
  { label: "Coordination", value: "Coordination" },
];

export default function TasksPage() {
  const { toast } = useRole();
  const [filter, setFilter] = useState("all");
  const [viewMode, setViewMode] = useState<"board" | "table">("board");
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [cases, setCases] = useState<DischargeCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  const [newCaseId, setNewCaseId] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newDept, setNewDept] = useState<DepartmentName>("Nursing");
  const [newPriority, setNewPriority] = useState<TaskPriority>("high");

  const load = () => {
    const params = new URLSearchParams();
    if (filter === "mine") params.set("assigned_to_me", "true");
    else if (filter !== "all") params.set("department", filter);

    Promise.all([
      apiFetch<TaskItem[]>(`/api/v1/tasks?${params.toString()}`),
      apiFetch<{ items: DischargeCase[] }>("/api/v1/cases?page_size=50"),
    ])
      .then(([t, c]) => {
        setTasks(t);
        setCases(c.items);
        if (!newCaseId && c.items.length > 0) setNewCaseId(c.items[0].id);
      })
      .catch(() => setTasks([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  const handleStatusChange = async (task: TaskItem, nextStatus: TaskStatus) => {
    try {
      await apiFetch(`/api/v1/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: nextStatus,
          completion_note: nextStatus === "done" ? "Completed in WardRelay task board" : undefined,
        }),
      });
      toast(`Task '${task.title}' moved to ${nextStatus.replace("_", " ")}.`, "success");
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Permission denied", "error");
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCaseId || !newTitle.trim()) {
      toast("Select a case and enter a task title.", "error");
      return;
    }
    try {
      await apiFetch("/api/v1/tasks", {
        method: "POST",
        body: JSON.stringify({
          case_id: newCaseId,
          title: newTitle.trim(),
          department: newDept,
          priority: newPriority,
        }),
      });
      toast("Task created and audited.", "success");
      setNewTitle("");
      setShowCreate(false);
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create task", "error");
    }
  };

  const columns: { key: TaskStatus; title: string; dot: string }[] = [
    { key: "todo", title: "TO DO", dot: "bg-amber-500" },
    { key: "in_progress", title: "IN PROGRESS", dot: "bg-sky-500" },
    { key: "done", title: "DONE", dot: "bg-emerald-600" },
  ];

  return (
    <div className="space-y-5">
      <Breadcrumbs items={[{ label: "Overview", href: "/app/dashboard" }, { label: "Tasks" }]} />
      <PageHeader
        title="Task coordination"
        subtitle="Department owners, priorities and completion evidence in one place."
        actions={
          <button
            type="button"
            disabled={cases.length === 0}
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-2 rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2.5 text-sm font-medium text-white min-h-[44px] disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            <span>Create task</span>
          </button>
        }
      />

      {showCreate && (
        <Card className="p-5">
          <form onSubmit={handleCreateTask} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-xs font-medium text-[#192F36] mb-1">Case</label>
              <select
                value={newCaseId}
                onChange={(e) => setNewCaseId(e.target.value)}
                className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white"
              >
                {cases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.case_code} — {c.patient_display_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#192F36] mb-1">Task title</label>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Confirm nursing handoff"
                className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#192F36] mb-1">Department</label>
              <select
                value={newDept}
                onChange={(e) => setNewDept(e.target.value as DepartmentName)}
                className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white"
              >
                <option value="Nursing">Nursing</option>
                <option value="Pharmacy">Pharmacy</option>
                <option value="Billing">Billing</option>
                <option value="Coordination">Coordination</option>
              </select>
            </div>
            <div className="flex gap-2">
              <select
                value={newPriority}
                onChange={(e) => setNewPriority(e.target.value as TaskPriority)}
                className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white"
              >
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
              <button
                type="submit"
                className="flex-1 rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2 text-sm font-semibold text-white"
              >
                Save
              </button>
            </div>
          </form>
        </Card>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {DEPT_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setFilter(f.value)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors min-h-[36px] ${
                filter === f.value
                  ? "bg-[#192F36] text-white"
                  : "bg-white border border-[#E3ECE9] text-[#718389] hover:text-[#192F36]"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="inline-flex rounded-xl border border-[#E3ECE9] bg-white p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setViewMode("board")}
            className={`rounded-lg px-3 py-1.5 font-medium ${
              viewMode === "board" ? "bg-[#192F36] text-white" : "text-[#718389]"
            }`}
          >
            Board
          </button>
          <button
            type="button"
            onClick={() => setViewMode("table")}
            className={`rounded-lg px-3 py-1.5 font-medium ${
              viewMode === "table" ? "bg-[#192F36] text-white" : "text-[#718389]"
            }`}
          >
            Table
          </button>
        </div>
      </div>

      {loading ? (
        <SkeletonBlock className="h-80" />
      ) : tasks.length === 0 ? (
        <EmptyState
          title="No pending tasks"
          description="Tasks assigned to your department will appear here once cases are created."
        />
      ) : viewMode === "table" ? (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#F4F7F6] border-b border-[#E3ECE9] text-[11px] font-semibold uppercase tracking-wider text-[#718389]">
                <tr>
                  <th className="py-3 px-5">Task</th>
                  <th className="py-3 px-4">Case</th>
                  <th className="py-3 px-4">Department</th>
                  <th className="py-3 px-4">Owner</th>
                  <th className="py-3 px-4">Priority</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3ECE9]">
                {tasks.map((t) => (
                  <tr key={t.id} className="hover:bg-[#F0F8F5]/50">
                    <td className="py-3 px-5 font-medium text-[#192F36]">{t.title}</td>
                    <td className="py-3 px-4">
                      <Link href={`/app/cases/${t.case_code}`} className="font-semibold text-[#147D78]">
                        {t.case_code}
                      </Link>
                    </td>
                    <td className="py-3 px-4 text-[#718389]">{t.department}</td>
                    <td className="py-3 px-4 text-[#718389]">{t.assigned_to_name || "Unassigned"}</td>
                    <td className="py-3 px-4">
                      <StatusChip status={t.overdue && t.status !== "done" ? "overdue" : t.priority} />
                    </td>
                    <td className="py-3 px-4">
                      <StatusChip status={t.status} />
                    </td>
                    <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                      {t.status === "todo" && (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(t, "in_progress")}
                          className="rounded-lg border border-[#E3ECE9] px-2.5 py-1 text-xs font-medium hover:bg-[#F0F8F5]"
                        >
                          Start
                        </button>
                      )}
                      {t.status !== "done" && (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(t, "done")}
                          className="rounded-lg bg-[#147D78] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#105F5B]"
                        >
                          Done
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {columns.map((col) => {
            const colTasks = tasks.filter((t) => t.status === col.key);
            return (
              <div
                key={col.key}
                className="rounded-2xl border border-[#E3ECE9] bg-white/70 p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-[#192F36]">
                    <span className={`h-2 w-2 rounded-full ${col.dot}`} />
                    <span>{col.title}</span>
                  </div>
                  <span className="text-xs font-medium text-[#718389]">{colTasks.length}</span>
                </div>

                {colTasks.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#E3ECE9] p-6 text-center text-xs text-[#718389]">
                    No tasks in {col.title.toLowerCase()}
                  </div>
                ) : (
                  colTasks.map((t) => (
                    <Card key={t.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-sm font-semibold text-[#192F36] leading-snug">
                          {t.title}
                        </div>
                        {t.overdue && t.status !== "done" && <StatusChip status="overdue" />}
                      </div>

                      <div className="text-xs text-[#718389] flex items-center gap-1.5">
                        <Link
                          href={`/app/cases/${t.case_code}`}
                          className="font-semibold text-[#147D78] hover:underline"
                        >
                          {t.case_code}
                        </Link>
                        <span>|</span>
                        <span>{t.department}</span>
                        {t.assigned_to_name && (
                          <>
                            <span>•</span>
                            <span>{t.assigned_to_name}</span>
                          </>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <StatusChip status={t.priority} />
                        <div className="flex items-center gap-1.5">
                          {t.status === "todo" && (
                            <button
                              type="button"
                              onClick={() => handleStatusChange(t, "in_progress")}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-2.5 py-1 text-xs font-medium text-[#192F36]"
                            >
                              <Play className="h-3 w-3 text-[#147D78]" />
                              <span>Start</span>
                            </button>
                          )}
                          {t.status !== "done" && (
                            <button
                              type="button"
                              onClick={() => handleStatusChange(t, "done")}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#147D78] hover:bg-[#105F5B] px-2.5 py-1 text-xs font-medium text-white"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              <span>Done</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {t.completed_by && (
                        <div className="text-[11px] text-[#718389] flex items-center gap-1 pt-1 border-t border-[#E3ECE9]">
                          <Clock className="h-3 w-3" />
                          <span>Completed by {t.completed_by}</span>
                        </div>
                      )}
                    </Card>
                  ))
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
