"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Database, ShieldAlert, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { useRole } from "@/components/providers/role-provider";
import { HmsCard, HmsError, HmsPageHeader } from "@/components/hms/hms-ui";

type ResetMode = "clear_demo_seed" | "full_dev_workspace_reset" | "complete_database_wipe";

interface TableInventoryRow {
  table: string;
  rows: number;
  classification: string;
  action: string;
}

interface ResetPreview {
  mode: ResetMode;
  environment: string;
  supabase_project_ref: string;
  supabase_host?: string;
  current_migration_version?: string;
  application_tables_count?: number;
  unclassified_tables?: string[];
  allowed_for_reset: boolean;
  refusal_reason: string | null;
  required_confirmation_phrase: string;
  preview_hash: string;
  preview_expires_at: string;
  counts: Record<string, number>;
  records_to_delete: Record<string, number>;
  records_to_preserve: Record<string, string | number>;
  table_inventory?: TableInventoryRow[];
  category_breakdown?: Record<string, number>;
  warnings: string[];
  bootstrap_admin?: { id: string; email: string } | null;
  test_auth_user_emails: string[];
  preserved_guarantee: string;
}

interface ResetResult {
  status: string;
  operation_id: string;
  mode?: string;
  backup_file: string;
  backup_sha256?: string;
  removed: Record<string, number>;
  remaining_rows?: Record<string, number>;
  auth_users_handled?: { deleted: number; skipped_protected: number; failed: number };
  storage_objects_removed?: number;
  failed_operations?: { step: string; error: string }[];
  phases?: { state: string; at: string; sha256?: string }[];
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
  const [confirmBackupVerified, setConfirmBackupVerified] = useState(false);
  const [confirmRemoveStaffAndConfig, setConfirmRemoveStaffAndConfig] = useState(false);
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

  const isCompleteWipe = mode === "complete_database_wipe";
  const allChecksValid = isCompleteWipe
    ? confirmDevProject && confirmRecordsDeletion && confirmBackupVerified && confirmRemoveStaffAndConfig
    : confirmDevProject && confirmRecordsDeletion;

