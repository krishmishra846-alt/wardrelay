"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, MailCheck, ShieldAlert } from "lucide-react";
import { ROLE_META, useRole } from "@/components/providers/role-provider";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";
import type { Role } from "@/types/wardrelay";

export default function SignupPage() {
  const router = useRouter();
  const { setRole, toast } = useRole();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [department, setDepartment] = useState("Coordination");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verificationSent, setVerificationSent] = useState(false);

  const supabaseReady = isSupabaseConfigured();

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!fullName.trim() || !email.includes("@") || password.length < 6) {
      setErrorMsg("Enter your name, a valid email address, and a password (min 6 characters).");
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg("Passwords do not match.");
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg(
        "Supabase URL is not configured yet (set NEXT_PUBLIC_SUPABASE_URL in frontend/.env.local). Use the Demo Judge Login panel below to explore immediately."
      );
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
          data: {
            full_name: fullName.trim(),
            requested_department: department,
          },
        },
      });
      if (error) {
        setErrorMsg(error.message);
        return;
      }
      if (data.session) {
        toast("Account created and signed in.", "success");
        router.push("/app/dashboard");
      } else {
        setVerificationSent(true);
        toast("Verification email sent. Check your inbox.", "success");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Sign up failed");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignup = async () => {
    setErrorMsg(null);
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg(
        "Google / Gmail OAuth requires NEXT_PUBLIC_SUPABASE_URL in frontend/.env.local and Google provider enabled in Supabase Auth."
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

  const handleDemoJudge = (role: Role) => {
    setRole(role);
    toast(`Entered Demo Judge workspace as ${ROLE_META[role].label}`, "success");
    router.push("/app/dashboard");
  };

  return (
    <div className="min-h-screen bg-[#F4F7F6] flex flex-col items-center justify-center p-4 sm:p-6 gap-5">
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
              Create your hospital staff account.
            </h1>
            <p className="mt-3 text-sm text-[#E7F4F0]/85 leading-relaxed">
              Sign up with email verification or Google (Gmail) to join your synthetic demo
              workspace. New accounts start with standard staff permissions.
            </p>
          </div>

          <ul className="mt-8 space-y-3 text-sm">
            {["Email verification", "Google / Gmail sign-in", "Server-verified roles"].map((item) => (
              <li key={item} className="flex items-center gap-2.5">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-[#0F625F]">
                  <Check className="h-3.5 w-3.5" />
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Right Create Account form */}
        <div className="md:col-span-7 p-6 sm:p-8">
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0" />
            <span>
              <strong>DEMO DATA — NOT FOR CLINICAL USE.</strong> Synthetic records only.
            </span>
          </div>

          {verificationSent ? (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 space-y-3">
              <div className="flex items-center gap-2 text-emerald-900 font-semibold text-base">
                <MailCheck className="h-5 w-5 text-emerald-700" />
                <span>Verify your email address</span>
              </div>
              <p className="text-sm text-emerald-900/90">
                We sent a verification link to <strong>{email}</strong>. Click the link in your
                inbox to activate your account, then sign in.
              </p>
              <Link
                href="/login"
                className="inline-flex items-center justify-center rounded-xl bg-[#147D78] hover:bg-[#0F625F] px-4 py-2.5 text-sm font-semibold text-white"
              >
                Back to Sign in
              </Link>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-semibold text-[#192F36]">Create account</h2>
                  <p className="text-xs text-[#73858A] mt-0.5">
                    {supabaseReady
                      ? "Email verification enabled via Supabase Auth."
                      : "Set NEXT_PUBLIC_SUPABASE_URL to enable live email/Google signup."}
                  </p>
                </div>
                <Link
                  href="/login"
                  className="text-xs font-semibold text-[#147D78] hover:text-[#0F625F]"
                >
                  Already have an account?
                </Link>
              </div>

              <button
                type="button"
                onClick={handleGoogleSignup}
                className="mt-4 w-full min-h-[44px] rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-4 text-sm font-semibold text-[#192F36] flex items-center justify-center gap-2.5 transition-colors"
              >
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#F4F7F6] text-xs font-bold text-[#147D78]">
                  G
                </span>
                <span>Sign up with Google (Gmail)</span>
              </button>

              <div className="my-4 flex items-center gap-3 text-[11px] uppercase tracking-wider text-[#73858A]">
                <div className="h-px flex-1 bg-[#E3ECE9]" />
                <span>or with email</span>
                <div className="h-px flex-1 bg-[#E3ECE9]" />
              </div>

              <form onSubmit={handleSignup} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="fullName" className="block text-xs font-medium text-[#192F36] mb-1">
                      Full name
                    </label>
                    <input
                      id="fullName"
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Maya Patil"
                      className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                    />
                  </div>
                  <div>
                    <label htmlFor="dept" className="block text-xs font-medium text-[#192F36] mb-1">
                      Department
                    </label>
                    <select
                      id="dept"
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                      className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                    >
                      <option value="Coordination">Coordination</option>
                      <option value="Nursing">Nursing</option>
                      <option value="Pharmacy">Pharmacy</option>
                      <option value="Billing">Billing</option>
                      <option value="Clinician">Clinician</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="signup-email" className="block text-xs font-medium text-[#192F36] mb-1">
                    Email address (Gmail or work email)
                  </label>
                  <input
                    id="signup-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@gmail.com"
                    className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="signup-pw" className="block text-xs font-medium text-[#192F36] mb-1">
                      Password
                    </label>
                    <input
                      id="signup-pw"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Min 6 characters"
                      className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                    />
                  </div>
                  <div>
                    <label htmlFor="signup-pw2" className="block text-xs font-medium text-[#192F36] mb-1">
                      Confirm password
                    </label>
                    <input
                      id="signup-pw2"
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Repeat password"
                      className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                    />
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
                  {loading ? "Creating account..." : "Create account & send verification email"}
                </button>
              </form>
            </>
          )}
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
              Instant role access — no account or email verification required
            </h3>
          </div>
          <span className="text-xs text-[#73858A]">Synthetic seeded workspace</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {(Object.keys(ROLE_META) as Role[]).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => handleDemoJudge(r)}
              className="min-h-[44px] rounded-xl border border-[#E3ECE9] bg-white hover:border-[#147D78] px-3 py-2 text-left transition-colors"
            >
              <div className="text-xs font-semibold text-[#192F36]">{ROLE_META[r].label}</div>
              <div className="text-[11px] text-[#73858A]">{ROLE_META[r].department}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
