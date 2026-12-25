"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCheck, Inbox, Send, UserCheck } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { ROLE_META, useRole } from "@/components/providers/role-provider";
import { HmsBadge, HmsCard, HmsError, HmsPageHeader } from "@/components/hms/hms-ui";
import type {
  HmsDepartment,
  HmsDepartmentOrder,
  HmsDepartmentStaff,
  HmsPatient,
} from "@/types/hms";

const PRIORITY_STYLES: Record<string, string> = {
  low: "bg-slate-100 text-slate-700 border-slate-200",
  normal: "bg-[#E7F4F0] text-[#105F5B] border-[#CFE5DF]",
  high: "bg-amber-50 text-amber-800 border-amber-200",
  urgent: "bg-red-50 text-red-700 border-red-200",
};

export function SendDepartmentOrderCard({
  onSent,
  compact = false,
}: {
  onSent?: (order: HmsDepartmentOrder) => void;
  compact?: boolean;
}) {
  const { role, toast } = useRole();
  const canSend = role === "administrator" || role === "ward_coordinator" || role === "clinician";

  const [departments, setDepartments] = useState<HmsDepartment[]>([]);
  const [staff, setStaff] = useState<HmsDepartmentStaff[]>([]);
  const [patients, setPatients] = useState<HmsPatient[]>([]);

  const [targetDept, setTargetDept] = useState("");
  const [recipientId, setRecipientId] = useState("");
  const [relatedPatientId, setRelatedPatientId] = useState("");
  const [subject, setSubject] = useState("");
  const [messageBody, setMessageBody] = useState("");
  const [priority, setPriority] = useState<"low" | "normal" | "high" | "urgent">("normal");
  const [dueAt, setDueAt] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [successNote, setSuccessNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const t = setTimeout(() => {
      Promise.all([
        apiFetch<HmsDepartment[]>("/api/v1/hms/departments"),
        apiFetch<HmsPatient[]>("/api/v1/hms/patients"),
      ])
        .then(([depts, pats]) => {
          if (!active) return;
          setDepartments(depts);
          setPatients(pats);
          if (depts.length > 0) {
            setTargetDept((prev) => prev || depts[0].name);
          }
        })
        .catch(() => {});
    }, 0);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, []);

  useEffect(() => {
    if (!targetDept) return;
    let active = true;
    const t = setTimeout(() => {
      apiFetch<HmsDepartmentStaff[]>(
        `/api/v1/hms/departments/staff?department=${encodeURIComponent(targetDept)}`
      )
        .then((rows) => {
          if (!active) return;
          setStaff(rows);
          setRecipientId(rows[0]?.user_id || "");
        })
        .catch(() => {
          if (active) {
            setStaff([]);
            setRecipientId("");
          }
        });
    }, 0);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [targetDept]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessNote(null);
    if (!targetDept || !recipientId) {
      setErrorMsg("Select a target department and a specific active staff member.");
      return;
    }
    if (!subject.trim() || !messageBody.trim()) {
      setErrorMsg("Order subject and instructions note are required.");
      return;
    }
    setSubmitting(true);
    try {
      const created = await apiFetch<HmsDepartmentOrder>("/api/v1/hms/department-orders", {
        method: "POST",
        body: JSON.stringify({
          recipient_department: targetDept,
          recipient_user_id: recipientId,
          related_patient_id: relatedPatientId || null,
          subject: subject.trim(),
          message_body: messageBody.trim(),
          priority,
          due_at: dueAt ? new Date(dueAt).toISOString() : null,
        }),
      });
      setSuccessNote(`Order delivered to ${created.recipient_name}'s Messages inbox (${created.recipient_department}).`);
      toast(`Order sent to ${created.recipient_name}.`, "success");
      setSubject("");
      setMessageBody("");
      setRelatedPatientId("");
      setDueAt("");
      setPriority("normal");
      window.dispatchEvent(new CustomEvent("wardrelay:orders-updated"));
      onSent?.(created);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not send department order.";
      setErrorMsg(msg);
      toast(msg, "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={`rounded-2xl border border-[#CFE5DF] bg-[#F0F8F5] ${compact ? "p-4" : "p-5"}`}>
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <h2 className="text-base font-semibold text-[#192F36] flex items-center gap-2">
            <Send className="h-4 w-4 text-[#147D78]" />
            <span>Send Department Order</span>
          </h2>
          <p className="text-xs text-[#718389] mt-0.5">
            {canSend
              ? "Assign an operational order and personal note directly to a staff member's Messages inbox."
              : "Only Administrators, Ward Coordinators, and Clinicians can send department orders."}
          </p>
        </div>
      </div>

      {successNote && (
        <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
          {successNote}
        </div>
      )}
      {errorMsg && (
        <div role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {errorMsg}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-[#192F36] mb-1">Target department</label>
          <select
            required
            disabled={!canSend}
            value={targetDept}
            onChange={(e) => setTargetDept(e.target.value)}
            className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm disabled:opacity-50"
          >
            {departments.length === 0 ? (
              <option value="">No departments configured</option>
            ) : (
              departments.map((d) => (
                <option key={d.id} value={d.name}>
                  {d.name} ({d.staff_count} active)
                </option>
              ))
            )}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#192F36] mb-1">Specific staff member</label>
          <select
            required
            disabled={!canSend || staff.length === 0}
            value={recipientId}
            onChange={(e) => setRecipientId(e.target.value)}
            className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm disabled:opacity-50"
          >
            {staff.length === 0 ? (
              <option value="">No active staff in {targetDept || "department"}</option>
            ) : (
              staff.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.display_name} ({ROLE_META[m.role as keyof typeof ROLE_META]?.label || m.role})
                </option>
              ))
            )}
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-[#192F36] mb-1">Priority</label>
            <select
              disabled={!canSend}
              value={priority}
              onChange={(e) => setPriority(e.target.value as "low" | "normal" | "high" | "urgent")}
              className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm disabled:opacity-50"
            >
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#192F36] mb-1">Related patient (optional)</label>
            <select
              disabled={!canSend}
              value={relatedPatientId}
              onChange={(e) => setRelatedPatientId(e.target.value)}
              className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm disabled:opacity-50"
            >
              <option value="">None / General order</option>
              {patients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.synthetic_display_name} ({p.uhid || p.synthetic_patient_code})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#192F36] mb-1">Order subject</label>
          <input
            required
            type="text"
            disabled={!canSend}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="e.g. Complete discharge medication check"
            className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm disabled:opacity-50"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-[#192F36] mb-1">Order note / instructions</label>
          <textarea
            required
            rows={3}
            disabled={!canSend}
            value={messageBody}
            onChange={(e) => setMessageBody(e.target.value)}
            placeholder="Write specific instructions for the assigned staff member..."
            className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm disabled:opacity-50"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-[#192F36] mb-1">Due date (optional)</label>
          <input
            type="datetime-local"
            disabled={!canSend}
            value={dueAt}
            onChange={(e) => setDueAt(e.target.value)}
            className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm disabled:opacity-50"
          />
        </div>

        <button
          type="submit"
          disabled={!canSend || submitting || staff.length === 0}
          className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-sm font-semibold text-white disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
          <span>{submitting ? "Sending Order..." : "Send Order"}</span>
        </button>
      </form>
    </div>
  );
}

export function DepartmentMessagesView({ portalLabel }: { portalLabel: string }) {
  const { role, toast } = useRole();
  const canSend = role === "administrator" || role === "ward_coordinator" || role === "clinician";

  const [tab, setTab] = useState<"inbox" | "sent" | "compose">("inbox");
  const [inbox, setInbox] = useState<HmsDepartmentOrder[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [sent, setSent] = useState<HmsDepartmentOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [inboxRes, sentRes] = await Promise.all([
        apiFetch<{ orders: HmsDepartmentOrder[]; unread_count: number }>("/api/v1/hms/department-orders/inbox"),
        apiFetch<HmsDepartmentOrder[]>(
          role === "administrator"
            ? "/api/v1/hms/department-orders/sent?scope=all"
            : "/api/v1/hms/department-orders/sent"
        ),
      ]);
      setInbox(inboxRes.orders);
      setUnreadCount(inboxRes.unread_count);
      setSent(sentRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load department messages.");
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => {
    const t = setTimeout(() => void loadOrders(), 0);
    const handler = () => void loadOrders();
    window.addEventListener("wardrelay:orders-updated", handler);
    return () => {
      clearTimeout(t);
      window.removeEventListener("wardrelay:orders-updated", handler);
    };
  }, [loadOrders]);

  const handleStatusUpdate = async (
    orderId: string,
    status: "READ" | "ACKNOWLEDGED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED"
  ) => {
    setBusyId(orderId);
    try {
      await apiFetch(`/api/v1/hms/department-orders/${orderId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      toast(`Order marked ${status.replace(/_/g, " ")}.`, "success");
      window.dispatchEvent(new CustomEvent("wardrelay:orders-updated"));
      await loadOrders();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update order status.", "error");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <HmsPageHeader
        title="Messages & Department Orders"
        subtitle={`Private personal orders and operational notes for your ${portalLabel} account.`}
        onRefresh={() => void loadOrders()}
        loading={loading}
        actions={
          canSend ? (
            <button
              type="button"
              onClick={() => setTab(tab === "compose" ? "inbox" : "compose")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-3.5 py-2 text-xs font-semibold text-white"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{tab === "compose" ? "Back to Inbox" : "New Order"}</span>
            </button>
          ) : undefined
        }
      />

      <HmsError message={error} />

      <div className="flex flex-wrap gap-1 border-b border-[#E3ECE9]">
        <button
          type="button"
          onClick={() => setTab("inbox")}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 ${
            tab === "inbox" ? "border-[#147D78] text-[#105F5B]" : "border-transparent text-[#718389] hover:text-[#192F36]"
          }`}
        >
          <Inbox className="h-4 w-4" />
          <span>My Inbox</span>
          {unreadCount > 0 && (
            <span className="rounded-full bg-[#147D78] text-white px-2 py-0.5 text-[10px] font-bold">
              {unreadCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setTab("sent")}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 ${
            tab === "sent" ? "border-[#147D78] text-[#105F5B]" : "border-transparent text-[#718389] hover:text-[#192F36]"
          }`}
        >
          <Send className="h-4 w-4" />
          <span>{role === "administrator" ? "Hospital Sent Orders" : "Sent Orders"} ({sent.length})</span>
        </button>
        {canSend && (
          <button
            type="button"
            onClick={() => setTab("compose")}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 ${
              tab === "compose" ? "border-[#147D78] text-[#105F5B]" : "border-transparent text-[#718389] hover:text-[#192F36]"
            }`}
          >
            <UserCheck className="h-4 w-4" />
            <span>Send Order</span>
          </button>
        )}
      </div>

      {tab === "compose" && canSend ? (
        <div className="max-w-xl">
          <SendDepartmentOrderCard
            onSent={() => {
              setTab("sent");
              void loadOrders();
            }}
          />
        </div>
      ) : tab === "inbox" ? (
        <HmsCard title={`Assigned to Me (${inbox.length})`} subtitle="Only you can view and act on orders addressed to your account.">
          <div className="divide-y divide-[#E3ECE9]">
            {inbox.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#718389]">
                Your Messages inbox is clear. New department orders addressed to you will appear here.
              </div>
            ) : (
              inbox.map((o) => {
                const isUnread = o.status === "SENT" || o.status === "DELIVERED_TO_INBOX";
                const isDone = o.status === "COMPLETED" || o.status === "CANCELLED";
                return (
                  <div key={o.id} className={`p-5 space-y-3 ${isUnread ? "bg-[#F0F8F5]/60" : "bg-white"}`}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[#192F36]">{o.subject}</span>
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${PRIORITY_STYLES[o.priority] || PRIORITY_STYLES.normal}`}>
                            {o.priority}
                          </span>
                          {isUnread && (
                            <span className="rounded-full bg-[#147D78] px-2 py-0.5 text-[10px] font-semibold text-white">
                              NEW
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[#718389] mt-1">
                          From <strong>{o.sender_name}</strong> ({ROLE_META[o.sender_role as keyof typeof ROLE_META]?.label || o.sender_role}) • {new Date(o.created_at).toLocaleString()}
                          {o.related_patient_name && (
                            <span> • Patient: <strong>{o.related_patient_name}</strong> ({o.related_patient_uhid})</span>
                          )}
                          {o.due_at && (
                            <span> • Due {new Date(o.due_at).toLocaleString()}</span>
                          )}
                        </div>
                      </div>
                      <HmsBadge status={o.status} />
                    </div>

                    <p className="text-sm text-[#192F36] whitespace-pre-wrap rounded-xl border border-[#E3ECE9] bg-white p-3">
                      {o.message_body}
                    </p>

                    {!isDone && (
                      <div className="flex flex-wrap items-center gap-2">
                        {isUnread && (
                          <button
                            type="button"
                            disabled={busyId === o.id}
                            onClick={() => void handleStatusUpdate(o.id, "READ")}
                            className="rounded-lg border border-[#E3ECE9] bg-white px-3 py-1.5 text-xs font-medium text-[#192F36] hover:bg-[#F4F7F6] disabled:opacity-50"
                          >
                            Mark as Read
                          </button>
                        )}
                        {(isUnread || o.status === "READ") && (
                          <button
                            type="button"
                            disabled={busyId === o.id}
                            onClick={() => void handleStatusUpdate(o.id, "ACKNOWLEDGED")}
                            className="rounded-lg border border-[#CFE5DF] bg-[#E7F4F0] px-3 py-1.5 text-xs font-semibold text-[#105F5B] hover:bg-[#CFE5DF] disabled:opacity-50"
                          >
                            Acknowledge
                          </button>
                        )}
                        {(o.status === "READ" || o.status === "ACKNOWLEDGED") && (
                          <button
                            type="button"
                            disabled={busyId === o.id}
                            onClick={() => void handleStatusUpdate(o.id, "IN_PROGRESS")}
                            className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                          >
                            Mark In Progress
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyId === o.id}
                          onClick={() => void handleStatusUpdate(o.id, "COMPLETED")}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#147D78] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#105F5B] disabled:opacity-50"
                        >
                          <CheckCheck className="h-3.5 w-3.5" />
                          <span>Mark Completed</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </HmsCard>
      ) : (
        <HmsCard title={`Sent Orders (${sent.length})`} subtitle="Track delivery, acknowledgement, and completion status.">
          <div className="divide-y divide-[#E3ECE9]">
            {sent.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#718389]">No department orders sent yet.</div>
            ) : (
              sent.map((o) => (
                <div key={o.id} className="p-5 flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 max-w-2xl">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#192F36]">{o.subject}</span>
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${PRIORITY_STYLES[o.priority] || PRIORITY_STYLES.normal}`}>
                        {o.priority}
                      </span>
                    </div>
                    <div className="text-xs text-[#718389]">
                      To <strong>{o.recipient_name}</strong> • {o.recipient_department} • Sent {new Date(o.created_at).toLocaleString()}
                      {o.related_patient_name && <span> • Patient: {o.related_patient_name} ({o.related_patient_uhid})</span>}
                    </div>
                    <p className="text-xs text-[#52666C]">{o.message_body}</p>
                    <div className="text-[11px] text-[#718389] flex flex-wrap gap-3 pt-1">
                      {o.read_at && <span>Read: {new Date(o.read_at).toLocaleString()}</span>}
                      {o.acknowledged_at && <span>Acknowledged: {new Date(o.acknowledged_at).toLocaleString()}</span>}
                      {o.completed_at && <span>Completed: {new Date(o.completed_at).toLocaleString()}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <HmsBadge status={o.status} />
                    {o.status !== "COMPLETED" && o.status !== "CANCELLED" && (
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() => void handleStatusUpdate(o.id, "CANCELLED")}
                        className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </HmsCard>
      )}
    </div>
  );
}
