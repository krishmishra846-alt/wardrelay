"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, Copy, UserPlus } from "lucide-react";
import { ROLE_META, useRole } from "@/components/providers/role-provider";
import { apiFetch } from "@/lib/api/client";
import { GmailIntegrationPanel } from "@/components/invitations/gmail-integration-panel";
import { StaffDiagnosticsPanel } from "@/components/invitations/staff-diagnostics-panel";
import { ManualInvitationComposer } from "@/components/invitations/manual-invitation-composer";
import { SendDepartmentOrderCard } from "@/components/hms/department-orders-panel";
import { HmsBadge, HmsCard, HmsError, HmsPageHeader } from "@/components/hms/hms-ui";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type {
  ChecklistRule,
  DepartmentName,
  HospitalProfile,
  InvitationItem,
  Role,
  TeamMember,
} from "@/types/wardrelay";

type AdminSettingsTab = "orders" | "team" | "hospital" | "profile";

function AdminSettingsInner() {
  const searchParams = useSearchParams();
  const { user, signOut, toast } = useRole();

  const initialTabParam = searchParams.get("tab");
  const defaultTab: AdminSettingsTab =
    initialTabParam === "team" || initialTabParam === "hospital" || initialTabParam === "profile"
      ? initialTabParam
      : "orders";

  const [tab, setTab] = useState<AdminSettingsTab>(defaultTab);
  const [rules, setRules] = useState<ChecklistRule[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [invitations, setInvitations] = useState<InvitationItem[]>([]);
  const [hospital, setHospital] = useState<HospitalProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activityRefresh, setActivityRefresh] = useState(0);

  // Invitations form
  const [inviteFullName, setInviteFullName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Role>("nurse");
  const [inviteDept, setInviteDept] = useState<DepartmentName>("Nursing");
  const [inviteEmpCode, setInviteEmpCode] = useState("");
  const [inviteNotes, setInviteNotes] = useState("");
  const [inviteAutoSend, setInviteAutoSend] = useState(true);
  const [inviteSubmitting, setInviteSubmitting] = useState(false);
  const [inviteResult, setInviteResult] = useState<InvitationItem | null>(null);
  const [composerInvite, setComposerInvite] = useState<InvitationItem | null>(null);
  const [inviteTokens, setInviteTokens] = useState<Record<string, string>>({});

  // Password change
  const [newPassword, setNewPassword] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [r, m, h, invs] = await Promise.all([
        apiFetch<ChecklistRule[]>("/api/v1/settings/checklist-rules"),
        apiFetch<TeamMember[]>("/api/v1/settings/team"),
        apiFetch<HospitalProfile>("/api/v1/settings/hospital"),
        apiFetch<InvitationItem[]>("/api/v1/settings/invitations"),
      ]);
      setRules(r);
      setMembers(m);
      setHospital(h);
      setInvitations(invs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load settings.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const handleToggleRule = async (rule: ChecklistRule) => {
    try {
      await apiFetch("/api/v1/settings/checklist-rules", {
        method: "PATCH",
        body: JSON.stringify({ id: rule.id, active: !rule.active }),
      });
      toast(`Rule '${rule.title}' ${rule.active ? "deactivated" : "activated"}.`, "success");
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Permission denied", "error");
    }
  };

  const handleReorderRule = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= rules.length) return;
    const current = rules[index];
    const swapWith = rules[targetIdx];
    try {
      await Promise.all([
        apiFetch("/api/v1/settings/checklist-rules", {
          method: "PATCH",
          body: JSON.stringify({ id: current.id, sort_order: swapWith.sort_order }),
        }),
        apiFetch("/api/v1/settings/checklist-rules", {
          method: "PATCH",
          body: JSON.stringify({ id: swapWith.id, sort_order: current.sort_order }),
        }),
      ]);
      toast("Checklist rule order updated.", "success");
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Permission denied", "error");
    }
  };

  const handleInvite = async (e: React.FormEvent, shouldAutoSend = inviteAutoSend) => {
    e.preventDefault();
    if (!inviteFullName.trim() || !inviteEmail.includes("@")) {
      toast("Enter full name and valid work email.", "error");
      return;
    }
    setInviteSubmitting(true);
    try {
      const created = await apiFetch<InvitationItem>("/api/v1/invitations", {
        method: "POST",
        body: JSON.stringify({
          full_name: inviteFullName.trim(),
          email: inviteEmail.trim(),
          role: inviteRole,
          department: inviteDept,
          employee_code: inviteEmpCode.trim() || null,
          invitation_notes: inviteNotes.trim() || null,
          auto_send: shouldAutoSend,
        }),
      });
      if (created.token) setInviteTokens((p) => ({ ...p, [created.id]: created.token }));
      setInviteResult(created);
      setActivityRefresh((n) => n + 1);
      toast(
        created.last_send_status === "SENT"
          ? `Invitation sent via Gmail to ${created.email}.`
          : `Invitation created for ${created.email}.`,
        "success"
      );
      setInviteFullName("");
      setInviteEmail("");
      setInviteEmpCode("");
      setInviteNotes("");
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create invitation.", "error");
    } finally {
      setInviteSubmitting(false);
    }
  };

  const handleCopyLink = async (inv: InvitationItem) => {
    try {
      let tok = inviteTokens[inv.id] || inv.token;
      if (!tok) {
        const res = await apiFetch<InvitationItem>(`/api/v1/settings/invitations/${inv.id}/resend`, {
          method: "POST",
        });
        tok = res.token;
        if (tok) setInviteTokens((p) => ({ ...p, [inv.id]: tok }));
      }
      await navigator.clipboard.writeText(`${window.location.origin}/invite/accept?token=${encodeURIComponent(tok)}`);
      toast(`Activation link copied for ${inv.email}.`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not copy link.", "error");
    }
  };

  const handleToggleDelegate = async (m: TeamMember) => {
    try {
      await apiFetch(`/api/v1/settings/team/${m.id}`, {
        method: "PATCH",
        body: JSON.stringify({ can_invite_operational_staff: !m.can_invite_operational_staff }),
      });
      toast("Delegated invite permission updated.", "success");
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update permission.", "error");
    }
  };

  const handleRoleChange = async (memberId: string, nextRole: Role) => {
    try {
      await apiFetch(`/api/v1/settings/team/${memberId}`, {
        method: "PATCH",
        body: JSON.stringify({ role: nextRole }),
      });
      toast("Member role updated.", "success");
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update role.", "error");
    }
  };

  const handleToggleStatus = async (m: TeamMember) => {
    try {
      const next = m.status === "active" ? "disabled" : "active";
      await apiFetch(`/api/v1/settings/team/${m.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: next }),
      });
      toast(`${m.name} marked ${next}.`, "success");
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Action failed.", "error");
    }
  };

  const handleSaveHospital = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hospital) return;
    try {
      await apiFetch("/api/v1/settings/hospital", {
        method: "PATCH",
        body: JSON.stringify({
          name: hospital.name,
          organization_type: hospital.organization_type,
          location: hospital.location,
          contact_email: hospital.contact_email,
          timezone: hospital.timezone,
        }),
      });
      toast("Hospital profile saved.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save hospital profile.", "error");
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6) {
      toast("Password must be at least 6 characters.", "error");
      return;
    }
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    const { error: pwErr } = await supabase.auth.updateUser({ password: newPassword });
    if (pwErr) toast(pwErr.message, "error");
    else {
      toast("Password updated.", "success");
      setNewPassword("");
    }
  };

  return (
    <div className="space-y-6">
      <HmsPageHeader
        title="Hospital Settings"
        subtitle={`Unified administrator workspace for ${user?.hospital_name || "your hospital"} — orders, checklist template, team, Gmail integration, and profile.`}
        onRefresh={() => void load()}
        loading={loading}
      />
      <HmsError message={error} />

      <div className="flex flex-wrap gap-1 border-b border-[#E3ECE9]">
        {(
          [
            { id: "orders", label: "Orders & Checklist" },
            { id: "team", label: "Team & Invitations" },
            { id: "hospital", label: "Hospital Profile" },
            { id: "profile", label: "My Profile" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 ${
              tab === t.id
                ? "border-[#147D78] text-[#105F5B]"
                : "border-transparent text-[#718389] hover:text-[#192F36]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "orders" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <HmsCard
            className="lg:col-span-7"
            title="Hospital readiness template"
            subtitle="Deterministic rules evaluated for discharge packets. Human confirmation is always required."
          >
            <div className="divide-y divide-[#E3ECE9]">
              {rules.length === 0 ? (
                <div className="p-5 text-xs text-[#718389]">No checklist rules configured yet.</div>
              ) : (
                rules.map((r, idx) => (
                  <div key={r.id} className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-[#192F36]">{r.title}</div>
                      <div className="text-xs text-[#718389]">
                        {r.owner_department} • {r.required ? "Required" : "Optional"}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => void handleReorderRule(idx, -1)}
                        aria-label={`Move ${r.title} up`}
                        className="rounded-lg border border-[#E3ECE9] p-1.5 text-[#718389] hover:bg-[#F4F7F6] disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === rules.length - 1}
                        onClick={() => void handleReorderRule(idx, 1)}
                        aria-label={`Move ${r.title} down`}
                        className="rounded-lg border border-[#E3ECE9] p-1.5 text-[#718389] hover:bg-[#F4F7F6] disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <HmsBadge status={r.active ? "ACTIVE" : "PENDING"} />
                      <button
                        type="button"
                        onClick={() => void handleToggleRule(r)}
                        className="rounded-lg border border-[#E3ECE9] px-2.5 py-1 text-xs font-medium hover:bg-[#F4F7F6]"
                      >
                        {r.active ? "Deactivate" : "Activate"}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </HmsCard>

          <div className="lg:col-span-5">
            <SendDepartmentOrderCard />
          </div>
        </div>
      )}

      {tab === "team" &&
        (composerInvite ? (
          <ManualInvitationComposer
            invitation={composerInvite}
            onBack={() => {
              setComposerInvite(null);
              void load();
            }}
            onUpdated={(next) => setComposerInvite(next)}
          />
        ) : (
          <div className="space-y-5">
            <GmailIntegrationPanel returnTo="/admin/settings" refreshTrigger={activityRefresh} />
            <StaffDiagnosticsPanel refreshTrigger={activityRefresh} />

            <HmsCard
              className="p-5 space-y-4"
              title="Create Staff Invitation"
              subtitle="Provisions a Supabase Auth account and sends a single-use activation link via Gmail API."
            >
              {inviteResult && (
                <div className="rounded-xl border border-[#CFE5DF] bg-[#F0F8F5] px-4 py-3 text-xs text-[#105F5B]">
                  Invitation prepared for <strong>{inviteResult.email}</strong> (status:{" "}
                  <strong>{inviteResult.last_send_status || inviteResult.delivery_status || "prepared"}</strong>).
                </div>
              )}
              <form onSubmit={(e) => void handleInvite(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">Full name</label>
                  <input required value={inviteFullName} onChange={(e) => setInviteFullName(e.target.value)} placeholder="Riya Sharma" className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">Work email</label>
                  <input required type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="staff@hospital.org" className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">Role</label>
                  <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as Role)} className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm">
                    <option value="ward_coordinator">Ward Coordinator</option>
                    <option value="nurse">Nurse</option>
                    <option value="clinician">Clinician</option>
                    <option value="pharmacy">Pharmacy</option>
                    <option value="billing">Billing</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">Department</label>
                  <select value={inviteDept} onChange={(e) => setInviteDept(e.target.value as DepartmentName)} className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm">
                    <option value="Coordination">Coordination</option>
                    <option value="Nursing">Nursing</option>
                    <option value="Clinician">Clinician</option>
                    <option value="Pharmacy">Pharmacy</option>
                    <option value="Billing">Billing</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">Employee code (optional)</label>
                  <input value={inviteEmpCode} onChange={(e) => setInviteEmpCode(e.target.value)} placeholder="EMP-102" className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">Notes (optional)</label>
                  <input value={inviteNotes} onChange={(e) => setInviteNotes(e.target.value)} placeholder="Optional welcome context" className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
                </div>
                <label className="sm:col-span-3 inline-flex items-center gap-2 text-xs font-medium text-[#192F36]">
                  <input type="checkbox" checked={inviteAutoSend} onChange={(e) => setInviteAutoSend(e.target.checked)} className="rounded border-[#E3ECE9]" />
                  <span>Automatically send activation email via Gmail API</span>
                </label>
                <div className="sm:col-span-3 flex flex-wrap gap-2">
                  <button type="submit" disabled={inviteSubmitting} className="inline-flex items-center gap-1.5 rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60">
                    <UserPlus className="h-4 w-4" />
                    <span>{inviteSubmitting ? "Creating..." : "Create Account & Send Invitation"}</span>
                  </button>
                </div>
              </form>
            </HmsCard>

            <HmsCard title={`Invitations (${invitations.length})`}>
              <div className="divide-y divide-[#E3ECE9]">
                {invitations.length === 0 ? (
                  <div className="p-5 text-xs text-[#718389]">No staff invitations created yet.</div>
                ) : (
                  invitations.map((inv) => (
                    <div key={inv.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <strong className="text-[#192F36]">{inv.full_name || inv.email}</strong> ({inv.email}) •{" "}
                        {ROLE_META[inv.role]?.label} ({inv.department})
                      </div>
                      <div className="flex items-center gap-2">
                        <HmsBadge status={inv.delivery_status || inv.status} />
                        {inv.status === "pending" && (
                          <>
                            <button type="button" onClick={() => setComposerInvite(inv)} className="rounded-lg border border-[#E3ECE9] px-2.5 py-1 hover:bg-[#F0F8F5]">
                              Composer
                            </button>
                            <button type="button" onClick={() => void handleCopyLink(inv)} className="inline-flex items-center gap-1 rounded-lg border border-[#E3ECE9] px-2.5 py-1 hover:bg-[#F0F8F5]">
                              <Copy className="h-3 w-3" /> Copy Link
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </HmsCard>

            <HmsCard title={`Active & Former Staff (${members.length})`}>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#F4F7F6] border-b border-[#E3ECE9] text-[11px] uppercase text-[#718389]">
                    <tr>
                      <th className="py-3 px-4">Name</th>
                      <th className="py-3 px-4">Role</th>
                      <th className="py-3 px-4">Department</th>
                      <th className="py-3 px-4">Delegated Invites</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3ECE9]">
                    {members.map((m) => (
                      <tr key={m.id}>
                        <td className="py-3 px-4">
                          <div className="font-medium text-[#192F36]">{m.name}</div>
                          <div className="text-xs text-[#718389]">{m.email}</div>
                        </td>
                        <td className="py-3 px-4">
                          <select
                            value={m.role}
                            disabled={m.id === user?.user_id}
                            onChange={(e) => void handleRoleChange(m.id, e.target.value as Role)}
                            className="rounded-lg border border-[#E3ECE9] bg-white px-2 py-1 text-xs disabled:opacity-50"
                          >
                            <option value="administrator">Administrator</option>
                            <option value="ward_coordinator">Ward Coordinator</option>
                            <option value="nurse">Nurse</option>
                            <option value="clinician">Clinician</option>
                            <option value="pharmacy">Pharmacy</option>
                            <option value="billing">Billing</option>
                          </select>
                        </td>
                        <td className="py-3 px-4 text-xs">{m.department}</td>
                        <td className="py-3 px-4">
                          {m.role === "ward_coordinator" ? (
                            <button
                              type="button"
                              onClick={() => void handleToggleDelegate(m)}
                              className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                                m.can_invite_operational_staff
                                  ? "bg-[#E7F4F0] border-[#147D78] text-[#105F5B]"
                                  : "border-[#E3ECE9] text-[#718389]"
                              }`}
                            >
                              {m.can_invite_operational_staff ? "Enabled" : "Disabled"}
                            </button>
                          ) : (
                            <span className="text-xs text-[#718389]">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4"><HmsBadge status={m.status} /></td>
                        <td className="py-3 px-4 text-right">
                          {m.id !== user?.user_id && (
                            <button
                              type="button"
                              onClick={() => void handleToggleStatus(m)}
                              className="rounded-lg border border-[#E3ECE9] px-2.5 py-1 text-xs font-medium hover:bg-[#F4F7F6]"
                            >
                              {m.status === "active" ? "Disable" : "Activate"}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </HmsCard>
          </div>
        ))}

      {tab === "hospital" && hospital && (
        <HmsCard className="p-6 max-w-2xl" title="Hospital Profile">
          <form onSubmit={handleSaveHospital} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-[#192F36] mb-1">Hospital name</label>
                <input value={hospital.name} onChange={(e) => setHospital({ ...hospital, name: e.target.value })} className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#192F36] mb-1">Organization type</label>
                <input value={hospital.organization_type} onChange={(e) => setHospital({ ...hospital, organization_type: e.target.value })} className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#192F36] mb-1">Location</label>
                <input value={hospital.location} onChange={(e) => setHospital({ ...hospital, location: e.target.value })} className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#192F36] mb-1">Contact email</label>
                <input type="email" value={hospital.contact_email} onChange={(e) => setHospital({ ...hospital, contact_email: e.target.value })} className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#192F36] mb-1">Timezone</label>
                <input value={hospital.timezone} onChange={(e) => setHospital({ ...hospital, timezone: e.target.value })} className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
              </div>
            </div>
            <button type="submit" className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-5 py-2.5 text-sm font-semibold text-white">
              Save Hospital Profile
            </button>
          </form>
        </HmsCard>
      )}

      {tab === "profile" && (
        <HmsCard className="p-6 max-w-xl space-y-5" title="Administrator Profile">
          <div>
            <div className="text-xs text-[#718389]">Signed in as</div>
            <div className="text-lg font-semibold text-[#192F36] mt-0.5">{user?.name}</div>
            <div className="text-xs text-[#718389]">
              {user?.email} • Administrator • {user?.hospital_name}
            </div>
          </div>

          <form onSubmit={handleChangePassword} className="space-y-3 pt-4 border-t border-[#E3ECE9]">
            <label className="block text-xs font-semibold text-[#192F36]">Change password</label>
            <div className="flex gap-2">
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (min 6 chars)"
                className="flex-1 rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm"
              />
              <button type="submit" className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2 text-xs font-semibold text-white">
                Update
              </button>
            </div>
          </form>

          <div className="pt-2">
            <button type="button" onClick={() => void signOut()} className="rounded-xl bg-red-600 hover:bg-red-700 px-4 py-2.5 text-sm font-semibold text-white">
              Sign out
            </button>
          </div>
        </HmsCard>
      )}
    </div>
  );
}

export function AdminSettingsView() {
  return (
    <Suspense fallback={<div className="py-12 text-center text-sm text-[#718389]">Loading settings...</div>}>
      <AdminSettingsInner />
    </Suspense>
  );
}
