"use client";

import React, { useCallback, useEffect, useState } from "react";
import { KeyRound, RefreshCw, ShieldAlert, Wrench } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { ROLE_META, useRole } from "@/components/providers/role-provider";
import type { Role } from "@/types/wardrelay";

interface StaffDiagnosticRow {
  email: string;
  full_name: string;
  role: string | null;
  department: string | null;
  auth_identity: "found" | "not_found";
  email_confirmation: "confirmed" | "pending" | "unknown";
  invitation_id: string | null;
  invitation_status: string;
  membership_status: string;
  must_change_password: boolean;
  last_send_status: string | null;
  last_send_error: string | null;
  last_auth_event: string;
  needs_membership_repair: boolean;
  available_actions: string[];
}

export function StaffDiagnosticsPanel({ refreshTrigger = 0 }: { refreshTrigger?: number }) {
  const { role, isDemoSession, toast } = useRole();
  const isAdmin = role === "administrator" && !isDemoSession;

  const [rows, setRows] = useState<StaffDiagnosticRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const data = await apiFetch<StaffDiagnosticRow[]>("/api/v1/settings/staff-diagnostics");
      setRows(data);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load, refreshTrigger]);

  const handleRepair = async (email: string) => {
    setBusy(`repair-${email}`);
    try {
      const res = await apiFetch<{ status: string; role: string }>(
        "/api/v1/settings/staff-diagnostics/repair-membership",
        { method: "POST", body: JSON.stringify({ email }) }
      );
      toast(`Membership ${res.status} for ${email} (${res.role}).`, "success");
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not repair membership.", "error");
    } finally {
      setBusy(null);
    }
  };

  const handleSendRecovery = async (email: string) => {
    setBusy(`recovery-${email}`);
    try {
      const res = await apiFetch<{ status: string; error_message?: string | null }>(
        "/api/v1/settings/staff-diagnostics/send-recovery",
        { method: "POST", body: JSON.stringify({ email }) }
      );
      if (res.status === "SENT") {
        toast(`Password setup / recovery email sent via Gmail to ${email}.`, "success");
      } else {
        toast(res.error_message || `Recovery send status: ${res.status}`, "error");
      }
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not send recovery link.", "error");
    } finally {
      setBusy(null);
    }
  };

  const handleResendInvite = async (invitationId: string, email: string) => {
    setBusy(`resend-${invitationId}`);
    try {
      const res = await apiFetch<{ status: string; error_message?: string | null }>(
        `/api/v1/invitations/${invitationId}/send-email`,
        { method: "POST", body: JSON.stringify({}) }
      );
      toast(
        res.status === "SENT"
          ? `Fresh activation link sent via Gmail to ${email}.`
          : res.error_message || `Send status: ${res.status}`,
        res.status === "SENT" ? "success" : "error"
      );
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not resend activation link.", "error");
    } finally {
      setBusy(null);
    }
  };

  const handleRevoke = async (invitationId: string, email: string) => {
    setBusy(`revoke-${invitationId}`);
    try {
      await apiFetch(`/api/v1/settings/invitations/${invitationId}/revoke`, { method: "POST" });
      toast(`Pending invitation revoked for ${email}.`, "info");
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not revoke invitation.", "error");
    } finally {
      setBusy(null);
    }
  };

  if (!isAdmin) return null;

  return (
    <div className="rounded-2xl border border-[#E3ECE9] bg-white overflow-hidden shadow-xs">
      <div className="px-5 py-3.5 border-b border-[#E3ECE9] flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[#192F36] flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-[#147D78]" />
            Staff Account Diagnostics & Recovery
          </h3>
          <p className="text-[11px] text-[#718389]">
            Inspect Auth identity, email confirmation, invitation, and membership status without exposing passwords or tokens.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="rounded-lg border border-[#E3ECE9] p-1.5 text-[#718389] hover:text-[#192F36] hover:bg-[#F4F7F6]"
          title="Refresh diagnostics"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="p-6 text-center text-xs text-[#718389]">
          {loading ? "Loading staff diagnostics..." : "No staff accounts or invitations found."}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F4F7F6] border-b border-[#E3ECE9] text-[10px] font-semibold uppercase tracking-wider text-[#718389]">
              <tr>
                <th className="py-2.5 px-4">Staff</th>
                <th className="py-2.5 px-3">Role / Dept</th>
                <th className="py-2.5 px-3">Auth</th>
                <th className="py-2.5 px-3">Email</th>
                <th className="py-2.5 px-3">Invitation</th>
                <th className="py-2.5 px-3">Membership</th>
                <th className="py-2.5 px-3">Last Send / Event</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E3ECE9]">
              {rows.map((r) => (
                <tr key={r.email} className={r.needs_membership_repair ? "bg-amber-50/40" : ""}>
                  <td className="py-2.5 px-4">
                    <div className="font-semibold text-[#192F36]">{r.full_name}</div>
                    <div className="text-[11px] text-[#718389] font-mono">{r.email}</div>
                  </td>
                  <td className="py-2.5 px-3 text-[#718389]">
                    {(r.role && ROLE_META[r.role as Role]?.label) || r.role || "—"} • {r.department || "—"}
                  </td>
                  <td className="py-2.5 px-3">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${r.auth_identity === "found" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
                      {r.auth_identity === "found" ? "Found" : "Not Found"}
                    </span>
                  </td>
                  <td className="py-2.5 px-3">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${r.email_confirmation === "confirmed" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>
                      {r.email_confirmation}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 capitalize text-[#192F36]">{r.invitation_status}</td>
                  <td className="py-2.5 px-3">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${r.membership_status === "active" ? "bg-emerald-50 text-emerald-800" : r.membership_status === "pending_activation" ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-700"}`}>
                      {r.membership_status}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-[11px] text-[#718389]">
                    <div>{r.last_send_status ? `Email: ${r.last_send_status}` : "—"}</div>
                    <div className="truncate max-w-[180px]" title={r.last_auth_event}>{r.last_auth_event}</div>
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1.5">
                      {r.available_actions.includes("repair_membership") && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void handleRepair(r.email)}
                          className="inline-flex items-center gap-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white px-2.5 py-1 text-[10px] font-semibold disabled:opacity-50"
                        >
                          <Wrench className="h-3 w-3" /> Repair Membership
                        </button>
                      )}
                      {r.available_actions.includes("send_recovery") && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void handleSendRecovery(r.email)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#147D78] bg-[#E7F4F0] hover:bg-[#CBE4DC] text-[#105F5B] px-2.5 py-1 text-[10px] font-semibold disabled:opacity-50"
                        >
                          <KeyRound className="h-3 w-3" /> Send Recovery Link
                        </button>
                      )}
                      {r.available_actions.includes("resend_activation") && r.invitation_id && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void handleResendInvite(r.invitation_id!, r.email)}
                          className="rounded-lg border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] text-[#192F36] px-2.5 py-1 text-[10px] font-semibold disabled:opacity-50"
                        >
                          Resend Activation
                        </button>
                      )}
                      {r.available_actions.includes("revoke_invitation") && r.invitation_id && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void handleRevoke(r.invitation_id!, r.email)}
                          className="rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-700 px-2.5 py-1 text-[10px] font-semibold disabled:opacity-50"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
