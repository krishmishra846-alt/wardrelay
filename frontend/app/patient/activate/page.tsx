"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle2, ShieldCheck } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { useRole } from "@/components/providers/role-provider";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

function PatientActivateInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, authLoading, refreshSession, toast } = useRole();

  const initialUhid = (searchParams.get("uhid") || "").trim().toUpperCase();
  const [uhid, setUhid] = useState(initialUhid);
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [hasSupabaseSession, setHasSupabaseSession] = useState<boolean | null>(null);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      const t = setTimeout(() => setHasSupabaseSession(false), 0);
      return () => clearTimeout(t);
    }
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (active) setHasSupabaseSession(Boolean(data.session));
    });
    return () => {
      active = false;
    };
  }, []);

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("Google authentication is not configured.");
      return;
    }
    const nextPath = `/patient/activate${uhid ? `?uhid=${encodeURIComponent(uhid)}` : ""}`;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`,
      },
    });
    if (error) setErrorMsg(error.message);
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await apiFetch("/api/v1/hms/patient-portal/link", {
        method: "POST",
        body: JSON.stringify({
          uhid: uhid.trim().toUpperCase(),
          verification_code: code.trim(),
        }),
      });
      await refreshSession();
      setSuccess(true);
      toast("Your patient portal account is activated and linked!", "success");
      setTimeout(() => router.push("/patient/dashboard"), 1200);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not verify activation code.");
    } finally {
      setSubmitting(false);
    }
  };

  const isSignedIn = Boolean(user) || hasSupabaseSession === true;

  return (
    <div className="min-h-screen bg-[#F4F7F6] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md mb-3 flex items-center justify-between px-1">
        <Link href="/" className="text-xs font-medium text-[#718389] hover:text-[#147D78]">
          ← WardRelay Home
        </Link>
        <Link href="/patient/login" className="text-xs font-medium text-[#718389] hover:text-[#192F36]">
          Patient Sign In →
        </Link>
      </div>

      <div className="w-full max-w-md rounded-3xl border border-[#E3ECE9] bg-white p-7 sm:p-8 shadow-sm space-y-5">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#E7F4F0] text-[#147D78]">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-[#192F36]">Activate Patient Portal</h1>
            <p className="text-xs text-[#718389]">
              Enter the UHID &amp; 8-digit code emailed by your hospital.
            </p>
          </div>
        </div>

        {errorMsg && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {success ? (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-center space-y-2">
            <CheckCircle2 className="h-8 w-8 text-emerald-700 mx-auto" />
            <div className="text-sm font-semibold text-emerald-900">Portal Activated!</div>
            <p className="text-xs text-emerald-800">Redirecting to your Patient Dashboard...</p>
          </div>
        ) : authLoading || hasSupabaseSession === null ? (
          <div className="py-8 text-center text-xs text-[#718389]">Checking session...</div>
        ) : !isSignedIn ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[#CFE5DF] bg-[#F0F8F5] p-4 text-xs text-[#105F5B] leading-relaxed">
              Sign in using the <strong>exact email address</strong> registered with your hospital,
              then enter your UHID and 8-digit verification code to link your records securely.
            </div>
            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              className="w-full min-h-[46px] inline-flex items-center justify-center gap-2.5 rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white text-sm font-semibold"
            >
              Continue with Google
            </button>
          </div>
        ) : (
          <form onSubmit={handleActivate} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#192F36] mb-1">UHID</label>
              <input
                required
                value={uhid}
                onChange={(e) => setUhid(e.target.value)}
                placeholder="e.g. WR-UHID-0001"
                className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm font-mono uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#192F36] mb-1">
                8-Digit One-Time Verification Code
              </label>
              <input
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Enter 8-digit code from email"
                className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm font-mono tracking-widest"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white text-sm font-semibold disabled:opacity-60"
            >
              {submitting ? "Verifying..." : "Verify & Activate Portal"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export default function PatientActivatePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F4F7F6]" />}>
      <PatientActivateInner />
    </Suspense>
  );
}
