"use client";

import React, { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff, MailCheck, ShieldAlert } from "lucide-react";
import { ROLE_META, useRole } from "@/components/providers/role-provider";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";
import type { Role } from "@/types/wardrelay";

interface AuthPortalProps {
  initialMode: "signin" | "signup";
}

export function AuthPortal({ initialMode }: AuthPortalProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { setRole, toast } = useRole();

  const [mode, setMode] = useState<"signin" | "signup">(initialMode);
  const [animating, setAnimating] = useState(false);

  // Sign in state
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPw, setShowLoginPw] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Create account state
  const [fullName, setFullName] = useState("");
  const [department, setDepartment] = useState("Coordination");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [showSignupPw, setShowSignupPw] = useState(false);
  const [verificationSent, setVerificationSent] = useState(false);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(searchParams.get("error"));

  const supabaseReady = isSupabaseConfigured();

  const switchMode = (nextMode: "signin" | "signup") => {
    if (nextMode === mode) return;
    setErrorMsg(null);
    setAnimating(true);
    setMode(nextMode);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", nextMode === "signin" ? "/login" : "/signup");
    }
    setTimeout(() => setAnimating(false), 650);
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!loginEmail.includes("@") || loginPassword.length < 4) {
      setErrorMsg("Enter a valid email address and password.");
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg(
        "Supabase URL is not configured. Use the Demo Judge Login panel below to enter immediately."
      );
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: loginEmail.trim(),
        password: loginPassword,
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

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!fullName.trim() || !signupEmail.includes("@") || signupPassword.length < 6) {
      setErrorMsg("Enter your full name, valid email, and a password (min 6 characters).");
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg(
        "Supabase Auth is not configured. Use the Demo Judge Login panel below to explore immediately."
      );
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: signupEmail.trim(),
        password: signupPassword,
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

  const handleGoogleAuth = async () => {
    setErrorMsg(null);
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg(
        "Google / Gmail login requires Supabase Auth configuration. Use Demo Judge Login below."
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

  const isSignup = mode === "signup";

  return (
    <div className="min-h-screen bg-[#F4F7F6] flex flex-col items-center justify-center p-4 sm:p-6 gap-5">
      {/* Unified Animated Split-Screen Card */}
      <div className="relative w-full max-w-[960px] md:h-[580px] rounded-[28px] border border-[#E3ECE9] bg-white shadow-[0_20px_50px_rgba(15,98,95,0.08)] overflow-hidden">
        {/* Mobile mode switch */}
        <div className="flex md:hidden items-center justify-between px-5 py-3.5 bg-[#0F625F] text-white">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-[#0F625F] font-bold">
              W
            </span>
            <span>WardRelay</span>
          </div>
          <div className="inline-flex rounded-full bg-white/15 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => switchMode("signin")}
              className={`rounded-full px-3 py-1 font-medium transition-colors ${
                !isSignup ? "bg-white text-[#0F625F]" : "text-white"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => switchMode("signup")}
              className={`rounded-full px-3 py-1 font-medium transition-colors ${
                isSignup ? "bg-white text-[#0F625F]" : "text-white"
              }`}
            >
              Create account
            </button>
          </div>
        </div>

        {/* Forms Layer (2-column grid on desktop: Left = Create Account, Right = Sign In) */}
        <div className="grid grid-cols-1 md:grid-cols-2 h-full">
          {/* LEFT SLOT: Create Account Form */}
          <div
            className={`p-6 sm:p-10 flex flex-col justify-center transition-all duration-500 ${
              isSignup
                ? "opacity-100 translate-x-0 pointer-events-auto"
                : "hidden md:flex md:opacity-0 md:-translate-x-6 md:pointer-events-none"
            }`}
          >
            {verificationSent ? (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 space-y-3">
                <div className="flex items-center gap-2 text-emerald-900 font-semibold text-base">
                  <MailCheck className="h-5 w-5 text-emerald-700" />
                  <span>Verify your email</span>
                </div>
                <p className="text-sm text-emerald-900/90">
                  We sent a verification link to <strong>{signupEmail}</strong>. Click it to
                  activate your account, then sign in.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setVerificationSent(false);
                    switchMode("signin");
                  }}
                  className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2.5 text-sm font-semibold text-white"
                >
                  Go to Sign in
                </button>
              </div>
            ) : (
              <div>
                <h2 className="text-2xl font-semibold text-[#192F36]">Create account</h2>
                <p className="text-xs text-[#718389] mt-1">
                  {supabaseReady
                    ? "Verify your email or continue with Google (Gmail)."
                    : "Email verification ready with Supabase Auth."}
                </p>

                <form onSubmit={handleSignup} className="mt-5 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="su-name" className="block text-xs font-medium text-[#192F36] mb-1">
                        Full name
                      </label>
                      <input
                        id="su-name"
                        type="text"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Maya Patil"
                        className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 px-3.5 py-2.5 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                      />
                    </div>
                    <div>
                      <label htmlFor="su-dept" className="block text-xs font-medium text-[#192F36] mb-1">
                        Department
                      </label>
                      <select
                        id="su-dept"
                        value={department}
                        onChange={(e) => setDepartment(e.target.value)}
                        className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 px-3 py-2.5 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#147D78]"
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
                    <label htmlFor="su-email" className="block text-xs font-medium text-[#192F36] mb-1">
                      Work or Gmail address
                    </label>
                    <input
                      id="su-email"
                      type="email"
                      value={signupEmail}
                      onChange={(e) => setSignupEmail(e.target.value)}
                      placeholder="you@gmail.com"
                      className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 px-3.5 py-2.5 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                    />
                  </div>

                  <div>
                    <label htmlFor="su-pw" className="block text-xs font-medium text-[#192F36] mb-1">
                      Password
                    </label>
                    <div className="relative">
                      <input
                        id="su-pw"
                        type={showSignupPw ? "text" : "password"}
                        value={signupPassword}
                        onChange={(e) => setSignupPassword(e.target.value)}
                        placeholder="Min 6 characters"
                        className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 pl-3.5 pr-16 py-2.5 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSignupPw((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold tracking-wider text-[#718389] hover:text-[#147D78] flex items-center gap-1"
                      >
                        {showSignupPw ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        <span>{showSignupPw ? "HIDE" : "SHOW"}</span>
                      </button>
                    </div>
                  </div>

                  {errorMsg && isSignup && (
                    <p className="animate-shake rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                      {errorMsg}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[44px] rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white text-sm font-semibold shadow-xs transition-all active:scale-[0.99] disabled:opacity-60"
                  >
                    {loading ? "Creating account..." : "Create account"}
                  </button>
                </form>

                <button
                  type="button"
                  onClick={handleGoogleAuth}
                  className="mt-2.5 w-full min-h-[42px] rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-4 text-xs font-semibold text-[#192F36] flex items-center justify-center gap-2 transition-colors"
                >
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#E7F4F0] text-[11px] font-bold text-[#147D78]">
                    G
                  </span>
                  <span>Sign up with Google (Gmail)</span>
                </button>

                <p className="mt-4 text-center text-xs text-[#718389]">
                  Already have an account?{" "}
                  <button
                    type="button"
                    onClick={() => switchMode("signin")}
                    className="font-semibold text-[#147D78] hover:underline"
                  >
                    Sign in
                  </button>
                </p>
              </div>
            )}
          </div>

          {/* RIGHT SLOT: Sign In Form */}
          <div
            className={`p-6 sm:p-10 flex flex-col justify-center transition-all duration-500 ${
              !isSignup
                ? "opacity-100 translate-x-0 pointer-events-auto"
                : "hidden md:flex md:opacity-0 md:translate-x-6 md:pointer-events-none"
            }`}
          >
            <div>
              <h2 className="text-2xl font-semibold text-[#192F36]">Sign in</h2>
              <p className="text-xs text-[#718389] mt-1">
                Sign in with your verified hospital email or Google (Gmail).
              </p>

              <form onSubmit={handleSignIn} className="mt-5 space-y-3.5">
                <div>
                  <label htmlFor="si-email" className="block text-xs font-medium text-[#192F36] mb-1">
                    Email address
                  </label>
                  <input
                    id="si-email"
                    type="email"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="you@gmail.com"
                    className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 px-3.5 py-2.5 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                  />
                </div>

                <div>
                  <label htmlFor="si-pw" className="block text-xs font-medium text-[#192F36] mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="si-pw"
                      type={showLoginPw ? "text" : "password"}
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 pl-3.5 pr-16 py-2.5 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPw((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold tracking-wider text-[#718389] hover:text-[#147D78] flex items-center gap-1"
                    >
                      {showLoginPw ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      <span>{showLoginPw ? "HIDE" : "SHOW"}</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <label className="inline-flex items-center gap-2 text-[#718389] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="rounded border-[#E3ECE9] text-[#147D78] focus:ring-[#147D78]"
                    />
                    <span>Remember session</span>
                  </label>
                  <span className="text-[#147D78] font-medium">
                    {supabaseReady ? "Supabase Auth" : "Demo Ready"}
                  </span>
                </div>

                {errorMsg && !isSignup && (
                  <p className="animate-shake rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                    {errorMsg}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[44px] rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white text-sm font-semibold shadow-xs transition-all active:scale-[0.99] disabled:opacity-60"
                >
                  {loading ? "Signing in..." : "Sign in"}
                </button>
              </form>

              <button
                type="button"
                onClick={handleGoogleAuth}
                className="mt-3 w-full min-h-[42px] rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-4 text-xs font-semibold text-[#192F36] flex items-center justify-center gap-2 transition-colors"
              >
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#E7F4F0] text-[11px] font-bold text-[#147D78]">
                  G
                </span>
                <span>Sign in with Google (Gmail)</span>
              </button>

              <p className="mt-4 text-center text-xs text-[#718389]">
                Don&apos;t have an account?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("signup")}
                  className="font-semibold text-[#147D78] hover:underline"
                >
                  Create account
                </button>
              </p>
            </div>
          </div>
        </div>

        {/* Desktop Sliding Curved Brand Overlay Panel */}
        <div
          aria-hidden="false"
          className={`hidden md:flex absolute top-0 bottom-0 w-1/2 z-20 flex-col justify-between p-10 text-white overflow-hidden transition-transform duration-[650ms] ease-[cubic-bezier(0.65,0,0.35,1)] ${
            isSignup ? "translate-x-full" : "translate-x-0"
          }`}
          style={{
            background: "linear-gradient(145deg, #147D78 0%, #0F625F 60%, #0A4644 100%)",
            borderTopRightRadius: isSignup ? "0px" : animating ? "140px" : "96px",
            borderBottomRightRadius: isSignup ? "0px" : animating ? "180px" : "120px",
            borderTopLeftRadius: isSignup ? (animating ? "140px" : "96px") : "0px",
            borderBottomLeftRadius: isSignup ? (animating ? "180px" : "120px") : "0px",
          }}
        >
          {/* Decorative translucent 3D-style spheres inspired by the video */}
          <div
            className="pointer-events-none absolute -bottom-14 -left-10 h-56 w-56 rounded-full opacity-35"
            style={{
              background: "radial-gradient(circle at 30% 30%, #4FD1C5, #0F625F 70%)",
            }}
          />
          <div
            className="pointer-events-none absolute top-16 -right-12 h-36 w-36 rounded-full opacity-25"
            style={{
              background: "radial-gradient(circle at 35% 35%, #81E6D9, #105F5B 75%)",
            }}
          />

          <div className={`relative z-10 flex items-center gap-2.5 ${isSignup ? "justify-end" : ""}`}>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white text-[#0F625F] font-bold text-sm">
              W
            </span>
            <span className="text-sm font-semibold tracking-wide">WardRelay</span>
          </div>

          <div className="relative z-10 my-auto">
            {isSignup ? (
              <>
                <h1 className="text-3xl font-bold tracking-tight uppercase leading-tight">
                  Hello, Friend
                </h1>
                <p className="mt-2 text-xs font-semibold tracking-widest uppercase text-[#E7F4F0]/90">
                  Start your discharge workflow
                </p>
                <p className="mt-3 text-sm text-[#E7F4F0]/85 leading-relaxed">
                  Align nursing, pharmacy, billing, and clinicians with source-backed checklists and
                  verified human handoffs.
                </p>
              </>
            ) : (
              <>
                <h1 className="text-3xl font-bold tracking-tight uppercase leading-tight">
                  Welcome Back
                </h1>
                <p className="mt-2 text-xs font-semibold tracking-widest uppercase text-[#E7F4F0]/90">
                  Your ward team&apos;s handoff, in one place
                </p>
                <p className="mt-3 text-sm text-[#E7F4F0]/85 leading-relaxed">
                  Turn discharge paperwork into a verified, role-based administrative workflow
                  without the chase.
                </p>
              </>
            )}
          </div>

          <div className="relative z-10 rounded-xl bg-white/10 border border-white/15 px-3.5 py-2 text-[11px] text-[#E7F4F0] flex items-center gap-2">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            <span>DEMO DATA — NOT FOR CLINICAL USE</span>
          </div>
        </div>
      </div>

      {/* Separate Demo Judge Login Panel */}
      <div className="w-full max-w-[960px] rounded-3xl border border-[#CFE5DF] bg-[#F0F8F5] p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <span className="inline-flex items-center rounded-full bg-[#147D78] px-2.5 py-0.5 text-[11px] font-semibold text-white">
              DEMO JUDGE LOGIN
            </span>
            <h3 className="text-base font-semibold text-[#192F36] mt-1.5">
              One-click role access — no account required for judging
            </h3>
            <p className="text-xs text-[#718389]">
              Opens the seeded synthetic demo workspace with server-enforced role permissions.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {(Object.keys(ROLE_META) as Role[]).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => handleDemoRole(r)}
              className="min-h-[48px] rounded-xl border border-[#E3ECE9] bg-white hover:border-[#147D78] hover:bg-[#E7F4F0]/50 px-3 py-2 text-left transition-all hover:-translate-y-0.5"
            >
              <div className="text-xs font-semibold text-[#192F36]">{ROLE_META[r].label}</div>
              <div className="text-[11px] text-[#718389]">{ROLE_META[r].department}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
