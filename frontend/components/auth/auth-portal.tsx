"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff, LogOut, MailCheck, ShieldCheck, UserCheck } from "lucide-react";
import { clearDemoToken } from "@/lib/api/client";
import { useRole } from "@/components/providers/role-provider";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";

interface AuthPortalProps {
  initialMode: "signin" | "signup";
}

export function AuthPortal({ initialMode }: AuthPortalProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refreshSession, toast } = useRole();

  const [mode, setMode] = useState<"signin" | "signup">(initialMode);
  const [animating, setAnimating] = useState(false);

  const prefilledEmail = searchParams.get("email") || "";
  const nextTarget = searchParams.get("next") || "/app/dashboard";
  const isSwitchFlow = searchParams.get("switch") === "1";

  const [existingSessionEmail, setExistingSessionEmail] = useState<string | null>(null);
  const [checkingSession, setCheckingSession] = useState(
    () => Boolean(getSupabaseBrowserClient()) && !isSwitchFlow
  );

  // Sign in state
  const [loginEmail, setLoginEmail] = useState(prefilledEmail);
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPw, setShowLoginPw] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Create account state
  const [fullName, setFullName] = useState("");
  const [hospitalName, setHospitalName] = useState("");
  const [signupEmail, setSignupEmail] = useState(prefilledEmail);

  useEffect(() => {
    let active = true;
    const supabase = getSupabaseBrowserClient();
    if (!supabase || isSwitchFlow) {
      return;
    }
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (active && data.user?.email) {
          setExistingSessionEmail(data.user.email);
        }
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });
    return () => {
      active = false;
    };
  }, [isSwitchFlow]);

  const handleUseAnotherAccount = async () => {
    const supabase = getSupabaseBrowserClient();
    if (supabase) {
      await supabase.auth.signOut({ scope: "local" });
    }
    clearDemoToken();
    await refreshSession();
    setExistingSessionEmail(null);
    setErrorMsg(null);
  };
  const [signupPassword, setSignupPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showSignupPw, setShowSignupPw] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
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
    if (!loginEmail.includes("@") || loginPassword.length < 6) {
      setErrorMsg("Enter a valid email address and password.");
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("Authentication service is not configured. Contact your system administrator.");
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
      await refreshSession();
      toast("Signed in successfully.", "success");
      router.push(nextTarget);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Sign in failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!fullName.trim() || !hospitalName.trim() || !signupEmail.includes("@")) {
      setErrorMsg("Full name, hospital/organization name, and a valid work email are required.");
      return;
    }
    if (signupPassword.length < 6) {
      setErrorMsg("Password must be at least 6 characters.");
      return;
    }
    if (signupPassword !== confirmPassword) {
      setErrorMsg("Passwords do not match.");
      return;
    }
    if (!acceptedTerms) {
      setErrorMsg("Please accept the workspace terms and administrative scope notice.");
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("Authentication service is not configured. Contact your system administrator.");
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: signupEmail.trim(),
        password: signupPassword,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(
            nextTarget.startsWith("/invite/accept") ? nextTarget : "/onboarding"
          )}`,
          data: {
            full_name: fullName.trim(),
            hospital_name: hospitalName.trim(),
          },
        },
      });
      if (error) {
        setErrorMsg(error.message);
        return;
      }
      if (data.session) {
        await refreshSession();
        if (nextTarget.startsWith("/invite/accept")) {
          toast("Account created. Returning to invitation acceptance.", "success");
          router.push(nextTarget);
        } else {
          toast("Account created. Complete hospital onboarding.", "success");
          router.push("/onboarding");
        }
      } else if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        setErrorMsg(
          "An account with this email already exists. Sign in, reset your password, or use Resend verification if it was never confirmed."
        );
        setVerificationSent(true);
      } else {
        setVerificationSent(true);
        toast("Verification email sent. Check your inbox.", "success");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Registration failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    setErrorMsg(null);
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !signupEmail.includes("@")) return;
    setLoading(true);
    try {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: signupEmail.trim(),
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(
            nextTarget.startsWith("/invite/accept") ? nextTarget : "/onboarding"
          )}`,
        },
      });
      if (error) {
        setErrorMsg(error.message);
      } else {
        toast("Verification email re-sent. Check your inbox or spam folder.", "success");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not resend verification email.");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleAuth = async () => {
    setErrorMsg(null);
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("Authentication service is not configured.");
      return;
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextTarget)}`,
      },
    });
    if (error) setErrorMsg(error.message);
  };

  const isSignup = mode === "signup";

  return (
    <div className="min-h-screen bg-[#F4F7F6] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-[960px] mb-3 flex items-center justify-between px-1">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#718389] hover:text-[#147D78] transition-colors"
        >
          <span>← Back to WardRelay home</span>
        </Link>
        <div className="flex items-center gap-4 text-xs text-[#718389]">
          <Link href="/product" className="hover:text-[#192F36] hidden sm:inline">
            Product
          </Link>
          <Link href="/security" className="hover:text-[#192F36] hidden sm:inline">
            Security
          </Link>
          <Link href="/judge-demo" className="font-medium text-[#147D78] hover:text-[#105F5B]">
            Interactive Demo
          </Link>
        </div>
      </div>

      <div className="relative w-full max-w-[960px] md:h-[620px] rounded-[28px] border border-[#E3ECE9] bg-white shadow-[0_20px_50px_rgba(15,98,95,0.08)] overflow-hidden">
        {!checkingSession && existingSessionEmail ? (
          <div className="flex h-full flex-col items-center justify-center p-8 sm:p-12 text-center">
            <div className="max-w-md w-full space-y-5 rounded-2xl border border-[#E3ECE9] bg-[#F4F7F6] p-6 sm:p-8">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E7F4F0] text-[#147D78]">
                <UserCheck className="h-6 w-6" />
              </div>
              <div>
                <h1 className="text-xl font-semibold text-[#192F36]">
                  Active session detected
                </h1>
                <p className="mt-2 text-sm text-[#718389]">
                  You&apos;re currently signed in as{" "}
                  <strong className="text-[#192F36]">{existingSessionEmail}</strong>.
                </p>
              </div>
              <div className="space-y-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => router.push(nextTarget)}
                  className="w-full min-h-[44px] rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2.5 text-sm font-semibold text-white transition-colors"
                >
                  Continue with this account
                </button>
                <button
                  type="button"
                  onClick={() => void handleUseAnotherAccount()}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-4 py-2.5 text-sm font-semibold text-[#192F36] transition-colors"
                >
                  <LogOut className="h-4 w-4 text-[#718389]" />
                  <span>Use another account</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
        <>
        {/* Mobile mode switch */}
        <div className="flex md:hidden items-center justify-between px-5 py-3.5 bg-[#0F625F] text-white">
          <Link href="/" className="flex items-center gap-2 font-semibold text-sm hover:opacity-90">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-[#0F625F] font-bold">
              W
            </span>
            <span>WardRelay</span>
          </Link>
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

        {/* Forms Layer */}
        <div className="grid grid-cols-1 md:grid-cols-2 h-full">
          {/* LEFT SLOT: Create Account */}
          <div
            className={`p-6 sm:p-9 flex flex-col justify-center transition-all duration-500 ${
              isSignup
                ? "opacity-100 translate-x-0 pointer-events-auto"
                : "hidden md:flex md:opacity-0 md:-translate-x-6 md:pointer-events-none"
            }`}
          >
            {verificationSent ? (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 space-y-3">
                <div className="flex items-center gap-2 text-emerald-900 font-semibold text-base">
                  <MailCheck className="h-5 w-5 text-emerald-700" />
                  <span>Verify your email address</span>
                </div>
                <p className="text-sm text-emerald-900/90">
                  We sent a verification link to <strong>{signupEmail}</strong>. Open the link to
                  verify your email and continue to hospital workspace onboarding.
                </p>
                <p className="text-xs text-emerald-900/75">
                  Didn&apos;t receive it? Check Spam/Promotions. Note: Supabase&apos;s default built-in
                  mailer is limited to 2 emails/hour unless custom SMTP is configured.
                </p>
                {errorMsg && (
                  <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {errorMsg}
                  </p>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleResendVerification}
                    className="rounded-xl border border-[#147D78] bg-white hover:bg-[#F0F8F5] px-4 py-2.5 text-sm font-semibold text-[#105F5B] disabled:opacity-50"
                  >
                    {loading ? "Sending..." : "Resend verification email"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setVerificationSent(false);
                      switchMode("signin");
                    }}
                    className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2.5 text-sm font-semibold text-white"
                  >
                    Return to Sign in
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <h2 className="text-2xl font-semibold text-[#192F36]">Create account</h2>
                <p className="text-xs text-[#718389] mt-1">
                  Register your staff account and set up your hospital workspace.
                </p>

                <form onSubmit={handleSignup} className="mt-4 space-y-2.5">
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
                        placeholder="Dr. Ananya Rao"
                        className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 px-3 py-2 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                      />
                    </div>
                    <div>
                      <label htmlFor="su-hosp" className="block text-xs font-medium text-[#192F36] mb-1">
                        Hospital / organization
                      </label>
                      <input
                        id="su-hosp"
                        type="text"
                        value={hospitalName}
                        onChange={(e) => setHospitalName(e.target.value)}
                        placeholder="City Care Hospital"
                        className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 px-3 py-2 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="su-email" className="block text-xs font-medium text-[#192F36] mb-1">
                      Work email
                    </label>
                    <input
                      id="su-email"
                      type="email"
                      value={signupEmail}
                      onChange={(e) => setSignupEmail(e.target.value)}
                      placeholder="name@hospital.org"
                      className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 px-3 py-2 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
                          placeholder="Min 6 chars"
                          className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 pl-3 pr-14 py-2 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowSignupPw((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-[#718389] hover:text-[#147D78]"
                        >
                          {showSignupPw ? "HIDE" : "SHOW"}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="su-pw2" className="block text-xs font-medium text-[#192F36] mb-1">
                        Confirm password
                      </label>
                      <input
                        id="su-pw2"
                        type={showSignupPw ? "text" : "password"}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Repeat"
                        className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 px-3 py-2 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                      />
                    </div>
                  </div>

                  <label className="flex items-start gap-2 text-xs text-[#718389] cursor-pointer pt-0.5">
                    <input
                      type="checkbox"
                      checked={acceptedTerms}
                      onChange={(e) => setAcceptedTerms(e.target.checked)}
                      className="mt-0.5 rounded border-[#E3ECE9] text-[#147D78] focus:ring-[#147D78]"
                    />
                    <span>
                      I accept the terms and understand WardRelay coordinates administrative
                      readiness only (no autonomous clinical decisions).
                    </span>
                  </label>

                  {errorMsg && isSignup && (
                    <p className="animate-shake rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                      {errorMsg}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={loading || !supabaseReady}
                    className="w-full min-h-[42px] rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white text-sm font-semibold transition-all disabled:opacity-60"
                  >
                    {loading ? "Creating account..." : "Create account"}
                  </button>
                </form>

                <button
                  type="button"
                  onClick={handleGoogleAuth}
                  disabled={!supabaseReady}
                  className="mt-2 w-full min-h-[40px] rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-4 text-xs font-semibold text-[#192F36] flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#E7F4F0] text-[11px] font-bold text-[#147D78]">
                    G
                  </span>
                  <span>Continue with Google</span>
                </button>

                <p className="mt-3 text-center text-xs text-[#718389]">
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

          {/* RIGHT SLOT: Sign In */}
          <div
            className={`p-6 sm:p-10 flex flex-col justify-center transition-all duration-500 ${
              !isSignup
                ? "opacity-100 translate-x-0 pointer-events-auto"
                : "hidden md:flex md:opacity-0 md:translate-x-6 md:pointer-events-none"
            }`}
          >
            <div>
              <h2 className="text-2xl font-semibold text-[#192F36]">Welcome back</h2>
              <p className="text-xs text-[#718389] mt-1">
                Sign in to your WardRelay hospital workspace.
              </p>

              {!supabaseReady && (
                <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  Supabase authentication is not configured. Check environment variables.
                </div>
              )}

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
                    placeholder="name@hospital.org"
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
                  <Link
                    href="/forgot-password"
                    className="text-[#147D78] font-medium hover:underline"
                  >
                    Forgot password?
                  </Link>
                </div>

                {errorMsg && !isSignup && (
                  <p className="animate-shake rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                    {errorMsg}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={loading || !supabaseReady}
                  className="w-full min-h-[44px] rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white text-sm font-semibold transition-all disabled:opacity-60"
                >
                  {loading ? "Signing in..." : "Sign in"}
                </button>
              </form>

              <button
                type="button"
                onClick={handleGoogleAuth}
                disabled={!supabaseReady}
                className="mt-3 w-full min-h-[42px] rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-4 text-xs font-semibold text-[#192F36] flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#E7F4F0] text-[11px] font-bold text-[#147D78]">
                  G
                </span>
                <span>Sign in with Google</span>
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
              <div className="mt-3 pt-3 border-t border-[#E3ECE9] text-center">
                <Link
                  href="/judge-demo"
                  className="text-xs font-semibold text-[#105F5B] hover:text-[#147D78] hover:underline"
                >
                  Evaluating for hackathon? Launch Interactive Judge Demo →
                </Link>
              </div>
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
          <div
            className="pointer-events-none absolute -bottom-14 -left-10 h-56 w-56 rounded-full opacity-35"
            style={{ background: "radial-gradient(circle at 30% 30%, #4FD1C5, #0F625F 70%)" }}
          />
          <div
            className="pointer-events-none absolute top-16 -right-12 h-36 w-36 rounded-full opacity-25"
            style={{ background: "radial-gradient(circle at 35% 35%, #81E6D9, #105F5B 75%)" }}
          />

          <Link
            href="/"
            className={`relative z-10 flex items-center gap-2.5 hover:opacity-90 transition-opacity ${isSignup ? "justify-end" : ""}`}
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white text-[#0F625F] font-bold text-sm">
              W
            </span>
            <span className="text-sm font-semibold tracking-wide">WardRelay</span>
          </Link>

          <div className="relative z-10 my-auto">
            {isSignup ? (
              <>
                <h1 className="text-3xl font-bold tracking-tight uppercase leading-tight">
                  Start Your Workspace
                </h1>
                <p className="mt-2 text-xs font-semibold tracking-widest uppercase text-[#E7F4F0]/90">
                  Verified Hospital Onboarding
                </p>
                <p className="mt-3 text-sm text-[#E7F4F0]/85 leading-relaxed">
                  Align nursing, pharmacy, billing, and clinicians with source-backed checklists and
                  auditable human handoffs.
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
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>Administrative readiness workflow • Human review required</span>
          </div>
        </div>
        </>
        )}
      </div>
    </div>
  );
}
