"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  UserCheck,
} from "lucide-react";
import { useRole } from "@/components/providers/role-provider";
import {
  Breadcrumbs,
  Card,
  EmptyState,
  PageHeader,
  SkeletonBlock,
  StatusChip,
} from "@/components/ui/primitives";
import { ApiError, apiFetch } from "@/lib/api/client";
import type {
  DepartmentName,
  DischargeCase,
  TaskItem,
  TaskPriority,
  TaskStatus,
  TeamMember,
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
  const { role, user, toast } = useRole();
  const [filter, setFilter] = useState("all");
  const [viewMode, setViewMode] = useState<"board" | "table">("board");
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [cases, setCases] = useState<DischargeCase[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyTaskIds, setBusyTaskIds] = useState<Record<string, boolean>>({});
  const inFlightTasksRef = useRef<Set<string>>(new Set());
  const [showCreate, setShowCreate] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);

  const [newCaseId, setNewCaseId] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newDept, setNewDept] = useState<DepartmentName>("Nursing");
  const [newPriority, setNewPriority] = useState<TaskPriority>("high");
  const [newAssignee, setNewAssignee] = useState("");
  const [newDueDate, setNewDueDate] = useState("");
  const [creating, setCreating] = useState(false);

  const canAssign = role === "administrator" || role === "ward_coordinator";

  const load = useCallback(() => {
    const params = new URLSearchParams();
    if (filter === "mine") params.set("assigned_to_me", "true");
    else if (filter !== "all") params.set("department", filter);

    return Promise.all([
      apiFetch<TaskItem[]>(`/api/v1/tasks?${params.toString()}`),
      apiFetch<{ items: DischargeCase[] }>("/api/v1/cases?page_size=50"),
      apiFetch<TeamMember[]>("/api/v1/settings/team").catch(() => []),
    ])
      .then(([t, c, members]) => {
        setLoadError(null);
        setTasks(t);
        setCases(c.items);
        setTeam(members);
        setNewCaseId((prev) => prev || (c.items.length > 0 ? c.items[0].id : ""));
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : "Failed to load tasks";
        setLoadError(msg);
        toast(msg, "error");
      })
      .finally(() => setLoading(false));
  }, [filter, toast]);

  useEffect(() => {
    void load();
  }, [load, role]);

  const setTaskBusy = (taskId: string, busy: boolean) => {
    if (busy) inFlightTasksRef.current.add(taskId);
    else inFlightTasksRef.current.delete(taskId);
    setBusyTaskIds((prev) => {
      if (busy) return { ...prev, [taskId]: true };
      const copy = { ...prev };
      delete copy[taskId];
      return copy;
    });
  };

  const handleStatusChange = async (task: TaskItem, nextStatus: TaskStatus) => {
    if (inFlightTasksRef.current.has(task.id) || busyTaskIds[task.id]) return;

    const snapshot = tasks;
    setTaskBusy(task.id, true);

    // Optimistic transition with safe rollback on error
    setTasks((prev) =>
      prev.map((item) =>
        item.id === task.id
          ? {
              ...item,
              status: nextStatus,
              overdue: nextStatus === "done" ? false : item.overdue,
              completed_by: nextStatus === "done" ? user?.name || item.completed_by : null,
            }
          : item
      )
    );

    try {
      const updated = await apiFetch<TaskItem>(`/api/v1/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: nextStatus,
          expected_status: task.status,
          completion_note: nextStatus === "done" ? "Completed in WardRelay task board" : undefined,
        }),
      });
      setTasks((prev) => prev.map((item) => (item.id === task.id ? updated : item)));
      toast(`Task '${task.title}' moved to ${nextStatus.replace("_", " ")}.`, "success");
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("wardrelay:mutated"));
      }
      void load();
    } catch (err) {
      setTasks(snapshot);
      const msg = err instanceof Error ? err.message : "Failed to update task";
      toast(msg, "error");
      if (err instanceof ApiError && err.status === 409) {
        void load();
      }
    } finally {
      setTaskBusy(task.id, false);
    }
  };

  const handlePriorityChange = async (task: TaskItem, priority: TaskPriority) => {
    if (busyTaskIds[task.id]) return;
    setTaskBusy(task.id, true);
    try {
      const updated = await apiFetch<TaskItem>(`/api/v1/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ priority }),
      });
      setTasks((prev) => prev.map((item) => (item.id === task.id ? updated : item)));
      toast(`Updated priority to ${priority}.`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update priority", "error");
    } finally {
      setTaskBusy(task.id, false);
    }
  };

  const handleDueDateChange = async (task: TaskItem, dateValue: string) => {
    if (busyTaskIds[task.id] || !dateValue) return;
    setTaskBusy(task.id, true);
    try {
      const dueIso = new Date(`${dateValue}T17:00:00Z`).toISOString().replace(".000Z", "Z");
      const updated = await apiFetch<TaskItem>(`/api/v1/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ due_at: dueIso }),
      });
      setTasks((prev) => prev.map((item) => (item.id === task.id ? updated : item)));
      toast(`Updated due date to ${dateValue}.`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update due date", "error");
    } finally {
      setTaskBusy(task.id, false);
    }
  };

  const handleAssignTask = async (task: TaskItem, assigneeName: string) => {
    if (busyTaskIds[task.id] || !assigneeName.trim()) return;
    setTaskBusy(task.id, true);
    try {
      const matched = team.find((m) => m.name === assigneeName);
      const updated = await apiFetch<TaskItem>(`/api/v1/tasks/${task.id}/assign`, {
        method: "POST",
        body: JSON.stringify({
          assigned_to: matched ? matched.user_id : undefined,
          assigned_to_name: assigneeName.trim(),
        }),
      });
      setTasks((prev) => prev.map((item) => (item.id === task.id ? updated : item)));
      toast(`Assigned '${task.title}' to ${assigneeName}.`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to assign task", "error");
    } finally {
      setTaskBusy(task.id, false);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCaseId || !newTitle.trim()) {
      toast("Select a case and enter a task title.", "error");
      return;
    }
    setCreating(true);
    try {
      const dueIso = newDueDate
        ? new Date(`${newDueDate}T17:00:00Z`).toISOString().replace(".000Z", "Z")
        : undefined;
      await apiFetch("/api/v1/tasks", {
        method: "POST",
        body: JSON.stringify({
          case_id: newCaseId,
          title: newTitle.trim(),
          department: newDept,
          priority: newPriority,
          assigned_to_name: newAssignee.trim() || undefined,
          due_at: dueIso,
        }),
      });
      toast("Task created and audited.", "success");
      setNewTitle("");
      setNewAssignee("");
      setNewDueDate("");
      setShowCreate(false);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("wardrelay:mutated"));
      }
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create task", "error");
    } finally {
      setCreating(false);
    }
  };

  const columns: { key: TaskStatus; title: string; dot: string }[] = [
    { key: "todo", title: "TO DO", dot: "bg-amber-500" },
    { key: "in_progress", title: "IN PROGRESS", dot: "bg-sky-500" },
    { key: "done", title: "DONE", dot: "bg-emerald-600" },
  ];

  const assigneeOptions = Array.from(
    new Set([
      ...team.map((m) => m.name.replace(" (Demo)", "")),
      ...tasks.map((t) => t.assigned_to_name).filter((n): n is string => Boolean(n)),
    ])
  );

  return (
    <div className="space-y-5">
      <Breadcrumbs items={[{ label: "Overview", href: "/app/dashboard" }, { label: "Tasks" }]} />
      <PageHeader
        title="Task coordination"
        subtitle="Department owners, priorities and completion evidence in one place."
        actions={
          canAssign ? (
            <button
              type="button"
              disabled={cases.length === 0}
              onClick={() => setShowCreate((v) => !v)}
              className="inline-flex items-center gap-2 rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2.5 text-sm font-medium text-white min-h-[44px] disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              <span>Create task</span>
            </button>
          ) : null
        }
      />

      {showCreate && (
        <Card className="p-5">
          <form onSubmit={handleCreateTask} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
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
            <div className="lg:col-span-2">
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
            <div>
              <label className="block text-xs font-medium text-[#192F36] mb-1">Owner / Due</label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  list="wardrelay-assignees"
                  value={newAssignee}
                  onChange={(e) => setNewAssignee(e.target.value)}
                  placeholder="Assignee"
                  className="w-1/2 rounded-xl border border-[#E3ECE9] px-2.5 py-2 text-sm"
                />
                <input
                  type="date"
                  value={newDueDate}
                  onChange={(e) => setNewDueDate(e.target.value)}
                  className="w-1/2 rounded-xl border border-[#E3ECE9] px-2 py-2 text-xs"
                />
              </div>
              <datalist id="wardrelay-assignees">
                {assigneeOptions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
            <div className="flex gap-2">
              <select
                value={newPriority}
                onChange={(e) => setNewPriority(e.target.value as TaskPriority)}
                className="rounded-xl border border-[#E3ECE9] px-2.5 py-2 text-sm bg-white"
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
              <button
                type="submit"
                disabled={creating}
                className="flex-1 rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                {creating ? "Saving..." : "Save"}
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
      ) : loadError ? (
        <Card className="p-6 border-red-200 bg-red-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-red-900">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
            <div>
              <div className="font-semibold">Could not load department tasks</div>
              <div className="text-xs text-red-800 mt-0.5">{loadError}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void load();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-red-200 px-3.5 py-2 text-xs font-semibold text-red-800 hover:bg-red-100/60 shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry</span>
          </button>
        </Card>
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
                  <th className="py-3 px-4">Due</th>
                  <th className="py-3 px-4">Priority</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3ECE9]">
                {tasks.map((t) => {
                  const isBusy = Boolean(busyTaskIds[t.id]);
                  return (
                    <tr key={t.id} className="hover:bg-[#F0F8F5]/50">
                      <td className="py-3 px-5 font-medium text-[#192F36]">{t.title}</td>
                      <td className="py-3 px-4">
                        <Link href={`/app/cases/${t.case_code}`} className="font-semibold text-[#147D78]">
                          {t.case_code}
                        </Link>
                      </td>
                      <td className="py-3 px-4 text-[#718389]">{t.department}</td>
                      <td className="py-3 px-4 text-[#718389]">
                        {canAssign && t.status !== "done" ? (
                          <select
                            aria-label={`Assign ${t.title}`}
                            disabled={isBusy}
                            value={t.assigned_to_name || ""}
                            onChange={(e) => handleAssignTask(t, e.target.value)}
                            className="rounded-lg border border-[#E3ECE9] bg-white px-2 py-1 text-xs text-[#192F36] disabled:opacity-50"
                          >
                            <option value="">Unassigned</option>
                            {assigneeOptions.map((name) => (
                              <option key={name} value={name}>
                                {name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          t.assigned_to_name || "Unassigned"
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#718389] whitespace-nowrap">
                        {t.due_at ? t.due_at.slice(0, 10) : "—"}
                      </td>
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
                            disabled={isBusy}
                            onClick={() => handleStatusChange(t, "in_progress")}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E3ECE9] px-2.5 py-1 text-xs font-medium hover:bg-[#F0F8F5] disabled:opacity-60"
                          >
                            {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                            <span>{isBusy ? "Updating..." : "Start"}</span>
                          </button>
                        )}
                        {t.status !== "done" && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleStatusChange(t, "done")}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#147D78] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#105F5B] disabled:opacity-60"
                          >
                            {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                            <span>{isBusy ? "Saving..." : "Done"}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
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
                  colTasks.map((t) => {
                    const isBusy = Boolean(busyTaskIds[t.id]);
                    const isEditing = editingTaskId === t.id;
                    return (
                      <Card key={t.id} className="p-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-sm font-semibold text-[#192F36] leading-snug">
                            {t.title}
                          </div>
                          {t.overdue && t.status !== "done" && <StatusChip status="overdue" />}
                        </div>

                        <div className="text-xs text-[#718389] flex flex-wrap items-center gap-1.5">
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
                          {t.due_at && (
                            <>
                              <span>•</span>
                              <span className="inline-flex items-center gap-1">
                                <Calendar className="h-3 w-3" />
                                {t.due_at.slice(0, 10)}
                              </span>
                            </>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1">
                          <div className="flex items-center gap-1.5">
                            <StatusChip status={t.priority} />
                            {t.status !== "done" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setEditingTaskId(isEditing ? null : t.id)}
                                className="rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[#718389] hover:text-[#192F36] hover:bg-[#F4F7F6]"
                              >
                                {isEditing ? "Close" : "Edit"}
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            {t.status === "todo" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleStatusChange(t, "in_progress")}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-2.5 py-1 text-xs font-medium text-[#192F36] disabled:opacity-60"
                              >
                                {isBusy ? (
                                  <Loader2 className="h-3 w-3 animate-spin text-[#147D78]" />
                                ) : (
                                  <Play className="h-3 w-3 text-[#147D78]" />
                                )}
                                <span>{isBusy ? "Starting..." : "Start"}</span>
                              </button>
                            )}
                            {t.status !== "done" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleStatusChange(t, "done")}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#147D78] hover:bg-[#105F5B] px-2.5 py-1 text-xs font-medium text-white disabled:opacity-60"
                              >
                                {isBusy ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="h-3 w-3" />
                                )}
                                <span>{isBusy ? "Saving..." : "Done"}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {isEditing && t.status !== "done" && (
                          <div className="pt-2 border-t border-[#E3ECE9] grid grid-cols-2 gap-2 text-xs">
                            <div>
                              <label className="block text-[11px] text-[#718389] mb-0.5">Priority</label>
                              <select
                                disabled={isBusy}
                                value={t.priority}
                                onChange={(e) => handlePriorityChange(t, e.target.value as TaskPriority)}
                                className="w-full rounded-lg border border-[#E3ECE9] bg-white px-2 py-1 text-xs"
                              >
                                <option value="low">Low</option>
                                <option value="normal">Normal</option>
                                <option value="high">High</option>
                                <option value="urgent">Urgent</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] text-[#718389] mb-0.5">Due date</label>
                              <input
                                type="date"
                                disabled={isBusy}
                                value={t.due_at ? t.due_at.slice(0, 10) : ""}
                                onChange={(e) => handleDueDateChange(t, e.target.value)}
                                className="w-full rounded-lg border border-[#E3ECE9] px-2 py-1 text-xs"
                              />
                            </div>
                            {canAssign && (
                              <div className="col-span-2">
                                <label className="block text-[11px] text-[#718389] mb-0.5 flex items-center gap-1">
                                  <UserCheck className="h-3 w-3" />
                                  <span>Assign owner</span>
                                </label>
                                <select
                                  disabled={isBusy}
                                  value={t.assigned_to_name || ""}
                                  onChange={(e) => handleAssignTask(t, e.target.value)}
                                  className="w-full rounded-lg border border-[#E3ECE9] bg-white px-2 py-1 text-xs"
                                >
                                  <option value="">Unassigned</option>
                                  {assigneeOptions.map((name) => (
                                    <option key={name} value={name}>
                                      {name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </div>
                        )}

                        {t.completed_by && (
                          <div className="text-[11px] text-[#718389] flex items-center gap-1 pt-1 border-t border-[#E3ECE9]">
                            <Clock className="h-3 w-3" />
                            <span>Completed by {t.completed_by}</span>
                          </div>
                        )}
                      </Card>
                    );
                  })
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