  const handleExecuteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview?.allowed_for_reset || !allChecksValid) return;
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
            confirm_backup_verified: confirmBackupVerified,
            confirm_remove_staff_and_config: confirmRemoveStaffAndConfig,
            confirm_acknowledged: allChecksValid,
            preview_hash: preview.preview_hash,
            preview_expires_at: preview.preview_expires_at,
            include_test_auth_users: includeTestUsers || mode !== "clear_demo_seed",
          }),
        }
      );
      setResetResult(res);
      setPhrase("");
      setConfirmDevProject(false);
      setConfirmRecordsDeletion(false);
      setConfirmBackupVerified(false);
      setConfirmRemoveStaffAndConfig(false);
      toast(
        res.status === "completed"
          ? `Operation ${res.operation_id} completed with verified backup.`
          : `Operation ${res.operation_id} finished with partial failures.`,
        res.status === "completed" ? "success" : "info"
      );
      void loadAll(mode);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reset operation failed.");
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="space-y-6">
      <HmsPageHeader
        title="System Maintenance — Danger Zone"
        subtitle="Environment-guarded demo cleanup, workspace reset, complete database wipe, and migration history audit."
        onRefresh={() => void loadAll(mode)}
        loading={loading}
      />
      <HmsError message={error} />

      <HmsCard
        title="Select Reset Mode"
        subtitle="All destructive modes fail closed against production environments and require explicit server-side guards."
        className="p-5"
      >
        <div className="grid gap-3 md:grid-cols-3">
          <button
            type="button"
            onClick={() => setMode("clear_demo_seed")}
            className={`text-left rounded-xl border p-4 transition-colors ${
              mode === "clear_demo_seed"
                ? "border-[#147D78] bg-[#E7F4F0]/60"
                : "border-[#E3ECE9] bg-white hover:bg-[#F4F7F6]"
            }`}
          >
            <div className="text-[11px] font-bold text-[#105F5B] uppercase tracking-wide">Mode A</div>
            <div className="text-sm font-semibold text-[#192F36] mt-0.5">Clear Demo / Seed Data</div>
            <p className="text-xs text-[#718389] mt-1">
              Removes only demo workspaces, sessions, expired/revoked invites, and tagged test users.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setMode("full_dev_workspace_reset")}
            className={`text-left rounded-xl border p-4 transition-colors ${
              mode === "full_dev_workspace_reset"
                ? "border-amber-400 bg-amber-50/70"
                : "border-[#E3ECE9] bg-white hover:bg-[#F4F7F6]"
            }`}
          >
            <div className="text-[11px] font-bold text-amber-800 uppercase tracking-wide">Mode B</div>
            <div className="text-sm font-semibold text-[#192F36] mt-0.5">Full Dev Workspace Reset</div>
            <p className="text-xs text-[#718389] mt-1">
              Clears operational records while keeping hospital profile, departments, wards, and bed masters.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setMode("complete_database_wipe")}
            className={`text-left rounded-xl border p-4 transition-colors ${
              mode === "complete_database_wipe"
                ? "border-red-500 bg-red-50/80"
                : "border-[#E3ECE9] bg-white hover:bg-[#F4F7F6]"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-red-700 uppercase tracking-wide">Mode C</span>
              <span className="rounded-full bg-red-100 text-red-800 px-2 py-0.5 text-[9px] font-bold uppercase">
                Irreversible
              </span>
            </div>
            <div className="text-sm font-semibold text-[#192F36] mt-0.5">Complete Database Wipe</div>
            <p className="text-xs text-[#718389] mt-1">
              Wipes ALL application data, config, memberships, Auth users (except bootstrap Admin), integrations, and files.
            </p>
          </button>
        </div>
      </HmsCard>

      {preview && (
        <HmsCard
          title={
            isCompleteWipe
              ? "COMPLETE DATABASE WIPE — Dry-Run Preview"
              : "WardRelay Factory Reset — Dry-Run Preview"
          }
          subtitle={`Preview Hash: ${preview.preview_hash} • Expires: ${new Date(preview.preview_expires_at).toLocaleString()}`}
          className="p-6 space-y-5"
        >
          {isCompleteWipe && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
              <p className="max-w-3xl">
                This operation removes all application-managed hospital, staff, patient, clinical, financial, invitation, integration and uploaded-file data from the dedicated development environment. Database structure and the designated bootstrap Administrator are preserved.
              </p>
              <span className="rounded-full bg-red-700 text-white px-3 py-1 text-[10px] font-bold tracking-wider uppercase">
                Irreversible Data Deletion
              </span>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-4 rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] p-4 text-xs">
            <div>
              <div className="text-[#718389]">Environment</div>
              <div className="font-semibold text-[#192F36]">{preview.environment}</div>
            </div>
            <div>
              <div className="text-[#718389]">Project Ref / Host</div>
              <div className="font-mono font-semibold text-[#192F36] truncate">{preview.supabase_project_ref}</div>
              {preview.supabase_host && (
                <div className="text-[10px] text-[#718389] truncate">{preview.supabase_host}</div>
              )}
            </div>
            <div>
              <div className="text-[#718389]">Migration / Tables</div>
              <div className="font-semibold text-[#192F36] truncate">
                {preview.current_migration_version || "008"} ({preview.application_tables_count ?? 41} tables)
              </div>
            </div>
            <div>
              <div className="text-[#718389]">Guard Status</div>
              <span
                className={`inline-flex mt-0.5 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                  preview.allowed_for_reset ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"
                }`}
              >
                {preview.allowed_for_reset ? "DEV RESET ENABLED" : "PROTECTED (BLOCKED)"}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadAll(mode)}
              className="rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F4F7F6] px-4 py-2 text-xs font-semibold text-[#192F36]"
            >
              {isCompleteWipe ? "GENERATE COMPLETE WIPE PREVIEW" : "Refresh Dry-Run Preview"}
            </button>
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

          {isCompleteWipe && preview.category_breakdown && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-red-700 mb-2.5">
                Records to Delete by Category (Live Counts)
              </h3>
              <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-4">
                {Object.entries(preview.category_breakdown).map(([cat, cnt]) => (
                  <div key={cat} className="rounded-xl border border-[#E3ECE9] p-3">
                    <div className="text-[11px] text-[#718389]">{cat}</div>
                    <div className="text-lg font-semibold text-[#192F36] mt-0.5">{cnt}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!isCompleteWipe && (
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
          )}

          {isCompleteWipe && preview.table_inventory && preview.table_inventory.length > 0 && (
            <details className="rounded-xl border border-[#E3ECE9] overflow-hidden">
              <summary className="cursor-pointer bg-[#F4F7F6] px-4 py-2.5 text-xs font-semibold text-[#192F36]">
                Full Table-by-Table Inventory ({preview.table_inventory.length} tables)
              </summary>
              <div className="overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-white border-b border-[#E3ECE9] text-[10px] uppercase text-[#718389] sticky top-0">
                    <tr>
                      <th className="py-2 px-4">Object</th>
                      <th className="py-2 px-3 text-right">Rows</th>
                      <th className="py-2 px-3">Classification</th>
                      <th className="py-2 px-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3ECE9]">
                    {preview.table_inventory.map((row) => (
                      <tr key={row.table}>
                        <td className="py-1.5 px-4 font-mono text-[#192F36]">{row.table}</td>
                        <td className="py-1.5 px-3 text-right font-semibold">{row.rows}</td>
                        <td className="py-1.5 px-3">{row.classification}</td>
                        <td className={`py-1.5 px-3 font-semibold ${row.action === "Delete" ? "text-red-700" : row.action === "Preserve" ? "text-[#105F5B]" : "text-amber-700"}`}>
                          {row.action}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#105F5B] mb-2.5">
              Protected & Preserved Infrastructure
            </h3>
            <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-4">
              {Object.entries(preview.records_to_preserve).map(([k, v]) => (
                <div key={k} className="rounded-xl border border-[#CBE4DC] bg-[#E7F4F0]/50 p-3">
                  <div className="text-[11px] text-[#718389] capitalize">{k.replace(/_/g, " ")}</div>
                  <div className="text-xs font-semibold text-[#105F5B] mt-0.5 break-words">{String(v)}</div>
                </div>
              ))}
            </div>
            <p className="mt-2.5 text-xs text-[#718389]">{preview.preserved_guarantee}</p>
          </div>

          {resetResult && (
            <div className={`rounded-xl border p-4 text-xs space-y-1.5 ${
              resetResult.status === "completed"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-amber-200 bg-amber-50 text-amber-900"
            }`}>
              <div className="font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4" /> Operation {resetResult.operation_id} — {resetResult.status.toUpperCase()}
              </div>
              <p>Backup Manifest: <span className="font-mono">{resetResult.backup_file}</span> {resetResult.backup_sha256 ? `(sha256:${resetResult.backup_sha256}...)` : ""}</p>
              <p>Storage Objects Removed: {resetResult.storage_objects_removed ?? 0}</p>
              <p>Auth Users Handled: {JSON.stringify(resetResult.auth_users_handled || {})}</p>
              {resetResult.phases && (
                <p className="text-[11px]">Phases: {resetResult.phases.map((p) => p.state).join(" → ")}</p>
              )}
              {resetResult.failed_operations && resetResult.failed_operations.length > 0 && (
                <p className="text-red-700 font-medium">
                  Partial Failures: {JSON.stringify(resetResult.failed_operations)}
                </p>
              )}
            </div>
          )}

          {preview.allowed_for_reset && (
            <form onSubmit={handleExecuteReset} className="space-y-3.5 pt-3 border-t border-[#E3ECE9]">
              {mode === "clear_demo_seed" && (
                <label className="flex items-center gap-2 text-xs text-[#192F36] cursor-pointer">
                  <input type="checkbox" checked={includeTestUsers} onChange={(e) => setIncludeTestUsers(e.target.checked)} />
                  <span>Also remove explicitly tagged test/demo Auth users ({preview.counts.test_auth_users ?? 0})</span>
                </label>
              )}

              <label className="flex items-center gap-2 text-xs text-[#192F36] cursor-pointer">
                <input type="checkbox" required checked={confirmDevProject} onChange={(e) => setConfirmDevProject(e.target.checked)} />
                <span>I confirm this is a dedicated development/test Supabase project (not production).</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-[#192F36] cursor-pointer">
                <input type="checkbox" required checked={confirmRecordsDeletion} onChange={(e) => setConfirmRecordsDeletion(e.target.checked)} />
                <span>I confirm all listed records in this dry-run preview are intended for deletion.</span>
              </label>

              {isCompleteWipe && (
                <>
                  <label className="flex items-center gap-2 text-xs text-[#192F36] cursor-pointer">
                    <input type="checkbox" required checked={confirmBackupVerified} onChange={(e) => setConfirmBackupVerified(e.target.checked)} />
                    <span>I confirm an external backup will be verified before deletion begins.</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-[#192F36] cursor-pointer">
                    <input type="checkbox" required checked={confirmRemoveStaffAndConfig} onChange={(e) => setConfirmRemoveStaffAndConfig(e.target.checked)} />
                    <span>I understand all existing staff accounts (except bootstrap Admin) and hospital configuration will be removed.</span>
                  </label>
                </>
              )}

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
                  className="w-full max-w-lg rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm font-mono"
                />
              </div>

              <button
                type="submit"
                disabled={executing || phrase.trim() !== preview.required_confirmation_phrase || !allChecksValid}
                className="inline-flex items-center gap-2 rounded-xl bg-red-700 hover:bg-red-800 text-white px-5 py-2.5 text-sm font-semibold disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" />
                <span>
                  {executing
                    ? "Executing..."
                    : isCompleteWipe
                    ? "Execute Complete Database Wipe"
                    : "Execute Development Factory Reset"}
                </span>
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
