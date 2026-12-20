"use client";

import React, { useState } from "react";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!email.includes("@")) {
      setErrorMsg("Enter a valid email address.");
      return;
    }
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("Authentication service is not configured.");
      return;
    }
    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
      });
      if (error) {
        setErrorMsg(error.message);
        return;
      }
      setSent(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not send reset email.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7F6] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl border border-[#E3ECE9] bg-white p-7 shadow-sm">
        <div className="flex items-center gap-2 mb-5">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#147D78] text-white font-bold text-sm">
            W
          </span>
          <span className="text-sm font-semibold text-[#192F36]">WardRelay</span>
        </div>

        {sent ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-emerald-800 font-semibold">
              <MailCheck className="h-5 w-5" />
              <span>Check your email</span>
            </div>
            <p className="text-sm text-[#718389]">
              If an account exists for <strong>{email}</strong>, a password reset link has been
              sent.
            </p>
            <Link
              href="/login"
              className="inline-flex rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2.5 text-sm font-semibold text-white"
            >
              Back to Sign in
            </Link>
          </div>
        ) : (
          <>
            <h1 className="text-xl font-semibold text-[#192F36]">Reset your password</h1>
            <p className="text-xs text-[#718389] mt-1">
              Enter your registered email address and we will send you a recovery link.
            </p>
            <form onSubmit={handleSubmit} className="mt-5 space-y-3">
              <div>
                <label htmlFor="fp-email" className="block text-xs font-medium text-[#192F36] mb-1">
                  Email address
                </label>
                <input
                  id="fp-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@hospital.org"
                  className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                />
              </div>
              {errorMsg && (
                <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {errorMsg}
                </p>
              )}
              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[44px] rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white text-sm font-semibold disabled:opacity-60"
              >
                {loading ? "Sending..." : "Send reset link"}
              </button>
            </form>
            <div className="mt-4 text-center">
              <Link href="/login" className="text-xs font-medium text-[#147D78] hover:underline">
                Back to Sign in
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
