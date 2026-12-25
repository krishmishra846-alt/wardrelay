"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { ApiError, apiFetch, clearDemoToken, getDemoToken } from "@/lib/api/client";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Role, UserContext } from "@/types/wardrelay";

export const ROLE_META: Record<Role, { label: string; department: string }> = {
  administrator: { label: "Administrator", department: "Coordination" },
  ward_coordinator: { label: "Ward Coordinator", department: "Coordination" },
  nurse: { label: "Nurse", department: "Nursing" },
  pharmacy: { label: "Pharmacy", department: "Pharmacy" },
  billing: { label: "Billing", department: "Billing" },
  clinician: { label: "Clinician", department: "Clinician" },
  patient: { label: "Patient", department: "Patient" },
};

export function getPortalHome(role?: Role | string | null): string {
  switch (role) {
    case "administrator":
      return "/admin/dashboard";
    case "ward_coordinator":
      return "/ward-coordinator/dashboard";
    case "nurse":
      return "/nurse/dashboard";
    case "clinician":
      return "/clinician/dashboard";
    case "pharmacy":
      return "/pharmacy/dashboard";
    case "billing":
      return "/billing/dashboard";
    case "patient":
      return "/patient/dashboard";
    default:
      return "/app/dashboard";
  }
}

interface AuthIdentityResponse {
  user_id: string;
  email: string;
  name: string;
  email_verified: boolean;
  onboarded: boolean;
  is_demo: boolean;
  demo_session_id: string | null;
  demo_expires_at: string | null;
  hospital_id: string | null;
  hospital_name: string | null;
  role: Role | null;
  department: UserContext["department"] | null;
  designation?: string;
  can_invite_operational_staff?: boolean;
  assigned_ward_id?: string | null;
  linked_patient_id?: string | null;
  must_change_password?: boolean;
}

interface ToastItem {
  id: string;
  type: "success" | "error" | "info";
  message: string;
}

interface AuthContextValue {
  role: Role;
  user: UserContext | null;
  isDemoSession: boolean;
  demoExpiresAt: string | null;
  authLoading: boolean;
  refreshSession: () => Promise<void>;
  switchDemoRole: (nextRole: Role) => Promise<void>;
  resetDemoSession: () => Promise<void>;
  exitDemoSession: () => Promise<void>;
  signOut: () => Promise<void>;
  toast: (message: string, type?: "success" | "error" | "info") => void;
  copilotOpen: boolean;
  setCopilotOpen: (open: boolean) => void;
  copilotCaseCode: string | null;
  setCopilotCaseCode: (code: string | null) => void;
  tourOpen: boolean;
  setTourOpen: (open: boolean) => void;
}

const RoleContext = createContext<AuthContextValue | null>(null);

export function RoleProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<UserContext | null>(null);
  const [isDemoSession, setIsDemoSession] = useState(false);
  const [demoExpiresAt, setDemoExpiresAt] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotCaseCode, setCopilotCaseCode] = useState<string | null>(null);
  const [tourOpen, setTourOpen] = useState(false);

  const toast = useCallback((message: string, type: "success" | "error" | "info" = "info") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => {
      if (prev.some((t) => t.message === message && t.type === type)) {
        return prev;
      }
      return [...prev, { id, type, message }];
    });
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const loadIdentity = useCallback(async () => {
    const supabase = getSupabaseBrowserClient();
    const hasSupabaseSession = supabase ? Boolean((await supabase.auth.getSession()).data.session) : false;
    const hasDemoToken = Boolean(getDemoToken()) || (typeof document !== "undefined" && document.cookie.includes("wardrelay_demo_active=1"));

    if (!hasSupabaseSession && !hasDemoToken) {
      setUser(null);
      setIsDemoSession(false);
      setAuthLoading(false);
      if (pathname.startsWith("/app") || pathname.startsWith("/onboarding")) {
        router.replace("/login");
      }
      return;
    }

    try {
      const me = await apiFetch<AuthIdentityResponse>("/api/v1/me");
      setIsDemoSession(Boolean(me.is_demo));
      setDemoExpiresAt(me.demo_expires_at || null);
      if (!me.onboarded || !me.hospital_id || !me.role || !me.department) {
        setUser(null);
        // Allow unlinked Google-authenticated patients to stay on /patient/* to enter UHID + code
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
          designation: me.designation,
          can_invite_operational_staff: Boolean(me.can_invite_operational_staff),
          assigned_ward_id: me.assigned_ward_id,
          linked_patient_id: me.linked_patient_id,
          must_change_password: Boolean(me.must_change_password),
        });
        const isAllowedWhilePwReset =
          pathname === "/account/first-login-password" ||
          pathname === "/login" ||
          pathname.endsWith("/login");
        if (me.must_change_password && !me.is_demo && !isAllowedWhilePwReset) {
          router.replace("/account/first-login-password");
        }
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearDemoToken();
        setUser(null);
        setIsDemoSession(false);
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
    const supabase = getSupabaseBrowserClient();
    const sub = supabase?.auth.onAuthStateChange((_event) => {
      void loadIdentity();
    });
    return () => {
      clearTimeout(t);
      sub?.data.subscription.unsubscribe();
    };
  }, [loadIdentity]);

  const switchDemoRole = useCallback(
    async (nextRole: Role) => {
      await apiFetch("/api/v1/judge-demo/role", {
        method: "POST",
        body: JSON.stringify({ role: nextRole }),
      });
      await loadIdentity();
      toast(`Switched demo role to ${ROLE_META[nextRole].label}`, "info");
    },
    [loadIdentity, toast]
  );

  const resetDemoSession = useCallback(async () => {
    await apiFetch("/api/v1/judge-demo/reset", { method: "POST" });
    toast("Demo workspace reset to initial synthetic seed state.", "success");
    window.location.href = "/app/dashboard";
  }, [toast]);

  const exitDemoSession = useCallback(async () => {
    try {
      await apiFetch("/api/v1/judge-demo/exit", { method: "POST" });
    } catch {
      // ignore if already expired
    }
    clearDemoToken();
    setUser(null);
    setIsDemoSession(false);
    router.replace("/judge-demo");
  }, [router]);

  const signOut = useCallback(async () => {
    if (isDemoSession) {
      await exitDemoSession();
      return;
    }
    const supabase = getSupabaseBrowserClient();
    if (supabase) {
      await supabase.auth.signOut({ scope: "local" });
    }
    clearDemoToken();
    setUser(null);
    router.replace("/login");
  }, [isDemoSession, exitDemoSession, router]);

  return (
    <RoleContext.Provider
      value={{
        role: user?.role || "ward_coordinator",
        user,
        isDemoSession,
        demoExpiresAt,
        authLoading,
        refreshSession: loadIdentity,
        switchDemoRole,
        resetDemoSession,
        exitDemoSession,
        signOut,
        toast,
        copilotOpen,
        setCopilotOpen,
        copilotCaseCode,
        setCopilotCaseCode,
        tourOpen,
        setTourOpen,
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
