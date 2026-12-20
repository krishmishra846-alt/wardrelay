"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { useRole } from "@/components/providers/role-provider";
import {
  Breadcrumbs,
  Card,
  EmptyState,
  PageHeader,
  SkeletonBlock,
} from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api/client";
import type { AuditEvent } from "@/types/wardrelay";

export default function AuditLogPage() {
  const { role } = useRole();
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [filterText, setFilterText] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<AuditEvent[]>("/api/v1/audit-events", {}, role)
      .then((res) => setEvents(res))
      .catch(() => setEvents([]))
      .finally(() => setLoading(false));
  }, [role]);

  const filtered = events.filter((e) => {
    if (!filterText.trim()) return true;
    const needle = filterText.trim().toLowerCase();
    return (
      (e.case_code || "").toLowerCase().includes(needle) ||
      e.actor_name.toLowerCase().includes(needle) ||
      e.event_type.toLowerCase().includes(needle) ||
      e.summary.toLowerCase().includes(needle)
    );
  });

  return (
    <div className="space-y-5">
      <Breadcrumbs items={[{ label: "Overview", href: "/app/dashboard" }, { label: "Audit log" }]} />
      <PageHeader
        title="Audit log"
        subtitle="Append-only chronological record of workflow changes and human confirmations."
      />

      <div className="relative max-w-xl">
        <Search className="h-4 w-4 text-[#73858A] absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="search"
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          placeholder="Filter by case, actor, event type or summary..."
          className="w-full rounded-xl border border-[#E3ECE9] bg-white pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
        />
      </div>

      {loading ? (
        <SkeletonBlock className="h-72" />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No audit events match this filter"
          description="Clear the search filter to view all chronological events."
        />
      ) : (
        <Card className="p-6">
          <ul className="space-y-4">
            {filtered.map((ev) => (
              <li
                key={ev.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-[#E3ECE9] last:border-b-0 last:pb-0"
              >
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#147D78] shrink-0" />
                  <span className="font-mono text-xs text-[#73858A]">
                    {ev.created_at.replace("T", " ").slice(0, 19)} UTC
                  </span>
                  <span className="font-semibold text-[#192F36]">{ev.actor_name}</span>
                  <span className="rounded-full bg-[#F4F7F6] px-2 py-0.5 text-[11px] text-[#73858A]">
                    {ev.actor_role}
                  </span>
                  <span className="text-[#192F36]/90">{ev.summary}</span>
                  {ev.is_mock && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                      Sample AI / Mock
                    </span>
                  )}
                </div>
                {ev.case_code && (
                  <Link
                    href={`/app/cases/${ev.case_code}`}
                    className="text-xs font-semibold text-[#147D78] hover:underline shrink-0"
                  >
                    {ev.case_code}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
