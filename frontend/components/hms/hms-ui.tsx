"use client";

import React from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { ROLE_META, useRole } from "@/components/providers/role-provider";

export function HmsPageHeader({
  title,
  subtitle,
  onRefresh,
  loading,
  actions,
}: {
  title: string;
  subtitle?: string;
  onRefresh?: () => void;
  loading?: boolean;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#192F36]">{title}</h1>
        {subtitle && <p className="text-sm text-[#718389] mt-0.5">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {actions}
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-3.5 py-2 text-xs font-medium text-[#192F36]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function HmsKpiGrid({
  items,
}: {
  items: { label: string; value: string | number; tone?: "default" | "teal" | "amber" | "red" }[];
}) {
  const toneMap = {
    default: "text-[#192F36]",
    teal: "text-[#105F5B]",
    amber: "text-amber-700",
    red: "text-red-700",
  };
  return (
    <div className="grid gap-4 grid-cols-2 lg:grid-cols-4 mb-6">
      {items.map((kpi) => (
        <div key={kpi.label} className="rounded-2xl border border-[#E3ECE9] bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-[#718389]">{kpi.label}</div>
          <div className={`mt-2 text-2xl font-semibold ${toneMap[kpi.tone || "default"]}`}>
            {kpi.value}
          </div>
        </div>
      ))}
    </div>
  );
}

export function HmsBadge({ status }: { status: string }) {
  const s = status.toUpperCase();
  const cls =
    s === "AVAILABLE" || s === "PAID" || s === "DISPENSED" || s === "COMPLETED" || s === "ADMINISTERED" || s === "DISCHARGED" || s === "ACCEPTED" || s === "ACTIVE" || s === "READY_FOR_ADMINISTRATION"
      ? "bg-emerald-50 text-emerald-800 border-emerald-200"
      : s === "OCCUPIED" || s === "ADMITTED" || s === "SCHEDULED" || s === "RUNNING" || s === "ORDERED" || s === "IN_PROGRESS" || s === "CHECKED_IN" || s === "IN_CONSULTATION"
      ? "bg-sky-50 text-sky-800 border-sky-200"
      : s === "PENDING_CLEANING" || s === "PENDING_FINAL" || s === "PENDING" || s === "PENDING_DISPENSE" || s === "DISCHARGE_INITIATED" || s === "CLARIFICATION_NEEDED" || s === "DELAYED" || s === "WARNING"
      ? "bg-amber-50 text-amber-800 border-amber-200"
      : s === "CRITICAL" || s === "CANCELLED" || s === "REVOKED" || s === "EXPIRED" || s === "REFUSED" || s === "MAINTENANCE"
      ? "bg-red-50 text-red-800 border-red-200"
      : "bg-slate-50 text-slate-700 border-slate-200";
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${cls}`}>
      {status.replace(/_/g, " ")}
    </span>
  );
}

export function HmsError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
      <AlertCircle className="h-4 w-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

export function HmsCard({ title, subtitle, children, className = "" }: { title?: string; subtitle?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl border border-[#E3ECE9] bg-white shadow-xs overflow-hidden ${className}`}>
      {(title || subtitle) && (
        <div className="px-5 py-4 border-b border-[#E3ECE9]">
          {title && <h2 className="text-sm font-semibold text-[#192F36]">{title}</h2>}
          {subtitle && <p className="text-xs text-[#718389] mt-0.5">{subtitle}</p>}
        </div>
      )}
      {children}
    </div>
  );
}

export function HmsProfileView({ portalLabel }: { portalLabel: string }) {
  const { user } = useRole();
  return (
    <div>
      <HmsPageHeader title="My Profile" subtitle={`${portalLabel} account details`} />
      <HmsCard className="p-6 max-w-xl">
        <div className="space-y-3 text-sm">
          <div className="flex justify-between py-2 border-b border-[#E3ECE9]">
            <span className="text-[#718389]">Name</span>
            <span className="font-medium text-[#192F36]">{user?.name || "—"}</span>
          </div>
          <div className="flex justify-between py-2 border-b border-[#E3ECE9]">
            <span className="text-[#718389]">Email</span>
            <span className="font-medium text-[#192F36]">{user?.email || "—"}</span>
          </div>
          <div className="flex justify-between py-2 border-b border-[#E3ECE9]">
            <span className="text-[#718389]">Hospital Workspace</span>
            <span className="font-medium text-[#192F36]">{user?.hospital_name || "—"}</span>
          </div>
          <div className="flex justify-between py-2 border-b border-[#E3ECE9]">
            <span className="text-[#718389]">Role</span>
            <span className="font-semibold text-[#105F5B]">{user ? ROLE_META[user.role]?.label : "—"}</span>
          </div>
          <div className="flex justify-between py-2">
            <span className="text-[#718389]">Department</span>
            <span className="font-medium text-[#192F36]">{user?.department || "—"}</span>
          </div>
        </div>
      </HmsCard>
    </div>
  );
}
