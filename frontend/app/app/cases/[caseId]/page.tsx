"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { FileUp, PlusCircle } from "lucide-react";
import { useRole } from "@/components/providers/role-provider";
import {
  Breadcrumbs,
  Card,
  SkeletonBlock,
  StatusChip,
} from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api/client";
import type {
  AuditEvent,
  CaseChecklistItem,
  CaseDocument,
  DischargeCase,
  TaskItem,
} from "@/types/wardrelay";

interface CaseDetailPayload {
  case: DischargeCase;
  documents: CaseDocument[];
  checklist_items: CaseChecklistItem[];
  tasks: TaskItem[];
  timeline: AuditEvent[];
}

export default function CaseDetailPage() {
  const params = useParams<{ caseId: string }>();
  const caseId = params.caseId;
  const router = useRouter();
  const { role, toast, setCopilotCaseCode } = useRole();

  const [data, setData] = useState<CaseDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"overview" | "activity">("overview");
  const [creatingTasks, setCreatingTasks] = useState(false);

  const load = () => {
    apiFetch<CaseDetailPayload>(`/api/v1/cases/${caseId}`, {}, role)
      .then((res) => {
        setData(res);
        setCopilotCaseCode(res.case.case_code);
      })
      .catch((err) => toast(err instanceof Error ? err.message : "Failed to load case", "error"))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, role]);

  const handleCreateTasksFromBlockers = async () => {
    if (!data) return;
    const blockers = data.checklist_items.filter(
      (i) => i.status !== "confirmed" && !data.tasks.some((t) => t.checklist_item_id === i.id)
    );
    if (blockers.length === 0) {
      toast("All unconfirmed items already have linked tasks.", "info");
      return;
    }
    setCreatingTasks(true);
    try {
      for (const b of blockers) {
        await apiFetch(
          "/api/v1/tasks",
          {
            method: "POST",
            body: JSON.stringify({
              case_id: data.case.id,
              title: `Resolve: ${b.title}`,
              department: b.owner_department === "Documents" ? "Coordination" : b.owner_department,
              priority: "high",
              checklist_item_id: b.id,
            }),
          },
          role
        );
      }
      toast(`Created ${blockers.length} department task(s) from blockers.`, "success");
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create tasks", "error");
    } finally {
      setCreatingTasks(false);
    }
  };

  if (loading || !data) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-24" />
        <SkeletonBlock className="h-64" />
      </div>
    );
  }

  const { case: c, documents, checklist_items, tasks, timeline } = data;
  const confirmedCount = checklist_items.filter((i) => i.status === "confirmed").length;
  const openTasks = tasks.filter((t) => t.status !== "done");
  const blockers = checklist_items.filter((i) => i.status !== "confirmed");

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: "Overview", href: "/app/dashboard" },
          { label: "Cases", href: "/app/cases" },
          { label: c.case_code },
        ]}
      />

      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold text-[#192F36]">
              {c.case_code} / {c.patient_display_name}
            </h1>
            <StatusChip status={c.status} />
          </div>
          <p className="text-xs text-[#73858A] mt-1">
            Synthetic patient code {c.patient_code} | {c.ward} / Bed {c.bed} | Coordinator:{" "}
            {c.assigned_coordinator}
          </p>
        </div>
        <Link
          href={`/app/cases/${c.case_code}/documents`}
          className="inline-flex items-center gap-2 rounded-xl bg-[#147D78] hover:bg-[#0F625F] px-4 py-2.5 text-sm font-medium text-white min-h-[44px]"
        >
          <FileUp className="h-4 w-4" />
          <span>Upload document</span>
        </Link>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-[#E3ECE9] overflow-x-auto">
        <button
          type="button"
          onClick={() => setTab("overview")}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap ${
            tab === "overview"
              ? "border-[#147D78] text-[#0F625F]"
              : "border-transparent text-[#73858A] hover:text-[#192F36]"
          }`}
        >
          Overview
        </button>
        <Link
          href={`/app/cases/${c.case_code}/documents`}
          className="px-4 py-2.5 text-sm font-medium border-b-2 border-transparent text-[#73858A] hover:text-[#192F36] whitespace-nowrap"
        >
          Documents ({documents.length})
        </Link>
        <Link
          href={`/app/cases/${c.case_code}/readiness`}
          className="px-4 py-2.5 text-sm font-medium border-b-2 border-transparent text-[#73858A] hover:text-[#192F36] whitespace-nowrap"
        >
          Readiness ({confirmedCount}/{checklist_items.length})
        </Link>
        <button
          type="button"
          onClick={() => setTab("activity")}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap ${
            tab === "activity"
              ? "border-[#147D78] text-[#0F625F]"
              : "border-transparent text-[#73858A] hover:text-[#192F36]"
          }`}
        >
          Activity ({timeline.length})
        </button>
      </div>

      {tab === "overview" ? (
        <>
          {/* Summary KPI row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="p-4">
              <div className="text-xs text-[#73858A]">Checklist complete</div>
              <div className="mt-2 text-2xl font-semibold text-[#192F36]">
                {confirmedCount} / {checklist_items.length}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[#73858A]">Documents</div>
              <div className="mt-2 text-2xl font-semibold text-[#192F36]">{documents.length}</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[#73858A]">Open tasks</div>
              <div className="mt-2 text-2xl font-semibold text-[#192F36]">{openTasks.length}</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[#73858A]">Last updated</div>
              <div className="mt-2 text-lg font-semibold text-[#192F36]">
                {c.updated_at.slice(11, 16)} UTC
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <Card className="lg:col-span-7 p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-base font-semibold text-[#192F36]">Readiness overview</h2>
                <Link
                  href={`/app/cases/${c.case_code}/readiness`}
                  className="text-xs font-semibold text-[#147D78] hover:text-[#0F625F]"
                >
                  Open checklist →
                </Link>
              </div>
              <div className="divide-y divide-[#E3ECE9]">
                {checklist_items.map((item) => (
                  <div key={item.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-medium text-[#192F36]">{item.title}</div>
                      <div className="text-xs text-[#73858A]">{item.owner_department}</div>
                    </div>
                    <StatusChip status={item.status} />
                  </div>
                ))}
              </div>
            </Card>

            <Card className="lg:col-span-5 p-5 bg-[#F0F8F5] border-[#CFE5DF] flex flex-col justify-between">
              <div>
                <h2 className="text-base font-semibold text-[#192F36]">Next best actions</h2>
                <p className="mt-2 text-sm text-[#192F36]/80">
                  {blockers.length > 0
                    ? `${blockers.length} administrative requirement(s) still need confirmation or department task completion before clinician review.`
                    : "All active checklist rules are human-confirmed. This case is ready for clinician review acknowledgement."}
                </p>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {blockers.length > 0 ? (
                  <button
                    type="button"
                    disabled={creatingTasks}
                    onClick={handleCreateTasksFromBlockers}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#147D78] hover:bg-[#0F625F] px-4 py-2.5 text-sm font-medium text-white min-h-[40px]"
                  >
                    <PlusCircle className="h-4 w-4" />
                    <span>{creatingTasks ? "Creating..." : "Create tasks from blockers"}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => router.push("/app/approvals")}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#147D78] hover:bg-[#0F625F] px-4 py-2.5 text-sm font-medium text-white min-h-[40px]"
                  >
                    <span>Go to Human Review Queue</span>
                  </button>
                )}
              </div>
            </Card>
          </div>
        </>
      ) : null}

      {/* Recent activity */}
      <Card className="p-5">
        <h2 className="text-base font-semibold text-[#192F36] mb-3">Recent activity</h2>
        {timeline.length === 0 ? (
          <p className="text-xs text-[#73858A]">No audit events recorded yet.</p>
        ) : (
          <ul className="space-y-3">
            {timeline.map((ev) => (
              <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2.5">
                  <span className="h-2 w-2 rounded-full bg-[#147D78]" />
                  <span className="font-mono text-[#73858A]">
                    {ev.created_at.slice(11, 19)}
                  </span>
                  <span className="font-semibold text-[#192F36]">{ev.actor_name}</span>
                  <span className="text-[#192F36]/80">{ev.summary}</span>
                </div>
                {ev.is_mock && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                    Demo / Mock AI
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
