"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { apiFetch, getStoredDemoRole, setStoredDemoRole } from "@/lib/api/client";
import type { Role, UserContext } from "@/types/wardrelay";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";

export const ROLE_META: Record<Role, { label: string; name: string; department: string }> = {
  administrator: { label: "Administrator", name: "Alex Morgan", department: "Coordination" },
  ward_coordinator: { label: "Ward Coordinator", name: "Maya Patil", department: "Coordination" },
  nurse: { label: "Nurse", name: "Ravi Shah", department: "Nursing" },
  pharmacy: { label: "Pharmacy", name: "Ananya Khan", department: "Pharmacy" },
  billing: { label: "Billing", name: "Sneha Rao", department: "Billing" },
  clinician: { label: "Clinician", name: "Dr. Vikram Nair", department: "Clinician" },
};

interface ToastItem {
  id: string;
  type: "success" | "error" | "info";
  message: string;
}

interface RoleContextValue {
  role: Role;
  user: UserContext;
  setRole: (role: Role) => void;
  toast: (message: string, type?: "success" | "error" | "info") => void;
  copilotOpen: boolean;
  setCopilotOpen: (open: boolean) => void;
  copilotCaseCode: string | null;
  setCopilotCaseCode: (code: string | null) => void;
}

const RoleContext = createContext<RoleContextValue | null>(null);

function makeFallbackUser(role: Role): UserContext {
  const meta = ROLE_META[role];
  return {
    user_id: `demo-${role}`,
    name: meta.name,
    email: `${role}@northside.demo`,
    role,
    department: meta.department as UserContext["department"],
    hospital_id: "hosp-northside-01",
    hospital_name: "Northside General",
  };
}

export function RoleProvider({ children }: { children: React.ReactNode }) {
  const [role, setRoleState] = useState<Role>("administrator");
  const [user, setUser] = useState<UserContext>(makeFallbackUser("administrator"));
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotCaseCode, setCopilotCaseCode] = useState<string | null>("WR-26018");

  useEffect(() => {
    const saved = getStoredDemoRole();
    apiFetch<UserContext>("/api/v1/me", {}, saved)
      .then((u) => {
        setRoleState(saved);
        setUser(u);
      })
      .catch(() => {
        setRoleState(saved);
        setUser(makeFallbackUser(saved));
      });
  }, []);

  const setRole = useCallback((nextRole: Role) => {
    setStoredDemoRole(nextRole);
    setRoleState(nextRole);
    setUser(makeFallbackUser(nextRole));
    apiFetch<UserContext>("/api/v1/me", {}, nextRole)
      .then((u) => setUser(u))
      .catch(() => setUser(makeFallbackUser(nextRole)));
  }, []);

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
        role,
        user,
        setRole,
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
              className="text-[#73858A] hover:text-[#192F36] p-0.5"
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
