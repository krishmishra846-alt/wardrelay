"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Database, ShieldAlert, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { useRole } from "@/components/providers/role-provider";
import { HmsCard, HmsError, HmsPageHeader } from "@/components/hms/hms-ui";

interface ResetPreview {
  environment: string;
  supabase_project_ref: string;
  allowed_for_reset: boolean;
  refusal_reason: string | null;
  required_confirmation_phrase: string;
  counts: {
    demo_hospitals: number;
    demo_sessions: number;
    synthetic_patients: number;
    synthetic_cases: number;
    demo_tasks: number;
    demo_documents: number;
    expired_or_revoked_invitations: number;
    test_auth_users: number;
  };
  test_auth_user_emails: string[];
  preserved_guarantee: string;
}

interface MigrationAudit {
  migrations_directory: string;
  total_migrations: number;
  obsolete_files_found: number;
  migrations: {
    filename: string;
    size_bytes: number;
    category: string;
    safe_to_delete: boolean;
    reason: string;
  }[];
}

export default function SystemMaintenancePage() {
  const { toast } = useRole();
  const [preview, setPreview] = useState<ResetPreview | null>(null);
  const [migAudit, setMigAudit] = useState<MigrationAudit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [executing, setExecuting] = useState(false);

  const [phrase, setPhrase] = useState("");
  const [ackChecked, setAckChecked] = useState(false);
  const [includeTestUsers, setIncludeTestUsers] = useState(false);
  const [resetResult, setResetResult] = useState<{ backup_file: string; removed: Record<string, number> } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [p, m] = await Promise.all([
        apiFetch<ResetPreview>("/api/v1/admin/maintenance/factory-reset/preview", { method: "POST" }),
        apiFetch<MigrationAudit>("/api/v1/admin/maintenance/migration-status"),
      ]);
      setPreview(p);
      setMigAudit(m);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load maintenance status.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void loadAll(), 0);
    return () => clearTimeout(t);
  }, [loadAll]);

  const handleExecuteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview?.allowed_for_reset) return;
    setExecuting(true);
    setError(null);
    try {
      const res = await apiFetch<{ status: string; backup_file: string; removed: Record<string, number> }>(
        "/api/v1/admin/maintenance/factory-reset/execute",
        {
          method: "POST",
          body: JSON.stringify({
            confirmation_phrase: phrase,
            confirm_acknowledged: ackChecked,
            include_test_auth_users: includeTestUsers,
          }),
        }
      );
      setResetResult(res);
      setPhrase("");
      setAckChecked(false);
      toast("Development data reset completed with backup recorded.", "success");
      void loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Factory reset failed.");
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="space-y-6">
      <HmsPageHeader
        title="System Maintenance"
        subtitle="Safe development/test data factory reset and SQL migration history audit."
        onRefresh={() => void loadAll()}
        loading={loading}
      />
      <HmsError message={error} />

      {preview && (
        <HmsCard
          title="Development / Test Data Factory Reset"
          subtitle="Server-verified environment guard prevents accidental execution against production."
          className="p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] p-4 text-xs">
            <div>
              Environment: <strong className="text-[#192F36]">{preview.environment}</strong> • Project Ref:{" "}
              <strong className="font-mono text-[#192F36]">{preview.supabase_project_ref}</strong>
            </div>
            <span
              className={`rounded-full px-3 py-1 font-semibold ${
                preview.allowed_for_reset ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"
              }`}
            >
              {preview.allowed_for_reset ? "DEV RESET ENABLED" : "PROTECTED (RESET DISABLED)"}
            </span>
          </div>

          {!preview.allowed_for_reset && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900 flex items-start gap-2.5">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-emerald-700" />
              <span>{preview.refusal_reason}</span>
            </div>
          )}

          {/* Dry-Run Preview Counts */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#718389] mb-2.5">
              Dry-Run Preview (Targeted Synthetic / Demo Records)
            </h3>
            <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
              {Object.entries(preview.counts).map(([k, v]) => (
                <div key={k} className="rounded-xl border border-[#E3ECE9] p-3">
                  <div className="text-[11px] text-[#718389] capitalize">{k.replace(/_/g, " ")}</div>
                  <div className="text-xl font-semibold text-[#192F36] mt-1">{v}</div>
                </div>
              ))}
            </div>
            <p className="mt-2.5 text-xs text-[#718389]">{preview.preserved_guarantee}</p>
          </div>

          {preview.test_auth_user_emails.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs">
              <strong>Identified test Auth accounts:</strong> {preview.test_auth_user_emails.join(", ")}
            </div>
          )}

          {resetResult && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4" /> Reset completed safely
              </div>
              <p>Backup snapshot written: <span className="font-mono">{resetResult.backup_file}</span></p>
              <p>Removed: {JSON.stringify(resetResult.removed)}</p>
            </div>
          )}

          {preview.allowed_for_reset && (
            <form onSubmit={handleExecuteReset} className="space-y-4 pt-3 border-t border-[#E3ECE9]">
              <div className="rounded-xl border border-red-200 bg-red-50/60 p-3 text-xs text-red-800 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  A readable non-secret backup JSON snapshot will be created before any approved synthetic/demo records are deleted.
                </span>
              </div>

              <label className="flex items-center gap-2 text-xs text-[#192F36] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeTestUsers}
                  onChange={(e) => setIncludeTestUsers(e.target.checked)}
                />
                <span>Also remove explicitly tagged test/demo Auth users ({preview.counts.test_auth_users})</span>
              </label>

              <div>
                <label className="block text-xs font-medium text-[#192F36] mb-1">
                  Type <span className="font-mono font-bold">{preview.required_confirmation_phrase}</span> to confirm
                </label>
                <input
                  type="text"
                  required
                  value={phrase}
                  onChange={(e) => setPhrase(e.target.value)}
                  placeholder={preview.required_confirmation_phrase}
                  className="w-full max-w-md rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm font-mono"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-[#192F36] cursor-pointer">
                <input
                  type="checkbox"
                  required
                  checked={ackChecked}
                  onChange={(e) => setAckChecked(e.target.checked)}
                />
                <span>I confirm this is a dedicated development/test environment and real data is preserved.</span>
              </label>

              <button
                type="submit"
                disabled={executing || phrase.trim() !== preview.required_confirmation_phrase || !ackChecked}
                className="inline-flex items-center gap-2 rounded-xl bg-red-700 hover:bg-red-800 text-white px-5 py-2.5 text-sm font-semibold disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" />
                <span>{executing ? "Executing reset..." : "Execute Development Factory Reset"}</span>
              </button>
            </form>
          )}
        </HmsCard>
      )}

      {migAudit && (
        <HmsCard
          title={`SQL Migration History Audit (${migAudit.total_migrations} files)`}
          subtitle={`${migAudit.migrations_directory} • Obsolete files found: ${migAudit.obsolete_files_found}`}
        >
          <div className="divide-y divide-[#E3ECE9]">
            {migAudit.migrations.map((m) => (
              <div key={m.filename} className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-[#147D78]" />
                  <span className="font-mono font-semibold text-[#192F36]">{m.filename}</span>
                  <span className="text-[#718389]">({m.size_bytes} bytes)</span>
                </div>
                <span className="rounded-full bg-[#E7F4F0] text-[#105F5B] px-2.5 py-0.5 font-semibold">
                  RETAINED — {m.reason}
                </span>
              </div>
            ))}
          </div>
        </HmsCard>
      )}
    </div>
  );
}
