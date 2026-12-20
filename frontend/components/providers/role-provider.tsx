"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { ApiError, apiFetch } from "@/lib/api/client";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Role, UserContext } from "@/types/wardrelay";

export const ROLE_META: Record<Role, { label: string; department: string }> = {
  administrator: { label: "Administrator", department: "Coordination" },
  ward_coordinator: { label: "Ward Coordinator", department: "Coordination" },
  nurse: { label: "Nurse", department: "Nursing" },
  pharmacy: { label: "Pharmacy", department: "Pharmacy" },
  billing: { label: "Billing", department: "Billing" },
  clinician: { label: "Clinician", department: "Clinician" },
};

interface AuthIdentityResponse {
  user_id: string;
  email: string;
  name: string;
  email_verified: boolean;
  onboarded: boolean;
  hospital_id: string | null;
  hospital_name: string | null;
  role: Role | null;
  department: UserContext["department"] | null;
  designation?: string;
}

interface ToastItem {
  id: string;
  type: "success" | "error" | "info";
  message: string;
}

interface AuthContextValue {
  role: Role;
  user: UserContext | null;
  authLoading: boolean;
  refreshSession: () => Promise<void>;
  signOut: () => Promise<void>;
  toast: (message: string, type?: "success" | "error" | "info") => void;
  copilotOpen: boolean;
  setCopilotOpen: (open: boolean) => void;
  copilotCaseCode: string | null;
  setCopilotCaseCode: (code: string | null) => void;
}

const RoleContext = createContext<AuthContextValue | null>(null);

export function RoleProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<UserContext | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotCaseCode, setCopilotCaseCode] = useState<string | null>(null);

  const loadIdentity = useCallback(async () => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setUser(null);
      setAuthLoading(false);
      return;
    }

    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      setUser(null);
      setAuthLoading(false);
      if (pathname.startsWith("/app") || pathname.startsWith("/onboarding")) {
        router.replace("/login");
      }
      return;
    }

    try {
      const me = await apiFetch<AuthIdentityResponse>("/api/v1/me");
      if (!me.onboarded || !me.hospital_id || !me.role || !me.department) {
        setUser(null);
        if (pathname.startsWith("/app")) {
          router.replace("/onboarding");
        }
      } else {
        setUser({
          user_id: me.user_id,
          name: me.name,
          email: me.email,
          role: me.role,
          department: me.department,
          hospital_id: me.hospital_id,
          hospital_name: me.hospital_name || "Hospital Workspace",
        });
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
        if (pathname.startsWith("/app") || pathname.startsWith("/onboarding")) {
          router.replace("/login");
        }
      }
    } finally {
      setAuthLoading(false);
    }
  }, [pathname, router]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadIdentity();
    }, 0);
    return () => clearTimeout(t);
  }, [loadIdentity]);

  const signOut = useCallback(async () => {
    const supabase = getSupabaseBrowserClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    setUser(null);
    router.replace("/login");
  }, [router]);

  const toast = useCallback((message: string, type: "success" | "error" | "info" = "info") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  return (
    <RoleContext.Provider
      value={{
        role: user?.role || "ward_coordinator",
        user,
        authLoading,
        refreshSession: loadIdentity,
        signOut,
        toast,
        copilotOpen,
        setCopilotOpen,
        copilotCaseCode,
        setCopilotCaseCode,
      }}
    >
      {children}
      <div
        aria-live="polite"
        className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm shadow-md bg-white ${
              t.type === "error"
                ? "border-red-200 text-red-800"
                : t.type === "success"
                ? "border-emerald-200 text-emerald-900"
                : "border-[#E3ECE9] text-[#192F36]"
            }`}
          >
            {t.type === "error" ? (
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
            ) : t.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <Info className="h-4 w-4 shrink-0 mt-0.5 text-[#147D78]" />
            )}
            <span className="flex-1 leading-snug">{t.message}</span>
            <button
              type="button"
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className="text-[#718389] hover:text-[#192F36] p-0.5"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </RoleContext.Provider>
  );
}

export function useRole() {
  const ctx = useContext(RoleContext);
  if (!ctx) throw new Error("useRole must be used within RoleProvider");
  return ctx;
}
