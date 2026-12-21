"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { CheckCircle2, FileText, PlusCircle, RefreshCw } from "lucide-react";
import { useRole } from "@/components/providers/role-provider";
import {
  Breadcrumbs,
  Card,
  PageHeader,
  SkeletonBlock,
  StatusChip,
} from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api/client";
import type { CaseChecklistItem, CaseStatus } from "@/types/wardrelay";

interface RecommendedTask {
  case_id: string;
  case_code: string;
  checklist_item_id: string;
  title: string;
  department: string;
  recommended_priority: string;
  reason: string;
}

interface ReadinessPayload {
  case_id: string;
  case_code: string;
  status: CaseStatus;
  confirmed_count: number;
  total_required: number;
  readiness_explanation?: string;
  recommended_tasks?: RecommendedTask[];
  items: CaseChecklistItem[];
}

export default function CaseReadinessPage() {
  const params = useParams<{ caseId: string }>();
  const caseId = params.caseId;
  const { role, toast } = useRole();

  const [data, setData] = useState<ReadinessPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = () => {
    apiFetch<ReadinessPayload>(`/api/v1/cases/${caseId}/readiness`)
      .then((res) => setData(res))
      .catch((err) => toast(err instanceof Error ? err.message : "Failed to load readiness", "error"))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, role]);

  const handleConfirm = async (itemId: string) => {
    setBusyId(itemId);
    try {
      await apiFetch(`/api/v1/checklist-items/${itemId}/confirm`, {
        method: "POST",
        body: JSON.stringify({ status: "confirmed" }),
      });
      toast("Requirement confirmed by human attestation.", "success");
      if (typeof window !== "undefined") window.dispatchEvent(new Event("wardrelay:mutated"));
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Permission denied or confirmation failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateTask = async (item: CaseChecklistItem) => {
    if (!data) return;
    setBusyId(item.id);
    try {
      await apiFetch("/api/v1/tasks", {
        method: "POST",
        body: JSON.stringify({
          case_id: data.case_id,
          title: `Confirm: ${item.title}`,
          department: item.owner_department === "Documents" ? "Coordination" : item.owner_department,
          priority: "high",
          checklist_item_id: item.id,
        }),
      });
      toast(`Created ${item.owner_department} task for ${item.title}.`, "success");
      if (typeof window !== "undefined") window.dispatchEvent(new Event("wardrelay:mutated"));
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create task", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleRecheck = async () => {
    setBusyId("recheck");
    try {
      const res = await apiFetch<ReadinessPayload>(`/api/v1/cases/${caseId}/readiness/recheck`, {
        method: "POST",
      });
      setData(res);
      toast(`Readiness re-evaluated: ${res.status.replace(/_/g, " ")}`, "info");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Recheck failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  if (loading || !data) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-24" />
        <SkeletonBlock className="h-80" />
      </div>
    );
  }

  const pct =
    data.total_required > 0
      ? Math.round((data.confirmed_count / data.total_required) * 100)
      : 0;

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: "Overview", href: "/app/dashboard" },
          { label: "Cases", href: "/app/cases" },
          { label: data.case_code, href: `/app/cases/${data.case_code}` },
          { label: "Readiness" },
        ]}
      />

      <PageHeader
        title="Readiness checklist"
        subtitle="Rules are configured by the hospital. AI extraction does not approve checklist items."
        actions={
          <button
            type="button"
            disabled={busyId === "recheck"}
            onClick={handleRecheck}
            className="inline-flex items-center gap-2 rounded-xl bg-[#147D78] hover:bg-[#0F625F] px-4 py-2.5 text-sm font-medium text-white min-h-[44px]"
          >
            <RefreshCw className="h-4 w-4" />
            <span>Re-evaluate readiness</span>
          </button>
        }
      />

      {/* Progress card */}
      <Card className="p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-sm font-semibold text-[#192F36]">
            {data.confirmed_count} of {data.total_required} requirements confirmed
          </div>
          <div className="w-full sm:w-56 h-2.5 rounded-full bg-[#E7F4F0] overflow-hidden">
            <div
              className="h-full rounded-full bg-[#147D78] transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      </Card>

      {/* Checklist items */}
      <div className="space-y-3">
        {data.items.map((item) => (
          <Card key={item.id} className="p-4 sm:p-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-[#192F36]">{item.title}</span>
                  <StatusChip status={item.status} />
                </div>
                <div className="text-xs text-[#73858A]">
                  {item.owner_department} | {item.description}
                </div>
                {item.evidence_label && (
                  <div className="text-xs text-[#192F36] flex flex-wrap items-center gap-2 pt-1">
                    <Link
                      href={`/app/documents/${item.evidence_document_id}/review`}
                      className="inline-flex items-center gap-1 font-medium text-[#147D78] hover:underline"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>
                        {item.evidence_label}
                        {item.evidence_page ? ` (p.${item.evidence_page})` : ""}
                      </span>
                    </Link>
                    {item.evidence_snippet && (
                      <span className="text-[#73858A] italic">“{item.evidence_snippet}”</span>
                    )}
                  </div>
                )}
                {item.confirmed_by && (
                  <div className="text-[11px] text-emerald-800 pt-0.5">
                    Confirmed by <strong>{item.confirmed_by}</strong> at{" "}
                    {item.confirmed_at?.replace("T", " ").slice(0, 16)} UTC
                  </div>
                )}
                {item.blocker_reason && item.status !== "confirmed" && (
                  <div className="text-[11px] text-amber-800 pt-0.5">{item.blocker_reason}</div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {item.status !== "confirmed" && (
                  <>
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => handleCreateTask(item)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F4F7F6] px-3 py-2 text-xs font-semibold text-[#192F36]"
                    >
                      <PlusCircle className="h-3.5 w-3.5 text-[#147D78]" />
                      <span>Create task</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => handleConfirm(item.id)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#147D78] hover:bg-[#0F625F] px-3.5 py-2 text-xs font-semibold text-white"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Confirm item</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>

      {/* Outcome Banner */}
      <Card
        className={`p-4 ${
          data.status === "ready_for_human_review" || data.status === "review_acknowledged"
            ? "bg-emerald-50 border-emerald-200"
            : "bg-[#F0F8F5] border-[#CFE5DF]"
        }`}
      >
        <div className="text-xs font-semibold uppercase tracking-wider text-[#0F625F]">
          Current outcome: {data.status.replace(/_/g, " ").toUpperCase()}
        </div>
        <p className="mt-1 text-xs text-[#192F36]">
          {data.readiness_explanation ||
            (data.status === "ready_for_human_review"
              ? "Every active administrative rule is human-confirmed. Proceed to the Human Review Queue for clinician acknowledgement."
              : data.status === "review_acknowledged"
              ? "Clinician review has been acknowledged for this packet."
              : "When all configured requirements are human-confirmed, status moves to Ready for Human Review.")}
        </p>
      </Card>

      {data.recommended_tasks && data.recommended_tasks.length > 0 && (
        <Card className="p-4 border-[#CFE5DF] bg-white space-y-2.5">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#105F5B]">
            Recommended Next Department Tasks ({data.recommended_tasks.length})
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {data.recommended_tasks.map((rec) => {
              const item = data.items.find((i) => i.id === rec.checklist_item_id);
              return (
                <div
                  key={rec.checklist_item_id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-semibold text-[#192F36]">{rec.title}</div>
                    <div className="text-[#73858A] mt-0.5">
                      {rec.department} • Priority: {rec.recommended_priority} • {rec.reason}
                    </div>
                  </div>
                  {item && (
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => handleCreateTask(item)}
                      className="rounded-lg bg-[#147D78] hover:bg-[#0F625F] px-3 py-1.5 text-xs font-semibold text-white shrink-0 disabled:opacity-60"
                    >
                      Create
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
