"use client";

import React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock,
  Info,
  XCircle,
} from "lucide-react";

export function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-2xl border border-[#E3ECE9] bg-white shadow-[0_1px_2px_rgba(25,47,54,0.03)] ${className}`}
    >
      {children}
    </div>
  );
}

export function StatusChip({
  status,
  label,
}: {
  status: string;
  label?: string;
}) {
  const normalized = status.toLowerCase();
  const display =
    label ||
    normalized
      .replace(/_/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());

  if (
    normalized === "confirmed" ||
    normalized === "ready_for_human_review" ||
    normalized === "review_acknowledged" ||
    normalized === "reviewed" ||
    normalized === "done" ||
    normalized === "active"
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800 whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
        <span>{display}</span>
      </span>
    );
  }

  if (
    normalized === "blocked" ||
    normalized === "urgent" ||
    normalized === "high" ||
    normalized === "extraction_failed" ||
    normalized === "overdue"
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-800 whitespace-nowrap">
        <XCircle className="h-3.5 w-3.5 text-red-600 shrink-0" />
        <span>{display}</span>
      </span>
    );
  }

  if (
    normalized === "in_progress" ||
    normalized === "needs_confirmation" ||
    normalized === "needs_review" ||
    normalized === "manual_review_required" ||
    normalized === "returned"
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 whitespace-nowrap">
        <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
        <span>{display}</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-sky-800 whitespace-nowrap">
      <Clock className="h-3.5 w-3.5 text-sky-600 shrink-0" />
      <span>{display}</span>
    </span>
  );
}

export function Breadcrumbs({
  items,
}: {
  items: { label: string; href?: string }[];
}) {
  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-[#73858A] mb-2">
      {items.map((item, idx) => (
        <React.Fragment key={`${item.label}-${idx}`}>
          {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-[#73858A]" />}
          {item.href ? (
            <Link href={item.href} className="hover:text-[#147D78] transition-colors">
              {item.label}
            </Link>
          ) : (
            <span className="text-[#192F36] font-medium">{item.label}</span>
          )}
        </React.Fragment>
      ))}
    </nav>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#192F36]">{title}</h1>
        {subtitle && <p className="text-sm text-[#73858A] mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <Card className="p-8 text-center">
      <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-[#F0F8F5] text-[#147D78]">
        <Info className="h-5 w-5" />
      </div>
      <h3 className="text-sm font-semibold text-[#192F36]">{title}</h3>
      <p className="mx-auto mt-1 max-w-md text-xs text-[#73858A]">{description}</p>
      {action && <div className="mt-4 flex justify-center gap-2">{action}</div>}
    </Card>
  );
}

export function SkeletonBlock({ className = "h-24 w-full" }: { className?: string }) {
  return <div className={`animate-pulse rounded-xl bg-[#E7F4F0]/70 ${className}`} />;
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  destructive = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      role="dialog"
      aria-modal="true"
    >
      <Card className="w-full max-w-md p-6">
        <h3 className="text-base font-semibold text-[#192F36]">{title}</h3>
        <p className="mt-2 text-sm text-[#73858A]">{description}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] rounded-xl border border-[#E3ECE9] bg-white px-4 text-sm font-medium text-[#192F36] hover:bg-[#F4F7F6]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`min-h-[40px] rounded-xl px-4 text-sm font-medium text-white ${
              destructive
                ? "bg-red-600 hover:bg-red-700"
                : "bg-[#147D78] hover:bg-[#0F625F]"
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </Card>
    </div>
  );
}
