"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Eye,
  EyeOff,
  LogOut,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { apiFetch, clearDemoToken } from "@/lib/api/client";
import { getPortalHome, ROLE_META, useRole } from "@/components/providers/role-provider";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";
import type { Role } from "@/types/wardrelay";

export interface StaffPortalLoginProps {
  expectedRole: Exclude<Role, "patient">;
  portalTitle: string;
  subtitle: string;
  accentHex?: string;
}

const OTHER_PORTALS: { role: Role; label: string; href: string }[] = [
  { role: "administrator", label: "Admin", href: "/admin/login" },
  { role: "ward_coordinator", label: "Coordinator", href: "/ward-coordinator/login" },
  { role: "nurse", label: "Nurse", href: "/nurse/login" },
  { role: "clinician", label: "Clinician", href: "/clinician/login" },
  { role: "pharmacy", label: "Pharmacy", href: "/pharmacy/login" },
  { role: "billing", label: "Billing", href: "/billing/login" },
  { role: "patient", label: "Patient", href: "/patient/login" },
];

function StaffPortalLoginInner({
  expectedRole,
  portalTitle,
  subtitle,
}: StaffPortalLoginProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refreshSession, toast } = useRole();

  const nextTarget = searchParams.get("next") || getPortalHome(expectedRole);
  const [email, setEmail] = useState(searchParams.get("email") || "");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(searchParams.get("error"));
  const [mismatchRole, setMismatchRole] = useState<Role | null>(null);
  const [existingEmail, setExistingEmail] = useState<string | null>(null);
  const [checkingSession, setCheckingSession] = useState(() => Boolean(getSupabaseBrowserClient()));

  const supabaseReady = isSupabaseConfigured();

  useEffect(() => {
    let active = true;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (active && data.user?.email) {
          setExistingEmail(data.user.email);
        }
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleUseAnotherAccount = async () => {
    const supabase = getSupabaseBrowserClient();
    if (supabase) {
      await supabase.auth.signOut({ scope: "local" });
    }
    clearDemoToken();
    await refreshSession();
    setExistingEmail(null);
    setMismatchRole(null);
    setErrorMsg(null);
  };

  const verifyRoleAndRoute = async () => {
    const me = await apiFetch<{
      role: Role | null;
      onboarded: boolean;
      membership_status?: string | null;
      pending_invitation_status?: string | null;
      must_change_password?: boolean;
      is_bootstrap_setup_required?: boolean;
    }>("/api/v1/me");
    await refreshSession();
    if (me.is_bootstrap_setup_required) {
      router.push("/onboarding");
      return;
    }
    if (me.membership_status === "disabled") {
      setErrorMsg("Your staff account has been disabled. Contact your hospital administrator.");
      return;
    }
    if (me.membership_status === "pending_activation") {
      setErrorMsg("Your staff account is not active yet. Contact your hospital administrator.");
      return;
    }
    if (!me.onboarded || !me.role) {
      if (me.pending_invitation_status === "expired") {
        setErrorMsg("Your invitation has expired. Contact your hospital administrator for a new invitation.");
      } else if (me.pending_invitation_status === "revoked") {
        setErrorMsg("Your invitation was revoked. Contact your hospital administrator.");
      } else if (me.pending_invitation_status === "pending") {
        setErrorMsg("Complete your staff invitation before logging in.");
      } else {
        setErrorMsg("Your staff account is not active yet. Contact your hospital administrator.");
      }
      return;
    }
    if (me.must_change_password) {
      router.push("/account/first-login-password");
      return;
    }
    if (me.role !== expectedRole) {
      setMismatchRole(me.role);
      setErrorMsg(`This account does not have access to the ${ROLE_META[expectedRole]?.label} portal.`);
      return;
    }
    toast(`Signed in to ${portalTitle}.`, "success");
    router.push(nextTarget);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setMismatchRole(null);
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail.includes("@") || password.length < 6) {
      setErrorMsg("Enter a valid invited work email and password.");
      return;
    }
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("Authentication service is not configured.");
      return;
    }
    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });
      if (error) {
        const msg = error.message.toLowerCase();
        if (msg.includes("invalid login credentials")) {
          setErrorMsg("Email or password is incorrect.");
        } else if (msg.includes("email not confirmed")) {
          setErrorMsg("Complete your staff invitation before logging in.");
        } else if (msg.includes("user is banned")) {
          setErrorMsg("Your staff account has been disabled. Contact your hospital administrator.");
        } else {
          setErrorMsg(error.message);
        }
        return;
      }
      await verifyRoleAndRoute();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Sign in failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7F6] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-[960px] mb-3 flex items-center justify-between px-1">
        <Link
          href="/"
          className="text-xs font-medium text-[#718389] hover:text-[#147D78] transition-colors"
        >
          ← Back to WardRelay home
        </Link>
        <div className="flex items-center gap-3 text-xs text-[#718389]">
          <Link href="/patient/login" className="hover:text-[#147D78]">
            Patient Portal
          </Link>
          <Link href="/judge-demo" className="font-medium text-[#147D78] hover:text-[#105F5B]">
            Interactive Demo
          </Link>
        </div>
      </div>

      <div className="w-full max-w-[960px] rounded-[28px] border border-[#E3ECE9] bg-white shadow-[0_20px_50px_rgba(15,98,95,0.08)] overflow-hidden grid grid-cols-1 md:grid-cols-12">
        {/* Left Deep Teal Brand Panel */}
        <div
          className="md:col-span-5 p-8 sm:p-10 text-white flex flex-col justify-between relative overflow-hidden"
          style={{ background: "linear-gradient(145deg, #147D78 0%, #0F625F 60%, #0A4644 100%)" }}
        >
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white text-[#0F625F] font-bold">
              W
            </span>
            <span className="text-base font-semibold tracking-tight">WardRelay AI</span>
          </Link>

          <div className="my-10">
            <span className="inline-flex rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider">
              {ROLE_META[expectedRole]?.label} Staff Portal
            </span>
            <h1 className="mt-4 text-3xl font-bold tracking-tight leading-tight">{portalTitle}</h1>
            <p className="mt-3 text-sm leading-relaxed text-[#E7F4F0]/90">{subtitle}</p>
          </div>

          <div className="rounded-xl bg-white/10 border border-white/15 px-3.5 py-2.5 text-[11px] text-[#E7F4F0] flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>Invitation-only staff access • Email &amp; password required</span>
          </div>
        </div>

        {/* Right Sign In Form */}
        <div className="md:col-span-7 p-7 sm:p-10 flex flex-col justify-center">
          {!checkingSession && existingEmail ? (
            <div className="rounded-2xl border border-[#E3ECE9] bg-[#F4F7F6] p-6 space-y-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E7F4F0] text-[#147D78]">
                  <UserCheck className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-[#192F36]">Active session detected</h2>
                  <p className="text-xs text-[#718389]">
                    Currently signed in as <strong className="text-[#192F36]">{existingEmail}</strong>
                  </p>
                </div>
              </div>

              {errorMsg && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={() => void verifyRoleAndRoute()}
                  className="w-full min-h-[44px] rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white text-sm font-semibold"
                >
                  Continue to {portalTitle}
                </button>
                {mismatchRole && (
                  <button
                    type="button"
                    onClick={() => router.push(getPortalHome(mismatchRole))}
                    className="w-full min-h-[44px] rounded-xl border border-[#147D78] bg-[#E7F4F0] text-[#105F5B] text-sm font-semibold"
                  >
                    Open my {ROLE_META[mismatchRole]?.label} Portal →
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleUseAnotherAccount()}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] text-sm font-semibold text-[#192F36]"
                >
                  <LogOut className="h-4 w-4 text-[#718389]" />
                  <span>Use another account</span>
                </button>
              </div>
            </div>
          ) : (
            <div>
              <h2 className="text-2xl font-semibold text-[#192F36]">Sign in</h2>
              <p className="mt-1 text-xs text-[#718389]">
                Use your invited hospital email and password. Google OAuth is restricted to Patient
                accounts only.
              </p>

              {!supabaseReady && (
                <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                  Supabase authentication environment variables are not configured.
                </div>
              )}

              {errorMsg && (
                <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p>{errorMsg}</p>
                    {mismatchRole && (
                      <Link href={getPortalHome(mismatchRole)} className="font-semibold underline">
                        Open my {ROLE_META[mismatchRole]?.label} Portal →
                      </Link>
                    )}
                  </div>
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div>
                  <label htmlFor="portal-email" className="block text-xs font-medium text-[#192F36] mb-1.5">
                    Work email address
                  </label>
                  <input
                    id="portal-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@hospital.org"
                    className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 px-3.5 py-2.5 text-sm text-[#192F36] focus:bg-white focus:border-[#147D78] focus:outline-none focus:ring-2 focus:ring-[#147D78]/20"
                  />
                </div>

                <div>
                  <label htmlFor="portal-password" className="block text-xs font-medium text-[#192F36] mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="portal-password"
                      type={showPw ? "text" : "password"}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 px-3.5 py-2.5 pr-20 text-sm text-[#192F36] focus:bg-white focus:border-[#147D78] focus:outline-none focus:ring-2 focus:ring-[#147D78]/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPw((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 text-[11px] font-semibold text-[#718389] hover:text-[#192F36]"
                    >
                      {showPw ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      <span>{showPw ? "HIDE" : "SHOW"}</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <label className="inline-flex items-center gap-2 text-[#718389] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="rounded border-[#E3ECE9] text-[#147D78]"
                    />
                    <span>Remember session</span>
                  </label>
                  <Link href="/forgot-password" className="font-medium text-[#147D78] hover:underline">
                    Forgot password?
                  </Link>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[46px] rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white text-sm font-semibold shadow-sm transition-colors disabled:opacity-60"
                >
                  {loading ? "Signing in..." : "Sign in"}
                </button>
              </form>

              <div className="mt-5 rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] px-3.5 py-2.5 text-[11px] text-[#718389]">
                Staff accounts cannot self-register. Contact your Hospital Administrator for an
                invitation link.
              </div>
            </div>
          )}

          {/* Switch Portal Links */}
          <div className="mt-7 pt-5 border-t border-[#E3ECE9]">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#718389] mb-2">
              Other WardRelay Portals
            </p>
            <div className="flex flex-wrap gap-1.5">
              {OTHER_PORTALS.map((p) => (
                <Link
                  key={p.href}
                  href={p.href}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                    p.role === expectedRole
                      ? "bg-[#E7F4F0] text-[#105F5B]"
                      : "bg-[#F4F7F6] text-[#718389] hover:text-[#192F36]"
                  }`}
                >
                  {p.label}
                </Link>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function StaffPortalLogin(props: StaffPortalLoginProps) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F4F7F6]" />}>
      <StaffPortalLoginInner {...props} />
    </Suspense>
  );
}
