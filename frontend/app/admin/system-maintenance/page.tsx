"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Database, ShieldAlert, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { useRole } from "@/components/providers/role-provider";
import { HmsCard, HmsError, HmsPageHeader } from "@/components/hms/hms-ui";

type ResetMode = "clear_demo_seed" | "full_dev_workspace_reset";

interface ResetPreview {
  mode: ResetMode;
  environment: string;
  supabase_project_ref: string;
  allowed_for_reset: boolean;
  refusal_reason: string | null;
  required_confirmation_phrase: string;
  preview_hash: string;
  preview_expires_at: string;
  counts: Record<string, number>;
  records_to_delete: Record<string, number>;
  records_to_preserve: Record<string, string | number>;
  warnings: string[];
  bootstrap_admin?: { id: string; email: string } | null;
  test_auth_user_emails: string[];
  preserved_guarantee: string;
}

interface ResetResult {
  status: string;
  operation_id: string;
  backup_file: string;
  removed: Record<string, number>;
  auth_users_handled?: { deleted: number; skipped_protected: number; failed: number };
  storage_objects_removed?: number;
  failed_operations?: { step: string; error: string }[];
  started_at?: string;
  finished_at?: string;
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
  const [mode, setMode] = useState<ResetMode>("clear_demo_seed");
  const [preview, setPreview] = useState<ResetPreview | null>(null);
  const [migAudit, setMigAudit] = useState<MigrationAudit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [executing, setExecuting] = useState(false);

  const [phrase, setPhrase] = useState("");
  const [confirmDevProject, setConfirmDevProject] = useState(false);
  const [confirmRecordsDeletion, setConfirmRecordsDeletion] = useState(false);
  const [includeTestUsers, setIncludeTestUsers] = useState(false);
  const [resetResult, setResetResult] = useState<ResetResult | null>(null);

