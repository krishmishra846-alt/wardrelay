"use client";

import React, { useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { ROLE_META, useRole } from "@/components/providers/role-provider";
import type { InvitationItem } from "@/types/wardrelay";

interface ManualInvitationComposerProps {
  invitation: InvitationItem;
  suggestedFrom?: string;
  onBack: () => void;
  onUpdated: (inv: InvitationItem) => void;
}

export function ManualInvitationComposer({
  invitation,
  suggestedFrom,
  onBack,
  onUpdated,
}: ManualInvitationComposerProps) {
  const { user, toast } = useRole();
  const [inv, setInv] = useState<InvitationItem>(invitation);
  const [subject, setSubject] = useState(invitation.email_subject || "");
  const [body, setBody] = useState(invitation.email_body || "");
  const [showTempPw, setShowTempPw] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const isGemini = Boolean(inv.email_generated_by?.startsWith("gemini:"));
  const tempPassword = inv.temporary_password || null;
  const fromEmail = suggestedFrom || user?.email || "your-email@hospital.org";

  const copyText = async (label: string, value: string) => {
    try {
      if (!navigator.clipboard) {
        toast("Clipboard API is unavailable in this browser.", "error");
        return;
      }
      await navigator.clipboard.writeText(value);
      toast(`${label} copied to clipboard.`, "success");
    } catch {
      toast(`Could not copy ${label.toLowerCase()}.`, "error");
    }
  };

  const handleRegenerate = async () => {
    setBusy("regen");
    try {
      const res = await apiFetch<{
        email_subject: string;
        email_body: string;
        email_generated_by: string;
        email_ai_error?: string | null;
        email_ai_error_code?: string | null;
        email_ai_request_id?: string | null;
        portal_url: string;
      }>(`/api/v1/invitations/${inv.id}/prepare-email`, {
        method: "POST",
        body: JSON.stringify({ invitation_notes: inv.invitation_notes || null }),
      });
      setSubject(res.email_subject);
      setBody(res.email_body);
      const next: InvitationItem = {
        ...inv,
        email_subject: res.email_subject,
        email_body: res.email_body,
        email_generated_by: res.email_generated_by,
        email_ai_error: res.email_ai_error,
        email_ai_error_code: res.email_ai_error_code,
        email_ai_request_id: res.email_ai_request_id,
        portal_url: res.portal_url,
        // Password is redacted when regenerating without rotation
        temporary_password: null,
      };
      setInv(next);
      onUpdated(next);
      toast(
        res.email_generated_by.startsWith("gemini:")
          ? "Email body regenerated with Gemini."
          : "AI email generation unavailable — using standard template.",
        "info"
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not regenerate email.", "error");
    } finally {
      setBusy(null);
    }
  };

  const handleMarkSent = async () => {
    setBusy("sent");
    try {
      const res = await apiFetch<InvitationItem>(`/api/v1/invitations/${inv.id}/mark-manually-sent`, {
        method: "POST",
      });
      const next: InvitationItem = { ...inv, delivery_status: res.delivery_status, manually_sent_at: res.manually_sent_at };
      setInv(next);
      onUpdated(next);
      toast("Marked as manually sent. Remember: this does not confirm inbox delivery.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update status.", "error");
    } finally {
      setBusy(null);
    }
  };

  const handleRotateCredentials = async () => {
    setBusy("rotate");
    try {
      const res = await apiFetch<InvitationItem>(`/api/v1/invitations/${inv.id}/rotate-credentials`, {
        method: "POST",
      });
      setInv(res);
      setSubject(res.email_subject || "");
      setBody(res.email_body || "");
      setShowTempPw(false);
      onUpdated(res);
      toast("New temporary password and activation link generated. Old credentials invalidated.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not rotate credentials.", "error");
    } finally {
      setBusy(null);
    }
  };

  const completeEmail = `To: ${inv.email}\nSubject: ${subject}\n\n${body}`;

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              setInv((prev) => ({ ...prev, temporary_password: null }));
              onBack();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-3 py-2 text-xs font-medium text-[#192F36]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Return to Invitations</span>
          </button>
          <div>
            <h2 className="text-lg font-semibold text-[#192F36]">Manual Invitation Composer</h2>
            <p className="text-xs text-[#718389]">
              Copy and send through your own email client — no automatic email is sent by WardRelay.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-wide ${
              inv.delivery_status === "manually_marked_sent"
                ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                : "bg-amber-50 text-amber-800 border-amber-200"
            }`}
          >
            {inv.delivery_status === "manually_marked_sent" ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" /> Manually Marked as Sent
              </>
            ) : (
              "Ready to Send Manually"
            )}
          </span>
        </div>
      </div>

      {inv.email_ai_error && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
          <div className="space-y-1">
            <p className="font-medium">{inv.email_ai_error}</p>
            {user?.role === "administrator" && (inv.email_ai_error_code || inv.email_ai_request_id) && (
              <p className="text-[11px] text-amber-800/90 font-mono">
                {inv.email_ai_error_code ? `Diagnostic: ${inv.email_ai_error_code}` : ""}
                {inv.email_ai_error_code && inv.email_ai_request_id ? " · " : ""}
                {inv.email_ai_request_id ? `Request ID: ${inv.email_ai_request_id}` : ""}
              </p>
            )}
            {user?.role === "administrator" && inv.email_ai_error_code === "GEMINI_MODEL_UNAVAILABLE" && (
              <p className="text-[11px] text-amber-800">
                The configured <span className="font-mono">GEMINI_MODEL</span> is unavailable for this API key. Update it to a supported model in the backend environment settings.
              </p>
            )}
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* LEFT PANEL: EMAIL */}
        <div className="lg:col-span-8 rounded-2xl border border-[#E3ECE9] bg-white p-5 sm:p-6 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E3ECE9]">
            <div className="flex items-center gap-2 text-xs font-medium">
              {isGemini ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#E7F4F0] text-[#105F5B] px-2.5 py-0.5">
                  <Sparkles className="h-3 w-3" /> Gemini-Drafted Email
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 text-slate-700 px-2.5 py-0.5">
                  Standard Template Fallback
                </span>
              )}
            </div>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleRegenerate()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-3 py-1.5 text-xs font-medium text-[#192F36] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy === "regen" ? "animate-spin" : ""}`} />
              <span>{busy === "regen" ? "Generating..." : "Regenerate Email Body"}</span>
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-semibold uppercase text-[#718389] mb-1">To</label>
              <div className="flex gap-1.5">
                <input readOnly value={inv.email} className="flex-1 rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] px-3 py-2 text-xs text-[#192F36]" />
                <button type="button" onClick={() => void copyText("Recipient email", inv.email)} className="rounded-xl border border-[#E3ECE9] px-2.5 hover:bg-[#F0F8F5]" title="Copy Recipient">
                  <Copy className="h-3.5 w-3.5 text-[#147D78]" />
                </button>
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-[#718389] mb-1">Suggested From</label>
              <input readOnly value={fromEmail} className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] px-3 py-2 text-xs text-[#718389]" />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase text-[#718389] mb-1">Subject</label>
            <div className="flex gap-1.5">
              <input value={subject} onChange={(e) => setSubject(e.target.value)} className="flex-1 rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm text-[#192F36]" />
              <button type="button" onClick={() => void copyText("Subject", subject)} className="inline-flex items-center gap-1 rounded-xl border border-[#E3ECE9] px-3 text-xs font-medium hover:bg-[#F0F8F5]">
                <Copy className="h-3.5 w-3.5 text-[#147D78]" /> Copy Subject
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase text-[#718389] mb-1">Email Body</label>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={15}
              className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/40 px-3.5 py-3 text-xs font-mono leading-relaxed text-[#192F36] focus:bg-white focus:border-[#147D78] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void copyText("Email body", body)} className="inline-flex items-center gap-1.5 rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-3.5 py-2 text-xs font-semibold text-[#192F36]">
                <Copy className="h-3.5 w-3.5 text-[#147D78]" /> Copy Email Body
              </button>
              <button type="button" onClick={() => void copyText("Complete email", completeEmail)} className="inline-flex items-center gap-1.5 rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2 text-xs font-semibold text-white">
                <Copy className="h-3.5 w-3.5" /> Copy Complete Email
              </button>
            </div>

            {inv.delivery_status !== "manually_marked_sent" && inv.status === "pending" && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleMarkSent()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 px-3.5 py-2 text-xs font-semibold text-emerald-900 disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Mark as Manually Sent</span>
              </button>
            )}
          </div>
        </div>

        {/* RIGHT PANEL: ACCOUNT DETAILS */}
        <div className="lg:col-span-4 space-y-4">
          <div className="rounded-2xl border border-[#E3ECE9] bg-white p-5 space-y-3.5 shadow-xs">
            <h3 className="text-sm font-semibold text-[#192F36] flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-[#147D78]" />
              Provisioned Account Details
            </h3>

            <div className="space-y-2.5 text-xs">
              <div>
                <div className="text-[#718389]">Staff Name</div>
                <div className="font-semibold text-[#192F36]">{inv.full_name || "—"}</div>
              </div>
              <div>
                <div className="text-[#718389]">Login ID (Email)</div>
                <div className="flex items-center justify-between gap-2 mt-0.5">
                  <span className="font-mono font-semibold text-[#192F36] truncate">{inv.email}</span>
                  <button type="button" onClick={() => void copyText("Login ID", inv.email)} className="text-[#147D78] hover:underline shrink-0">
                    Copy
                  </button>
                </div>
              </div>

              {!inv.existing_account ? (
                <div className="rounded-xl border border-[#CBE4DC] bg-[#E7F4F0]/60 p-3 space-y-2">
                  <div className="text-[11px] font-semibold text-[#105F5B]">Temporary Password (one-time)</div>
                  {tempPassword ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-[#192F36] select-all">
                          {showTempPw ? tempPassword : "••••••••••••••••"}
                        </span>
                        <div className="flex items-center gap-1">
                          <button type="button" onClick={() => setShowTempPw((v) => !v)} className="p-1 text-[#718389] hover:text-[#192F36]" aria-label="Toggle temporary password">
                            {showTempPw ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                          </button>
                          <button type="button" onClick={() => void copyText("Temporary password", tempPassword)} className="text-[11px] font-semibold text-[#105F5B] hover:underline">
                            Copy
                          </button>
                        </div>
                      </div>
                      <p className="text-[10px] text-[#718389]">
                        Not stored in WardRelay database. Disappears when you leave this page.
                      </p>
                    </>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-[11px] text-[#718389]">
                        Previously displayed password cannot be retrieved from storage.
                      </p>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void handleRotateCredentials()}
                        className="w-full rounded-lg bg-[#147D78] text-white py-1.5 text-[11px] font-semibold"
                      >
                        {busy === "rotate" ? "Rotating..." : "Rotate Credentials"}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-[11px] text-sky-900">
                  Existing WardRelay account detected. Password was <strong>not</strong> changed.
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#E3ECE9]">
                <div>
                  <div className="text-[#718389]">Assigned Role</div>
                  <div className="font-semibold text-[#105F5B]">{ROLE_META[inv.role]?.label || inv.role}</div>
                </div>
                <div>
                  <div className="text-[#718389]">Department</div>
                  <div className="font-semibold text-[#192F36]">{inv.department}</div>
                </div>
              </div>

              {inv.expires_at && (
                <div>
                  <div className="text-[#718389]">Expires</div>
                  <div className="font-medium text-[#192F36]">{new Date(inv.expires_at).toLocaleString()}</div>
                </div>
              )}

              {inv.portal_url && (
                <div>
                  <div className="text-[#718389]">Login Portal URL</div>
                  <div className="font-mono text-[11px] text-[#147D78] break-all">{inv.portal_url}</div>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] p-3 text-[11px] text-[#718389] flex items-start gap-2">
              <ShieldCheck className="h-4 w-4 text-[#147D78] shrink-0 mt-0.5" />
              <span>
                Share these initial credentials only with the invited person. They must change the
                temporary password on first login.
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
