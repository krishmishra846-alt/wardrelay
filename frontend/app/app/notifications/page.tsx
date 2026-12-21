"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  FileWarning,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import {
  Breadcrumbs,
  Card,
  EmptyState,
  PageHeader,
  SkeletonBlock,
} from "@/components/ui/primitives";

interface NotificationItem {
  id: string;
  type: "task_overdue" | "task_urgent" | "document_review" | "ready_for_review" | "audit_activity";
  severity: "critical" | "warning" | "info" | "neutral";
  title: string;
  description: string;
  href: string;
  case_id: string | null;
  created_at: string;
  read: boolean;
}

interface NotificationsResponse {
  unread_count: number;
  total_count: number;
  items: NotificationItem[];
}

const EVENT_FILTERS = [
  { id: "all", label: "All Events" },
  { id: "task_overdue", label: "Overdue Tasks" },
  { id: "task_urgent", label: "Urgent / High Tasks" },
  { id: "document_review", label: "Document Reviews" },
  { id: "ready_for_review", label: "Ready for Review" },
  { id: "audit_activity", label: "Audit Activity" },
];

export default function NotificationsPage() {
  const [data, setData] = useState<NotificationsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [eventType, setEventType] = useState("all");
  const [unreadOnly, setUnreadOnly] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (eventType !== "all") params.set("event_type", eventType);
      if (unreadOnly) params.set("unread_only", "true");
      const res = await apiFetch<NotificationsResponse>(`/api/v1/notifications?${params.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load notifications.");
    } finally {
      setLoading(false);
    }
  }, [eventType, unreadOnly]);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (eventType !== "all") params.set("event_type", eventType);
    if (unreadOnly) params.set("unread_only", "true");
    apiFetch<NotificationsResponse>(`/api/v1/notifications?${params.toString()}`)
      .then((res) => {
        if (active) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load notifications.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [eventType, unreadOnly]);

  async function markRead(id: string) {
    try {
      await apiFetch(`/api/v1/notifications/${encodeURIComponent(id)}/read`, { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mark notification as read.");
    }
  }

  async function markAllRead() {
    try {
      await apiFetch("/api/v1/notifications/read-all", { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mark all notifications as read.");
    }
  }

  function renderIcon(type: NotificationItem["type"]) {
    switch (type) {
      case "task_overdue":
        return <Clock className="h-4 w-4 text-red-600" />;
      case "task_urgent":
        return <AlertCircle className="h-4 w-4 text-amber-600" />;
      case "document_review":
        return <FileWarning className="h-4 w-4 text-amber-600" />;
      case "ready_for_review":
        return <ShieldCheck className="h-4 w-4 text-[#147D78]" />;
      default:
        return <Bell className="h-4 w-4 text-[#718389]" />;
    }
  }

  return (
    <div className="space-y-6 animate-page-enter">
      <Breadcrumbs
        items={[{ label: "Overview", href: "/app/dashboard" }, { label: "Notifications" }]}
      />

      <PageHeader
        title="Notification Center"
        subtitle={
          data
            ? `${data.unread_count} unread of ${data.total_count} operational alerts`
            : "Real-time workspace alerts derived from tasks, documents, and review queues."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void markAllRead()}
              disabled={!data || data.unread_count === 0}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#E3ECE9] bg-white px-3.5 py-2 text-xs font-medium text-[#192F36] hover:bg-[#F0F8F5] disabled:opacity-50"
            >
              <CheckCheck className="h-3.5 w-3.5 text-[#147D78]" />
              <span>Mark all read</span>
            </button>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#E3ECE9] bg-white px-3.5 py-2 text-xs font-medium text-[#192F36] hover:bg-[#F0F8F5]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>
        }
      />

      {/* Filters */}
      <Card className="p-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="flex flex-wrap gap-1.5">
            {EVENT_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setEventType(f.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  eventType === f.id
                    ? "bg-[#147D78] text-white"
                    : "bg-[#F4F7F6] text-[#718389] hover:text-[#192F36]"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 rounded-xl bg-[#F4F7F6] p-1">
            <button
              type="button"
              onClick={() => setUnreadOnly(false)}
              className={`rounded-lg px-3 py-1 text-xs font-medium ${
                !unreadOnly ? "bg-white text-[#192F36] shadow-xs" : "text-[#718389]"
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setUnreadOnly(true)}
              className={`rounded-lg px-3 py-1 text-xs font-medium ${
                unreadOnly ? "bg-white text-[#192F36] shadow-xs" : "text-[#718389]"
              }`}
            >
              Unread
            </button>
          </div>
        </div>
      </Card>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading && !data ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <SkeletonBlock key={i} className="h-20" />
          ))}
        </div>
      ) : data && data.items.length === 0 ? (
        <Card className="p-8">
          <EmptyState
            title="No notifications match this filter"
            description="Operational alerts appear here when tasks are overdue, documents need review, or cases reach Ready for Human Review."
          />
        </Card>
      ) : data ? (
        <Card>
          <div className="divide-y divide-[#E3ECE9]">
            {data.items.map((item) => (
              <div
                key={item.id}
                className={`flex flex-col justify-between gap-3 px-5 py-4 transition-colors sm:flex-row sm:items-center ${
                  item.read ? "bg-white" : "bg-[#F0F8F5]/60"
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E3ECE9] bg-white">
                    {renderIcon(item.type)}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-[#192F36]">{item.title}</span>
                      {!item.read && (
                        <span className="h-2 w-2 rounded-full bg-[#147D78]" title="Unread" />
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-[#718389]">{item.description}</p>
                    <p className="mt-1 text-[11px] text-[#718389]">
                      {item.created_at ? new Date(item.created_at).toLocaleString() : ""}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {!item.read && (
                    <button
                      type="button"
                      onClick={() => void markRead(item.id)}
                      className="rounded-lg border border-[#E3ECE9] bg-white px-3 py-1.5 text-xs font-medium text-[#718389] hover:text-[#192F36]"
                    >
                      Mark read
                    </button>
                  )}
                  <Link
                    href={item.href}
                    className="rounded-lg bg-[#147D78] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#105F5B]"
                  >
                    Open
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
