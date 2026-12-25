"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
  Unplug,
} from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { ROLE_META, useRole } from "@/components/providers/role-provider";
import type { EmailActivityItem, GmailStatus, Role } from "@/types/wardrelay";

interface GmailIntegrationPanelProps {
  returnTo?: string;
  onStatusChange?: (status: GmailStatus) => void;
  refreshTrigger?: number;
}

const STATUS_BADGE: Record<string, string> = {
  SENT: "bg-emerald-50 text-emerald-800 border-emerald-200",
  FAILED: "bg-red-50 text-red-700 border-red-200",
  REAUTH_REQUIRED: "bg-amber-50 text-amber-800 border-amber-200",
  NOT_CONFIGURED: "bg-slate-100 text-slate-700 border-slate-200",
  PENDING: "bg-sky-50 text-sky-800 border-sky-200",
};

export function GmailIntegrationPanel({
  returnTo = "/app/settings",
  onStatusChange,
  refreshTrigger = 0,
}: GmailIntegrationPanelProps) {
  const { role, isDemoSession, toast } = useRole();
  const isAdmin = role === "administrator" && !isDemoSession;

  const [status, setStatus] = useState<GmailStatus | null>(null);
  const [activity, setActivity] = useState<EmailActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [s, act] = await Promise.all([
        apiFetch<GmailStatus>("/api/v1/integrations/gmail/status"),
        isAdmin ? apiFetch<EmailActivityItem[]>("/api/v1/invitations/email-activity") : Promise.resolve([]),
      ]);
      setStatus(s);
      setActivity(act);
      onStatusChange?.(s);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, [isAdmin, onStatusChange]);

  useEffect(() => {
    const t = setTimeout(() => void loadAll(), 0);
    return () => clearTimeout(t);
  }, [loadAll, refreshTrigger]);

  const handleConnect = async () => {
    setBusy("connect");
    try {
      const res = await apiFetch<{ authorization_url: string }>(
        `/api/v1/integrations/gmail/connect?return_to=${encodeURIComponent(returnTo)}`
      );
      window.location.assign(res.authorization_url);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not initiate Gmail authorization.", "error");
      setBusy(null);
    }
  };

  const handleDisconnect = async () => {
    setBusy("disconnect");
    try {
      const res = await apiFetch<GmailStatus>("/api/v1/integrations/gmail/disconnect", { method: "POST" });
      setStatus(res);
      onStatusChange?.(res);
      toast("Gmail integration disconnected and refresh token cleared.", "info");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not disconnect Gmail.", "error");
    } finally {
      setBusy(null);
    }
  };

  const handleToggleAutoSend = async (nextVal: boolean) => {
    setBusy("toggle");
    try {
      const res = await apiFetch<GmailStatus>("/api/v1/integrations/gmail/settings", {
        method: "PATCH",
        body: JSON.stringify({ auto_send_invitations: nextVal }),
      });
      setStatus(res);
      onStatusChange?.(res);
      toast(
        nextVal ? "Automatic staff invitations enabled." : "Automatic staff invitations disabled.",
        "success"
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update setting.", "error");
    } finally {
      setBusy(null);
    }
  };

  const handleSendTest = async () => {
    setBusy("test");
    try {
      const res = await apiFetch<{
        status: string;
        recipient_email: string;
        gmail_message_id?: string | null;
        error_message?: string | null;
      }>("/api/v1/integrations/gmail/test", {
        method: "POST",
        body: JSON.stringify({ send_to_connected: false }),
      });
      if (res.status === "SENT") {
        toast(
          `Gmail accepted self-test email to ${res.recipient_email} (ID: ${res.gmail_message_id}).`,
          "success"
        );
      } else {
        toast(res.error_message || `Test email status: ${res.status}`, "error");
      }
      void loadAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not send test email.", "error");
    } finally {
      setBusy(null);
    }
  };

  const handleRetryInviteEmail = async (invitationId: string) => {
    setBusy(`retry-${invitationId}`);
    try {
      const res = await apiFetch<{
        status: string;
        gmail_message_id?: string | null;
        error_message?: string | null;
      }>(`/api/v1/invitations/${invitationId}/send-email`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (res.status === "SENT") {
        toast(`Invitation email accepted by Gmail (ID: ${res.gmail_message_id}).`, "success");
      } else {
        toast(res.error_message || `Email send status: ${res.status}`, "error");
      }
      void loadAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Retry failed.", "error");
    } finally {
      setBusy(null);
    }
  };

  if (isDemoSession) return null;

  return (
    <div className="space-y-5">
      {/* Email Integration Card */}
      <div className="rounded-2xl border border-[#E3ECE9] bg-white p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[#192F36] flex items-center gap-2">
              <Mail className="h-4 w-4 text-[#147D78]" />
              Email Integration (Gmail API)
            </h3>
            <p className="text-xs text-[#718389] mt-0.5">
              Send staff activation emails automatically from an authorised hospital Gmail account using OAuth 2.0 (<span className="font-mono">gmail.send</span> scope only).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                status?.connected
                  ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                  : status?.status === "reauth_required"
                  ? "bg-amber-50 text-amber-800 border-amber-200"
                  : "bg-slate-100 text-slate-700 border-slate-200"
              }`}
            >
              {status?.connected ? (
                <>
                  <CheckCircle2 className="h-3 w-3" /> Connected
                </>
              ) : status?.status === "reauth_required" ? (
                "Reconnection Required"
              ) : (
                "Not Connected"
              )}
            </span>
            <button
              type="button"
              onClick={() => void loadAll()}
              className="rounded-lg border border-[#E3ECE9] p-1.5 text-[#718389] hover:text-[#192F36] hover:bg-[#F4F7F6]"
              title="Refresh status"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {!loading && !status?.connected && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-medium">
                Gmail is not connected. Connect an authorised account to send invitations automatically.
              </p>
              {!status?.oauth_configured && (
                <p className="text-[11px] text-amber-800">
                  Backend OAuth variables (<span className="font-mono">GOOGLE_CLIENT_ID</span>, <span className="font-mono">GOOGLE_CLIENT_SECRET</span>, <span className="font-mono">GMAIL_TOKEN_ENCRYPTION_KEY</span>) must be configured on Render before connecting.
                </p>
              )}
            </div>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-4 text-xs rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/70 p-3.5">
          <div>
            <div className="text-[#718389]">Email Provider</div>
            <div className="font-semibold text-[#192F36] mt-0.5">Gmail API</div>
          </div>
          <div>
            <div className="text-[#718389]">Sending From</div>
            <div className="font-mono font-semibold text-[#192F36] mt-0.5 truncate">
              {status?.sender_email || "—"}
            </div>
          </div>
          <div>
            <div className="text-[#718389]">Last Successful Email</div>
            <div className="font-medium text-[#192F36] mt-0.5">
              {status?.last_used_at ? new Date(status.last_used_at).toLocaleString() : "None yet"}
            </div>
          </div>
          <div>
            <div className="text-[#718389]">Automatic Invitations</div>
            <div className="font-semibold mt-0.5 text-[#105F5B]">
              {status?.auto_send_invitations ? "Enabled" : "Disabled"}
            </div>
          </div>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap gap-2">
              {!status?.connected ? (
                <button
                  type="button"
                  disabled={busy !== null || !status?.oauth_configured}
                  onClick={() => void handleConnect()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  <Mail className="h-3.5 w-3.5" />
                  <span>{busy === "connect" ? "Redirecting..." : "Connect Gmail"}</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleSendTest()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{busy === "test" ? "Sending..." : "Send Test Email"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleDisconnect()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-white hover:bg-red-50 text-red-700 px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
                  >
                    <Unplug className="h-3.5 w-3.5" />
                    <span>Disconnect Gmail</span>
                  </button>
                </>
              )}
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#192F36] cursor-pointer">
              <input
                type="checkbox"
                disabled={!status?.connected || busy !== null}
                checked={Boolean(status?.auto_send_invitations)}
                onChange={(e) => void handleToggleAutoSend(e.target.checked)}
                className="rounded border-[#E3ECE9] text-[#147D78]"
              />
              <span>Automatic Staff Invitations</span>
            </label>
          </div>
        )}

        <div className="flex items-start gap-2 text-[11px] text-[#718389] border-t border-[#E3ECE9] pt-3">
          <ShieldCheck className="h-3.5 w-3.5 text-[#147D78] shrink-0 mt-0.5" />
          <span>
            Separate from Patient Google login. Refresh tokens are AES-256-GCM encrypted server-side and never exposed to browsers. Gmail API acceptance (<span className="font-mono">SENT</span>) does not confirm inbox delivery or read status.
          </span>
        </div>
      </div>

      {/* Email Activity Audit Table */}
      {isAdmin && (
        <div className="rounded-2xl border border-[#E3ECE9] bg-white overflow-hidden shadow-xs">
          <div className="px-5 py-3.5 border-b border-[#E3ECE9] flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[#192F36]">Email Activity</h3>
              <p className="text-[11px] text-[#718389]">
                Recent Gmail send attempts and results. Passwords and activation tokens are never logged here.
              </p>
            </div>
            <span className="text-[11px] text-[#718389]">{activity.length} record(s)</span>
          </div>
          {activity.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#718389]">
              No invitation or test emails have been dispatched yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F4F7F6] border-b border-[#E3ECE9] text-[10px] font-semibold uppercase tracking-wider text-[#718389]">
                  <tr>
                    <th className="py-2.5 px-4">Recipient</th>
                    <th className="py-2.5 px-3">Role / Dept</th>
                    <th className="py-2.5 px-3">Created By</th>
                    <th className="py-2.5 px-3">Sending Account</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Attempts</th>
                    <th className="py-2.5 px-3">Sent At</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E3ECE9]">
                  {activity.map((item) => (
                    <tr key={item.id}>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-[#192F36]">{item.recipient_email}</div>
                        {item.last_error_message && (
                          <div className="text-[10px] text-red-700 mt-0.5 max-w-[260px] truncate" title={item.last_error_message}>
                            {item.last_error_message}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[#718389]">
                        {item.kind === "test_email"
                          ? "Self-Test"
                          : `${(item.recipient_role && ROLE_META[item.recipient_role as Role]?.label) || item.recipient_role || "—"} • ${item.recipient_department || "—"}`}
                      </td>
                      <td className="py-2.5 px-3 text-[#718389]">{item.created_by_name || "—"}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#718389]">{item.sender_email || "—"}</td>
                      <td className="py-2.5 px-3">
                        <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${STATUS_BADGE[item.status] || STATUS_BADGE.NOT_CONFIGURED}`}>
                          {item.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-[#718389]">{item.attempt_count}</td>
                      <td className="py-2.5 px-3 text-[#718389]">
                        {item.sent_at ? new Date(item.sent_at).toLocaleString() : "—"}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {item.invitation_id && item.status !== "SENT" && (
                          <button
                            type="button"
                            disabled={busy !== null || !status?.connected}
                            onClick={() => void handleRetryInviteEmail(item.invitation_id!)}
                            className="rounded-lg border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-2.5 py-1 text-[11px] font-semibold text-[#147D78] disabled:opacity-40"
                          >
                            {busy === `retry-${item.invitation_id}` ? "Retrying..." : "Retry Sending"}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