  const loadAll = useCallback(async (targetMode: ResetMode) => {
    setLoading(true);
    setError(null);
    try {
      const [p, m] = await Promise.all([
        apiFetch<ResetPreview>("/api/v1/admin/maintenance/factory-reset/preview", {
          method: "POST",
          body: JSON.stringify({ mode: targetMode }),
        }),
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
    const t = setTimeout(() => void loadAll(mode), 0);
    return () => clearTimeout(t);
  }, [loadAll, mode]);

  const handleExecuteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview?.allowed_for_reset) return;
    setExecuting(true);
    setError(null);
    try {
      const res = await apiFetch<ResetResult>(
        "/api/v1/admin/maintenance/factory-reset/execute",
        {
          method: "POST",
          body: JSON.stringify({
            mode,
            confirmation_phrase: phrase,
            confirm_dev_project: confirmDevProject,
            confirm_records_deletion: confirmRecordsDeletion,
            confirm_acknowledged: confirmDevProject && confirmRecordsDeletion,
            preview_hash: preview.preview_hash,
            preview_expires_at: preview.preview_expires_at,
            include_test_auth_users: includeTestUsers || mode === "full_dev_workspace_reset",
          }),
        }
      );
      setResetResult(res);
      setPhrase("");
      setConfirmDevProject(false);
      setConfirmRecordsDeletion(false);
      toast(
        res.status === "completed"
          ? `Factory reset ${res.operation_id} completed with backup recorded.`
          : `Factory reset ${res.operation_id} finished with partial failures.`,
        res.status === "completed" ? "success" : "info"
      );
      void loadAll(mode);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Factory reset failed.");
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="space-y-6">
      <HmsPageHeader
        title="System Maintenance — Danger Zone"
        subtitle="Two-mode development/test data factory reset and SQL migration history audit."
        onRefresh={() => void loadAll(mode)}
        loading={loading}
      />
      <HmsError message={error} />

      <HmsCard
        title="Select Reset Mode"
        subtitle="Production environments are strictly blocked (fail-closed) regardless of selected mode."
        className="p-5"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setMode("clear_demo_seed")}
            className={`text-left rounded-xl border p-4 transition-colors ${
              mode === "clear_demo_seed"
                ? "border-[#147D78] bg-[#E7F4F0]/60"
                : "border-[#E3ECE9] bg-white hover:bg-[#F4F7F6]"
            }`}
          >
            <div className="text-xs font-bold text-[#105F5B] uppercase tracking-wide">Mode A</div>
            <div className="text-sm font-semibold text-[#192F36] mt-0.5">Clear Demo / Seed Data</div>
            <p className="text-xs text-[#718389] mt-1">
              Removes only identifiable synthetic/demo workspaces, sessions, expired/revoked invitations, and tagged test users. Preserves real records.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setMode("full_dev_workspace_reset")}
            className={`text-left rounded-xl border p-4 transition-colors ${
              mode === "full_dev_workspace_reset"
                ? "border-red-400 bg-red-50/60"
                : "border-[#E3ECE9] bg-white hover:bg-[#F4F7F6]"
            }`}
          >
            <div className="text-xs font-bold text-red-700 uppercase tracking-wide">Mode B</div>
            <div className="text-sm font-semibold text-[#192F36] mt-0.5">Full Development Workspace Reset</div>
            <p className="text-xs text-[#718389] mt-1">
              Clears operational & synthetic records for a fresh start in a dedicated dev/test project. Requires a verified bootstrap administrator.
            </p>
          </button>
        </div>
      </HmsCard>

      {preview && (
        <HmsCard
          title="WardRelay Factory Reset — Dry-Run Preview"
          subtitle={`Preview Hash: ${preview.preview_hash} • Expires: ${new Date(preview.preview_expires_at).toLocaleString()}`}
          className="p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] p-4 text-xs">
            <div>
              Environment: <strong className="text-[#192F36]">{preview.environment}</strong> • Project Ref:{" "}
              <strong className="font-mono text-[#192F36]">{preview.supabase_project_ref}</strong> • Mode:{" "}
              <strong className="text-[#192F36]">{preview.mode}</strong>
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

          {preview.warnings.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4" /> Preview Warnings
              </div>
              {preview.warnings.map((w, i) => (
                <p key={i}>• {w}</p>
              ))}
            </div>
          )}

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-red-700 mb-2.5">
              Records Selected for Deletion (Live Counts)
            </h3>
            <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-4">
              {Object.entries(preview.records_to_delete).map(([k, v]) => (
                <div key={k} className="rounded-xl border border-[#E3ECE9] p-3">
                  <div className="text-[11px] text-[#718389] capitalize">{k.replace(/_/g, " ")}</div>
                  <div className="text-lg font-semibold text-[#192F36] mt-0.5">{v}</div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#105F5B] mb-2.5">
              Protected & Preserved Entities
            </h3>
            <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-4">
              {Object.entries(preview.records_to_preserve).map(([k, v]) => (
                <div key={k} className="rounded-xl border border-[#CBE4DC] bg-[#E7F4F0]/50 p-3">
                  <div className="text-[11px] text-[#718389] capitalize">{k.replace(/_/g, " ")}</div>
                  <div className="text-sm font-semibold text-[#105F5B] mt-0.5">{String(v)}</div>
                </div>
              ))}
            </div>
            <p className="mt-2.5 text-xs text-[#718389]">{preview.preserved_guarantee}</p>
          </div>

          {preview.test_auth_user_emails.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs">
              <strong>Explicitly tagged test Auth accounts:</strong> {preview.test_auth_user_emails.join(", ")}
            </div>
          )}

          {resetResult && (
            <div className={`rounded-xl border p-4 text-xs space-y-1.5 ${
              resetResult.status === "completed"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-amber-200 bg-amber-50 text-amber-900"
            }`}>
              <div className="font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4" /> Operation {resetResult.operation_id} — {resetResult.status.toUpperCase()}
              </div>
              <p>Backup Manifest: <span className="font-mono">{resetResult.backup_file}</span></p>
              <p>Storage Objects Removed: {resetResult.storage_objects_removed ?? 0}</p>
              <p>Auth Users Handled: {JSON.stringify(resetResult.auth_users_handled || {})}</p>
              {resetResult.failed_operations && resetResult.failed_operations.length > 0 && (
                <p className="text-red-700 font-medium">
                  Partial Failures: {JSON.stringify(resetResult.failed_operations)}
                </p>
              )}
            </div>
          )}

          {preview.allowed_for_reset && (
            <form onSubmit={handleExecuteReset} className="space-y-4 pt-3 border-t border-[#E3ECE9]">
              <div className="rounded-xl border border-red-200 bg-red-50/60 p-3 text-xs text-red-800 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  A verified non-secret JSON backup manifest is written before any deletion runs. If the data changes before submission, the backend rejects the stale preview.
                </span>
              </div>

              {mode === "clear_demo_seed" && (
                <label className="flex items-center gap-2 text-xs text-[#192F36] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeTestUsers}
                    onChange={(e) => setIncludeTestUsers(e.target.checked)}
                  />
                  <span>Also remove explicitly tagged test/demo Auth users ({preview.counts.test_auth_users ?? 0})</span>
                </label>
              )}

              <label className="flex items-center gap-2 text-xs text-[#192F36] cursor-pointer">
                <input
                  type="checkbox"
                  required
                  checked={confirmDevProject}
                  onChange={(e) => setConfirmDevProject(e.target.checked)}
                />
                <span>I confirm this is a dedicated development/test Supabase project (not production).</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-[#192F36] cursor-pointer">
                <input
                  type="checkbox"
                  required
                  checked={confirmRecordsDeletion}
                  onChange={(e) => setConfirmRecordsDeletion(e.target.checked)}
                />
                <span>I confirm all listed records in this dry-run preview are intended for deletion.</span>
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

              <button
                type="submit"
                disabled={
                  executing ||
                  phrase.trim() !== preview.required_confirmation_phrase ||
                  !confirmDevProject ||
                  !confirmRecordsDeletion
                }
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
