"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { API_BASE, apiFetch, clearDemoToken } from "@/lib/api/client";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { getPortalHome, ROLE_META, useRole } from "@/components/providers/role-provider";
import { ConfirmModal } from "@/components/ui/primitives";
import type { Role } from "@/types/wardrelay";

interface InspectInvitationResponse {
  valid: boolean;
  status: "pending" | "accepted" | "revoked" | "expired" | "invalid";
  hospital_id?: string;
  hospital_name?: string;
  email?: string;
  role?: Role;
  department?: string;
  invited_by_name?: string;
  expires_at?: string | null;
  full_name?: string;
  existing_account?: boolean;
  is_provisioned?: boolean;
  error?: string | null;
}

function getLandingForRole(role?: Role | string): string {
  if (role === "nurse" || role === "pharmacy" || role === "billing") return "/app/my-work";
  if (role === "clinician") return "/app/approvals";
  return "/app/dashboard";
}

function InviteAcceptContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { refreshSession, toast } = useRole();

  const token = searchParams.get("token")?.trim() || "";
  const [inspectData, setInspectData] = useState<InspectInvitationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [sessionVerified, setSessionVerified] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [switchModalOpen, setSwitchModalOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  useEffect(() => {
    let active = true;
    const run = async () => {
      try {
        if (!token) {
          if (active) {
            setInspectData({
              valid: false,
              status: "invalid",
              error: "No invitation token was provided in this URL.",
            });
          }
          return;
        }
        const res = await fetch(
          `${API_BASE}/api/v1/invitations/inspect?token=${encodeURIComponent(token)}`,
          { cache: "no-store" }
        );
        const data: InspectInvitationResponse = await res.json();
        if (active) setInspectData(data);

        const supabase = getSupabaseBrowserClient();
        if (supabase) {
          const {
            data: { user },
          } = await supabase.auth.getUser();
          if (active) {
            setSessionEmail(user?.email ?? null);
            setSessionVerified(Boolean(user?.email_confirmed_at));
          }
        }
      } catch {
        if (active) {
          setInspectData({
            valid: false,
            status: "invalid",
            error: "Could not verify this invitation link right now. Please try again.",
          });
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [token]);

  const handleAccept = async () => {
    if (!token || !inspectData?.valid) return;
    setAccepting(true);
    setActionError(null);
    try {
      const res = await apiFetch<{ hospital_id: string; role: Role; department: string }>(
        `/api/v1/invitations/${encodeURIComponent(token)}/accept`,
        { method: "POST" }
      );
      await refreshSession();
      toast(
        `Joined ${inspectData.hospital_name || "hospital workspace"} as ${
          ROLE_META[res.role]?.label || res.role
        }.`,
        "success"
      );
      router.replace(getPortalHome(res.role));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not accept invitation.");
    } finally {
      setAccepting(false);
    }
  };

  const handleSwitchAccount = async () => {
    setSwitchModalOpen(false);
    const supabase = getSupabaseBrowserClient();
    if (supabase) {
      await supabase.auth.signOut({ scope: "local" });
    }
    clearDemoToken();
    await refreshSession();
    const invitedEmail = inspectData?.email ? encodeURIComponent(inspectData.email) : "";
    const nextUrl = encodeURIComponent(`/invite/accept?token=${token}`);
    router.replace(`/login?email=${invitedEmail}&next=${nextUrl}&switch=1`);
  };

  const handleActivateProvisioned = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (newPassword !== confirmPassword) {
      setActionError("Passwords do not match.");
      return;
    }
    if (newPassword.length < 8) {
      setActionError("Password must be at least 8 characters with uppercase, lowercase, and a number.");
      return;
    }
    setAccepting(true);
    setActionError(null);
    try {
      const res = await apiFetch<{ email: string; role: Role }>(
        `/api/v1/invitations/${encodeURIComponent(token)}/complete-activation`,
        {
          method: "POST",
          body: JSON.stringify({
            new_password: newPassword,
            confirm_password: confirmPassword,
          }),
        }
      );
      toast("Account activated and password set. Sign in to your assigned portal.", "success");
      const portalLogin =
        res.role === "administrator"
          ? "/admin/login"
          : res.role === "ward_coordinator"
          ? "/ward-coordinator/login"
          : `/${res.role}/login`;
      router.replace(`${portalLogin}?email=${encodeURIComponent(res.email)}`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not activate invitation.");
    } finally {
      setAccepting(false);
    }
  };

  const invitedEmail = inspectData?.email || "";
  const isMatchingEmail =
    Boolean(sessionEmail) &&
    Boolean(invitedEmail) &&
    sessionEmail!.toLowerCase() === invitedEmail.toLowerCase();
  const isWrongAccount = Boolean(sessionEmail) && !isMatchingEmail;

  const nextParam = encodeURIComponent(`/invite/accept?token=${token}`);
  const emailParam = encodeURIComponent(invitedEmail);

  return (
    <div className="min-h-screen bg-[#F4F7F6] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-xl mb-3 flex items-center justify-between px-1">
        <Link
          href="/"
          className="text-xs font-medium text-[#718389] hover:text-[#147D78] transition-colors"
        >
          ← Back to WardRelay home
        </Link>
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#105F5B]">
          <ShieldCheck className="h-3.5 w-3.5" />
          Verified Workspace Invitation
        </span>
      </div>

      <div className="w-full max-w-xl rounded-3xl border border-[#E3ECE9] bg-white p-6 sm:p-9 shadow-[0_20px_50px_rgba(15,98,95,0.08)]">
        {loading ? (
          <div className="py-12 text-center text-sm text-[#718389]">
            Verifying invitation details...
          </div>
        ) : !inspectData || !inspectData.valid ? (
          <div className="space-y-4">
            <div className="inline-flex items-center gap-2 rounded-full bg-red-50 px-3 py-1 text-xs font-semibold text-red-700">
              <AlertCircle className="h-3.5 w-3.5" />
              <span>Invitation {inspectData?.status || "invalid"}</span>
            </div>
            <h1 className="text-2xl font-semibold text-[#192F36]">WardRelay Invitation</h1>
            <p className="text-sm text-[#718389]">
              {inspectData?.error || "This invitation link is invalid or no longer active."}
            </p>
            <div className="pt-2 flex flex-wrap gap-3">
              <Link
                href="/"
                className="inline-flex min-h-[44px] items-center rounded-xl border border-[#E3ECE9] bg-white px-4 py-2 text-sm font-medium text-[#192F36] hover:bg-[#F0F8F5]"
              >
                Return Home
              </Link>
              <Link
                href="/login"
                className="inline-flex min-h-[44px] items-center rounded-xl bg-[#147D78] px-4 py-2 text-sm font-medium text-white hover:bg-[#105F5B]"
              >
                Go to Sign In
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E7F4F0] px-3 py-1 text-xs font-semibold text-[#105F5B]">
                <Building2 className="h-3.5 w-3.5" />
                WardRelay Invitation
              </span>
              <h1 className="mt-3 text-2xl font-semibold text-[#192F36]">
                Join {inspectData.hospital_name}
              </h1>
              <p className="mt-1.5 text-sm text-[#718389]">
                You have been invited to join{" "}
                <strong className="text-[#192F36]">{inspectData.hospital_name}</strong> as a{" "}
                <strong className="text-[#192F36]">
                  {inspectData.role ? ROLE_META[inspectData.role]?.label : inspectData.role}
                </strong>{" "}
                in the <strong className="text-[#192F36]">{inspectData.department}</strong>{" "}
                department.
              </p>
            </div>

            <div className="rounded-2xl border border-[#E3ECE9] bg-[#F4F7F6] p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#718389]">Hospital Workspace</span>
                <span className="font-semibold text-[#192F36]">{inspectData.hospital_name}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#718389]">Invited Email</span>
                <span className="font-semibold text-[#192F36]">{inspectData.email}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#718389]">Assigned Role</span>
                <span className="font-semibold text-[#105F5B]">
                  {inspectData.role ? ROLE_META[inspectData.role]?.label : inspectData.role}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#718389]">Department</span>
                <span className="font-semibold text-[#192F36]">{inspectData.department}</span>
              </div>
              {inspectData.expires_at && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#718389] flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" />
                    Expires
                  </span>
                  <span className="font-medium text-[#192F36]">
                    {new Date(inspectData.expires_at).toLocaleString()}
                  </span>
                </div>
              )}
            </div>

            {actionError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{actionError}</span>
              </div>
            )}

            {/* Case B: No authenticated session — new staff set their own password */}
            {!sessionEmail && inspectData.is_provisioned && (
              <form onSubmit={handleActivateProvisioned} className="space-y-3.5">
                <p className="text-xs text-[#718389]">
                  Choose a strong personal password for <strong className="text-[#192F36]">{invitedEmail}</strong> to verify your email and activate your workspace membership.
                </p>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">New Password</label>
                  <input
                    required
                    type="password"
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 8 chars (A-Z, a-z, 0-9)"
                    className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">Confirm Password</label>
                  <input
                    required
                    type="password"
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2.5 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={accepting}
                  className="w-full inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#147D78] px-5 py-3 text-sm font-semibold text-white hover:bg-[#105F5B] disabled:opacity-60"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{accepting ? "Activating..." : "Set Password & Activate Account"}</span>
                </button>
              </form>
            )}

            {!sessionEmail && !inspectData.is_provisioned && (
              <div className="space-y-3">
                <p className="text-xs text-[#718389]">
                  Sign in or create an account using <strong className="text-[#192F36]">{invitedEmail}</strong>{" "}
                  to accept this invitation.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Link
                    href={`/signup?email=${emailParam}&next=${nextParam}`}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#147D78] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#105F5B]"
                  >
                    <span>Create Account</span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                  <Link
                    href={`/login?email=${emailParam}&next=${nextParam}`}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#E3ECE9] bg-white px-4 py-2.5 text-sm font-semibold text-[#192F36] hover:bg-[#F0F8F5]"
                  >
                    Sign In
                  </Link>
                </div>
              </div>
            )}

            {/* Case D: Signed in with WRONG email */}
            {isWrongAccount && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 space-y-3">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <h2 className="text-sm font-semibold text-[#192F36]">
                      You&apos;re currently signed in with a different account.
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-[#192F36]/80">
                      Current session: <strong>{sessionEmail}</strong>. This invitation was issued
                      to <strong>{invitedEmail}</strong>. To accept it, switch to the invited
                      account.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setSwitchModalOpen(true)}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#147D78] px-4 py-2 text-xs font-semibold text-white hover:bg-[#105F5B]"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Switch Account</span>
                  </button>
                  <Link
                    href="/app/dashboard"
                    className="inline-flex min-h-[40px] items-center rounded-xl border border-[#E3ECE9] bg-white px-4 py-2 text-xs font-semibold text-[#192F36] hover:bg-[#F4F7F6]"
                  >
                    Cancel
                  </Link>
                </div>
              </div>
            )}

            {/* Case C: Signed in with MATCHING email */}
            {isMatchingEmail && (
              <div className="space-y-4">
                <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
                  <UserCheck className="h-4 w-4 text-emerald-700 shrink-0" />
                  <span>
                    Signed in as <strong>{sessionEmail}</strong>
                    {!sessionVerified ? " (email verification required before activation)" : ""}
                  </span>
                </div>

                {!sessionVerified ? (
                  <p className="text-xs text-amber-800">
                    Please open the verification link sent to your email address before accepting
                    this workspace invitation.
                  </p>
                ) : (
                  <button
                    type="button"
                    disabled={accepting}
                    onClick={() => void handleAccept()}
                    className="w-full inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#147D78] px-5 py-3 text-sm font-semibold text-white hover:bg-[#105F5B] disabled:opacity-60"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>{accepting ? "Activating membership..." : "Accept Invitation"}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <ConfirmModal
        open={switchModalOpen}
        title="Switch account to accept invitation?"
        description={`This will sign out ${sessionEmail} in this browser so you can sign in or register as ${invitedEmail}. Your existing administrator account will remain intact.`}
        confirmLabel="Switch Account"
        onConfirm={() => void handleSwitchAccount()}
        onCancel={() => setSwitchModalOpen(false)}
      />
    </div>
  );
}

export default function InviteAcceptPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F4F7F6]" />}>
      <InviteAcceptContent />
    </Suspense>
  );
}
