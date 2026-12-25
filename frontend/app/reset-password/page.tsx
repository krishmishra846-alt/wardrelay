"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api/client";
import { getPortalHome, useRole } from "@/components/providers/role-provider";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Role } from "@/types/wardrelay";

export default function ResetPasswordPage() {
  const router = useRouter();
  const { toast } = useRole();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (password.length < 6) {
      setErrorMsg("Password must be at least 6 characters.");
      return;
    }
    if (password !== confirm) {
      setErrorMsg("Passwords do not match.");
      return;
    }
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setErrorMsg("Authentication service is not configured.");
      return;
    }
    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        setErrorMsg(error.message);
        return;
      }
      toast("Password updated successfully.", "success");
      try {
        const me = await apiFetch<{ role: Role | null; onboarded: boolean }>("/api/v1/me");
        if (me.onboarded && me.role) {
          router.push(getPortalHome(me.role));
          return;
        }
      } catch {
        // Fallback to login below
      }
      router.push("/login");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update password.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7F6] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl border border-[#E3ECE9] bg-white p-7 shadow-sm">
        <h1 className="text-xl font-semibold text-[#192F36]">Set a new password</h1>
        <p className="text-xs text-[#718389] mt-1">
          Enter a new password for your WardRelay account.
        </p>
        <form onSubmit={handleReset} className="mt-5 space-y-3">
          <div>
            <label htmlFor="np-pw" className="block text-xs font-medium text-[#192F36] mb-1">
              New password
            </label>
            <input
              id="np-pw"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
            />
          </div>
          <div>
            <label htmlFor="np-pw2" className="block text-xs font-medium text-[#192F36] mb-1">
              Confirm new password
            </label>
            <input
              id="np-pw2"
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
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
            {loading ? "Updating..." : "Update password"}
          </button>
        </form>
      </div>
    </div>
  );
}
