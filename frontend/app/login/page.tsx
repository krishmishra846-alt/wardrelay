"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, Eye, EyeOff, ShieldAlert } from "lucide-react";
import { ROLE_META, useRole } from "@/components/providers/role-provider";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";
import type { Role } from "@/types/wardrelay";

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { setRole, toast } = useRole();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(searchParams.get("error"));

  const supabaseReady = isSupabaseConfigured();

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!email.includes("@") || password.length < 4) {
      setErrorMsg("Enter a valid email address and password.");
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg(
        "Supabase URL is not configured yet (set NEXT_PUBLIC_SUPABASE_URL in frontend/.env.local). Use the separate Demo Judge Login panel below to enter immediately."
      );
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) {
        setErrorMsg(error.message);
        return;
      }
      toast("Signed in with Supabase Auth.", "success");
      router.push("/app/dashboard");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Sign in failed");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMsg(null);
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg(
        "Google / Gmail login requires NEXT_PUBLIC_SUPABASE_URL in frontend/.env.local and Google provider enabled in Supabase Auth."
      );
      return;
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
      },
    });
    if (error) setErrorMsg(error.message);
  };

  const handleDemoRole = (role: Role) => {
    setRole(role);
    toast(`Entered Demo Judge workspace as ${ROLE_META[role].label}`, "success");
    router.push("/app/dashboard");
  };

  return (
    <div className="min-h-screen bg-[#F4F7F6] flex flex-col items-center justify-center p-4 sm:p-6 gap-5">
      {/* Main Auth Card */}
      <div className="w-full max-w-4xl rounded-3xl border border-[#E3ECE9] bg-white shadow-sm overflow-hidden grid grid-cols-1 md:grid-cols-12">
        {/* Left brand panel */}
        <div className="md:col-span-5 bg-[#0F625F] text-white p-8 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-widest uppercase text-[#E7F4F0]">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-[#0F625F] font-bold">
                W
              </span>
              WardRelay
            </div>
            <h1 className="mt-8 text-3xl font-semibold leading-tight">
              Discharge coordination, without the chase.
            </h1>
            <p className="mt-3 text-sm text-[#E7F4F0]/85 leading-relaxed">
              Keep departments aligned with source-backed checklists, clear task ownership and a
              single review packet.
            </p>
          </div>

          <ul className="mt-8 space-y-3 text-sm">
            {["Documents", "Checklist", "Human review"].map((item) => (
              <li key={item} className="flex items-center gap-2.5">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-[#0F625F]">
                  <Check className="h-3.5 w-3.5" />
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Right Staff Sign In */}
        <div className="md:col-span-7 p-6 sm:p-8">
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0" />
            <span>
              <strong>DEMO DATA — NOT FOR CLINICAL USE.</strong> Synthetic records only.
            </span>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold text-[#192F36]">Staff sign in</h2>
              <p className="text-xs text-[#73858A] mt-0.5">
                {supabaseReady
                  ? "Sign in with verified email or Google (Gmail)."
                  : "Supabase Auth ready once NEXT_PUBLIC_SUPABASE_URL is set."}
              </p>
            </div>
            <Link
              href="/signup"
              className="text-xs font-semibold text-[#147D78] hover:text-[#0F625F]"
            >
              Create account →
            </Link>
          </div>

          <button
            type="button"
            onClick={handleGoogleLogin}
            className="mt-4 w-full min-h-[44px] rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-4 text-sm font-semibold text-[#192F36] flex items-center justify-center gap-2.5 transition-colors"
          >
            <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#F4F7F6] text-xs font-bold text-[#147D78]">
              G
            </span>
            <span>Continue with Google (Gmail)</span>
          </button>

          <div className="my-4 flex items-center gap-3 text-[11px] uppercase tracking-wider text-[#73858A]">
            <div className="h-px flex-1 bg-[#E3ECE9]" />
            <span>or sign in with email</span>
            <div className="h-px flex-1 bg-[#E3ECE9]" />
          </div>

          <form onSubmit={handleSignIn} className="space-y-3">
            <div>
              <label htmlFor="email" className="block text-xs font-medium text-[#192F36] mb-1">
                Verified email address
              </label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@gmail.com"
                className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
              />
            </div>
            <div>
              <label htmlFor="password" className="block text-xs font-medium text-[#192F36] mb-1">
                Password
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-[#E3ECE9] pl-3.5 pr-10 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#718389] hover:text-[#192F36] p-1"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            {errorMsg && (
              <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {errorMsg}
              </p>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[44px] rounded-xl bg-[#147D78] hover:bg-[#0F625F] text-white text-sm font-semibold transition-colors disabled:opacity-60"
            >
              {loading ? "Signing in..." : "Sign in"}
            </button>
          </form>

          <p className="mt-4 text-xs text-[#73858A] text-center">
            New to WardRelay?{" "}
            <Link href="/signup" className="font-semibold text-[#147D78] hover:underline">
              Create an account with email verification
            </Link>
          </p>
        </div>
      </div>

      {/* Separate Demo Judge Login Panel */}
      <div className="w-full max-w-4xl rounded-3xl border border-[#CFE5DF] bg-[#F0F8F5] p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <span className="inline-flex items-center rounded-full bg-[#147D78] px-2.5 py-0.5 text-[11px] font-semibold text-white">
              DEMO JUDGE LOGIN
            </span>
            <h3 className="text-base font-semibold text-[#192F36] mt-1.5">
              One-click role access — no account required for judging
            </h3>
            <p className="text-xs text-[#73858A]">
              Opens the seeded synthetic demo workspace with role-enforced permissions.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {(Object.keys(ROLE_META) as Role[]).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => handleDemoRole(r)}
              className="min-h-[44px] rounded-xl border border-[#E3ECE9] bg-white hover:border-[#147D78] hover:bg-[#E7F4F0]/40 px-3.5 py-2.5 text-left transition-colors flex items-center justify-between"
            >
              <div>
                <div className="text-sm font-semibold text-[#192F36]">{ROLE_META[r].label}</div>
                <div className="text-[11px] text-[#73858A]">{ROLE_META[r].name}</div>
              </div>
              <span className="text-[11px] font-medium text-[#147D78]">
                {ROLE_META[r].department}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F4F7F6]" />}>
      <LoginContent />
    </Suspense>
  );
}
