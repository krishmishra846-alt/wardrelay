"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Eye, EyeOff, KeyRound, LogOut } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { getPortalHome, useRole } from "@/components/providers/role-provider";
import type { Role } from "@/types/wardrelay";

export default function FirstLoginPasswordPage() {
  const router = useRouter();
  const { user, refreshSession, signOut, toast } = useRole();

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (newPassword !== confirmPassword) {
      setErrorMsg("Passwords do not match.");
      return;
    }
    if (newPassword.length < 8 || !/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      setErrorMsg("Password must be at least 8 characters and include uppercase, lowercase, and a digit.");
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ status: string; role: Role | null }>("/api/v1/account/change-initial-password", {
        method: "POST",
        body: JSON.stringify({
          new_password: newPassword,
          confirm_password: confirmPassword,
        }),
      });
      await refreshSession();
      toast("Password updated successfully. Welcome to WardRelay AI.", "success");
      router.replace(getPortalHome(res.role || user?.role));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update your password.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7F6] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md rounded-3xl border border-[#E3ECE9] bg-white p-7 sm:p-9 shadow-[0_20px_50px_rgba(15,98,95,0.08)] space-y-6">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#E7F4F0] text-[#147D78]">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-[#192F36]">Set Your New Password</h1>
            <p className="text-xs text-[#718389]">Required on first login before accessing hospital workflows.</p>
          </div>
        </div>

        {user && (
          <div className="rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] px-3.5 py-2.5 text-xs text-[#718389]">
            Signed in as <strong className="text-[#192F36]">{user.email}</strong>
          </div>
        )}

        {errorMsg && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="fl-new-pw" className="block text-xs font-medium text-[#192F36] mb-1">
              New password
            </label>
            <div className="relative">
              <input
                id="fl-new-pw"
                type={showPw ? "text" : "password"}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 8 chars, upper, lower, digit"
                className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 px-3.5 py-2.5 pr-12 text-sm focus:bg-white focus:border-[#147D78] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#718389] hover:text-[#192F36]"
                aria-label="Toggle password visibility"
              >
                {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="fl-confirm-pw" className="block text-xs font-medium text-[#192F36] mb-1">
              Confirm new password
            </label>
            <input
              id="fl-confirm-pw"
              type={showPw ? "text" : "password"}
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6]/60 px-3.5 py-2.5 text-sm focus:bg-white focus:border-[#147D78] focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white text-sm font-semibold disabled:opacity-60"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>{loading ? "Updating password..." : "Save Password & Continue"}</span>
          </button>
        </form>

        <button
          type="button"
          onClick={() => void signOut()}
          className="w-full inline-flex items-center justify-center gap-1.5 text-xs font-medium text-[#718389] hover:text-red-700"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );
}
