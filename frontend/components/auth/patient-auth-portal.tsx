"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { AlertCircle, ShieldCheck } from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

function PatientAuthInner({ mode }: { mode: "login" | "signup" | "forgot" }) {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleGoogleLogin = async () => {
    setErrorMsg(null);
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("Google authentication is not configured for this environment.");
      return;
    }
    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent("/patient/dashboard")}`,
        },
      });
      if (error) {
        setErrorMsg(error.message);
        setLoading(false);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not start Google sign-in.");
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7F6] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-[920px] mb-3 flex items-center justify-between px-1">
        <Link href="/" className="text-xs font-medium text-[#718389] hover:text-[#147D78]">
          ← Back to WardRelay home
        </Link>
        <Link href="/admin/login" className="text-xs font-medium text-[#718389] hover:text-[#192F36]">
          Staff Portals →
        </Link>
      </div>

      <div className="w-full max-w-[920px] rounded-[28px] border border-[#E3ECE9] bg-white shadow-[0_20px_50px_rgba(15,98,95,0.08)] overflow-hidden grid grid-cols-1 md:grid-cols-12">
        <div
          className="md:col-span-5 p-8 sm:p-10 text-white flex flex-col justify-between"
          style={{ background: "linear-gradient(145deg, #1A938C 0%, #147D78 60%, #0F625F 100%)" }}
        >
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white text-[#0F625F] font-bold">
              W
            </span>
            <span className="text-base font-semibold tracking-tight">WardRelay Patient</span>
          </Link>

          <div className="my-10">
            <span className="inline-flex rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider">
              Patient Portal
            </span>
            <h1 className="mt-4 text-3xl font-bold leading-tight">
              {mode === "signup"
                ? "Create your patient account"
                : mode === "forgot"
                ? "Google account recovery"
                : "Your care journey, in one place"}
            </h1>
            <p className="mt-3 text-sm text-[#E7F4F0]/90 leading-relaxed">
              Book appointments, view your permitted vitals, track prescriptions, settle bills, and
              download finalized discharge documents securely.
            </p>
          </div>

          <div className="rounded-xl bg-white/10 border border-white/15 px-3.5 py-2.5 text-[11px] text-[#E7F4F0] flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>One-time UHID verification code protects your medical records</span>
          </div>
        </div>

        <div className="md:col-span-7 p-8 sm:p-12 flex flex-col justify-center space-y-6">
          <div>
            <h2 className="text-2xl font-semibold text-[#192F36]">
              {mode === "signup"
                ? "Sign up with Google"
                : mode === "forgot"
                ? "Manage your Google sign-in"
                : "Patient Sign In"}
            </h2>
            <p className="mt-1.5 text-sm text-[#718389]">
              {mode === "forgot"
                ? "Patient accounts authenticate through Google OAuth only. Reset your password directly through your Google Account settings."
                : "Continue with Google to access the WardRelay Patient Portal. Google OAuth is reserved exclusively for patient accounts."}
            </p>
          </div>

          {errorMsg && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {mode !== "forgot" ? (
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleGoogleLogin()}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-3 rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-5 py-3 text-sm font-semibold text-[#192F36] shadow-xs transition-colors disabled:opacity-60"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#E7F4F0] text-xs font-bold text-[#105F5B]">
                G
              </span>
              <span>{loading ? "Redirecting to Google..." : "Continue with Google"}</span>
            </button>
          ) : (
            <a
              href="https://myaccount.google.com/security"
              target="_blank"
              rel="noreferrer"
              className="w-full min-h-[46px] inline-flex items-center justify-center rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white text-sm font-semibold"
            >
              Open Google Account Security
            </a>
          )}

          <div className="rounded-2xl border border-[#E3ECE9] bg-[#F4F7F6] p-4 space-y-1.5 text-xs text-[#718389]">
            <p className="font-semibold text-[#192F36]">How record linking works</p>
            <p>
              Signing in with Google does not expose any hospital records automatically. After sign-in,
              enter your <strong>UHID</strong> and the one-time <strong>verification code</strong>{" "}
              issued by your hospital desk to link only your own record.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#718389]">
            <div className="flex gap-4">
              {mode !== "login" && (
                <Link href="/patient/login" className="text-[#147D78] font-medium hover:underline">
                  Patient Sign In
                </Link>
              )}
              {mode !== "signup" && (
                <Link href="/patient/signup" className="text-[#147D78] font-medium hover:underline">
                  Create Patient Account
                </Link>
              )}
            </div>
            <Link href="/patient/forgot-password" className="hover:underline">
              Account recovery
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PatientAuthPortal({ mode }: { mode: "login" | "signup" | "forgot" }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F4F7F6]" />}>
      <PatientAuthInner mode={mode} />
    </Suspense>
  );
}
