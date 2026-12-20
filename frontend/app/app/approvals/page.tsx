"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, RotateCcw, ShieldAlert } from "lucide-react";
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

interface ApprovalQueueItem {
  case: DischargeCase;
  confirmed_count: number;
  total_count: number;
  latest_review: { action: string; reason: string | null; actor_name: string } | null;
}

interface ApprovalsPayload {
  waiting_count: number;
  acknowledged_count: number;
  returned_count: number;
  items: ApprovalQueueItem[];
}

export default function ApprovalsPage() {
  const { role, toast } = useRole();
  const [data, setData] = useState<ApprovalsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [returnTarget, setReturnTarget] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = () => {
    apiFetch<ApprovalsPayload>("/api/v1/approvals")
      .then((res) => setData(res))
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [role]);

  const handleAcknowledge = async (caseCode: string) => {
    setBusyId(caseCode);
    try {
      await apiFetch(`/api/v1/cases/${caseCode}/review-event`, {
        method: "POST",
        body: JSON.stringify({ action: "acknowledged" }),
      });
      toast(`Review acknowledged for ${caseCode}. Audit event recorded.`, "success");
      if (typeof window !== "undefined") window.dispatchEvent(new Event("wardrelay:mutated"));
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Action failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleReturn = async (caseCode: string) => {
    if (!returnReason.trim()) {
      toast("A reason is required to return a packet for administrative follow-up.", "error");
      return;
    }
    setBusyId(caseCode);
    try {
      await apiFetch(`/api/v1/cases/${caseCode}/review-event`, {
        method: "POST",
        body: JSON.stringify({ action: "returned", reason: returnReason.trim() }),
      });
      toast(`Returned ${caseCode} for administrative follow-up.`, "info");
      if (typeof window !== "undefined") window.dispatchEvent(new Event("wardrelay:mutated"));
      setReturnTarget(null);
      setReturnReason("");
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Action failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  const isClinician = role === "clinician";

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[{ label: "Overview", href: "/app/dashboard" }, { label: "Approvals" }]}
      />
      <PageHeader
        title="Human review queue"
        subtitle="Review readiness packets. This is an acknowledgement workflow, not discharge authorization."
      />

      {loading || !data ? (
        <SkeletonBlock className="h-64" />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Card className="p-4">
              <div className="text-xs text-[#73858A]">Waiting review</div>
              <div className="mt-2 text-3xl font-semibold text-[#192F36]">{data.waiting_count}</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[#73858A]">Returned to team</div>
              <div className="mt-2 text-3xl font-semibold text-[#192F36]">{data.returned_count}</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[#73858A]">Acknowledged</div>
              <div className="mt-2 text-3xl font-semibold text-[#192F36]">
                {data.acknowledged_count}
              </div>
            </Card>
          </div>

          {data.items.length === 0 ? (
            <EmptyState
              title="No packets waiting in the review queue"
              description="Cases move here once all active administrative checklist requirements are human-confirmed."
            />
          ) : (
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#F4F7F6] border-b border-[#E3ECE9] text-[11px] font-semibold uppercase tracking-wider text-[#73858A]">
                    <tr>
                      <th className="py-3 px-5">Case</th>
                      <th className="py-3 px-4">Evidence Summary</th>
                      <th className="py-3 px-4">Coordinator</th>
                      <th className="py-3 px-4">Queue State</th>
                      <th className="py-3 px-4 text-right">Clinician Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3ECE9]">
                    {data.items.map((item) => (
                      <React.Fragment key={item.case.id}>
                        <tr className="hover:bg-[#F0F8F5]/50">
                          <td className="py-3.5 px-5">
                            <Link
                              href={`/app/cases/${item.case.case_code}/readiness`}
                              className="font-semibold text-[#147D78] hover:underline"
                            >
                              {item.case.case_code}
                            </Link>{" "}
                            <span className="text-[#192F36]">{item.case.patient_display_name}</span>
                          </td>
                          <td className="py-3.5 px-4 text-[#192F36]">
                            {item.confirmed_count}/{item.total_count} confirmed
                          </td>
                          <td className="py-3.5 px-4 text-[#73858A]">
                            {item.case.assigned_coordinator}
                          </td>
                          <td className="py-3.5 px-4">
                            <StatusChip status={item.case.status} />
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-2">
                            {isClinician && item.case.status === "ready_for_human_review" ? (
                              <>
                                <button
                                  type="button"
                                  disabled={busyId === item.case.case_code}
                                  onClick={() => handleAcknowledge(item.case.case_code)}
                                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#147D78] hover:bg-[#0F625F] px-3 py-1.5 text-xs font-semibold text-white"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  <span>Acknowledge review</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setReturnTarget(item.case.case_code)}
                                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 px-3 py-1.5 text-xs font-semibold text-amber-900"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  <span>Return</span>
                                </button>
                              </>
                            ) : (
                              <Link
                                href={`/app/cases/${item.case.case_code}/readiness`}
                                className="inline-flex items-center rounded-xl border border-[#E3ECE9] px-3 py-1.5 text-xs font-medium text-[#192F36] hover:bg-[#F4F7F6]"
                              >
                                Inspect packet
                              </Link>
                            )}
                          </td>
                        </tr>
                        {returnTarget === item.case.case_code && (
                          <tr className="bg-amber-50/60">
                            <td colSpan={5} className="px-5 py-3">
                              <div className="flex flex-col sm:flex-row gap-2 items-center">
                                <input
                                  type="text"
                                  value={returnReason}
                                  onChange={(e) => setReturnReason(e.target.value)}
                                  placeholder="Required reason for returning packet for administrative follow-up..."
                                  className="flex-1 w-full rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleReturn(item.case.case_code)}
                                  className="rounded-xl bg-amber-700 hover:bg-amber-800 px-3.5 py-2 text-xs font-semibold text-white"
                                >
                                  Confirm return
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setReturnTarget(null)}
                                  className="rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-xs"
                                >
                                  Cancel
                                </button>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}

      <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2">
        <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
        <div>
          <strong>Human checkpoint:</strong> Authorized clinician reviews the packet and records
          acknowledgement or returns it for administrative follow-up. WardRelay never makes a
          clinical decision or discharge authorization. Switch to the <strong>Clinician</strong>{" "}
          demo role to perform review acknowledgement.
        </div>
      </div>
    </div>
  );
}
