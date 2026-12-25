"use client";

import React, { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Copy, UserPlus } from "lucide-react";
import { ROLE_META, useRole } from "@/components/providers/role-provider";
import {
  Breadcrumbs,
  Card,
  ConfirmModal,
  PageHeader,
  SkeletonBlock,
  StatusChip,
} from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api/client";
import { GmailIntegrationPanel } from "@/components/invitations/gmail-integration-panel";
import { StaffDiagnosticsPanel } from "@/components/invitations/staff-diagnostics-panel";
import { ManualInvitationComposer } from "@/components/invitations/manual-invitation-composer";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type {
  ChecklistRule,
  DepartmentName,
  GmailStatus,
  HospitalProfile,
  InvitationItem,
  Role,
  TeamMember,
} from "@/types/wardrelay";

export default function SettingsPage() {
  const { role, user, isDemoSession, signOut, toast } = useRole();

  const [tab, setTab] = useState<"rules" | "team" | "hospital" | "profile">("rules");
  const [rules, setRules] = useState<ChecklistRule[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [invitations, setInvitations] = useState<InvitationItem[]>([]);
  const [hospital, setHospital] = useState<HospitalProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const [newTitle, setNewTitle] = useState("");
  const [newReqType, setNewReqType] = useState("document_present");
  const [newDept, setNewDept] = useState<DepartmentName>("Nursing");
  const [confirmDeactivate, setConfirmDeactivate] = useState<ChecklistRule | null>(null);

  // Invite form & Gmail integration
  const [inviteFullName, setInviteFullName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Role>("nurse");
  const [inviteDept, setInviteDept] = useState<DepartmentName>("Nursing");
  const [inviteEmpCode, setInviteEmpCode] = useState("");
  const [inviteNotes, setInviteNotes] = useState("");
  const [inviteAutoSend, setInviteAutoSend] = useState(true);
  const [inviteSubmitting, setInviteSubmitting] = useState(false);
  const [inviteResult, setInviteResult] = useState<InvitationItem | null>(null);
  const [gmailStatus, setGmailStatus] = useState<GmailStatus | null>(null);
  const [activityRefresh, setActivityRefresh] = useState(0);
  const [composerInvite, setComposerInvite] = useState<InvitationItem | null>(null);
  const [inviteTokens, setInviteTokens] = useState<Record<string, string>>({});
  const [selectedInvite, setSelectedInvite] = useState<InvitationItem | null>(null);

  // Password change
  const [newPassword, setNewPassword] = useState("");

  const isAdmin = role === "administrator";
  const canViewTeam = isAdmin || role === "ward_coordinator";
  const canManageTeam = isAdmin && !isDemoSession;
  const activeTab = !isAdmin ? "profile" : tab;

  const load = () => {
    Promise.all([
      isAdmin ? apiFetch<ChecklistRule[]>("/api/v1/settings/checklist-rules") : Promise.resolve([]),
      canViewTeam ? apiFetch<TeamMember[]>("/api/v1/settings/team") : Promise.resolve([]),
      isAdmin ? apiFetch<HospitalProfile>("/api/v1/settings/hospital") : Promise.resolve(null),
      canManageTeam ? apiFetch<InvitationItem[]>("/api/v1/settings/invitations") : Promise.resolve([]),
    ])
      .then(([r, m, h, invs]) => {
        setRules(r);
        setMembers(m);
        setHospital(h);
        setInvitations(invs);
      })
      .catch((err) => {
        toast(err instanceof Error ? err.message : "Failed to load workspace settings", "error");
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role]);

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      toast("Rule title is required.", "error");
      return;
    }
    try {
      await apiFetch("/api/v1/settings/checklist-rules", {
        method: "PATCH",
        body: JSON.stringify({
          title: newTitle.trim(),
          requirement_type: newReqType,
          owner_department: newDept,
          required: true,
          human_confirmation_required: true,
          active: true,
        }),
      });
      toast("Checklist rule saved and audited.", "success");
      setNewTitle("");
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save rule", "error");
    }
  };

  const handleToggleRule = async (rule: ChecklistRule) => {
    try {
      await apiFetch("/api/v1/settings/checklist-rules", {
        method: "PATCH",
        body: JSON.stringify({ id: rule.id, active: !rule.active }),
      });
      toast(`Rule '${rule.title}' ${rule.active ? "deactivated" : "activated"}.`, "success");
      setConfirmDeactivate(null);
      load();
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
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Permission denied", "error");
    }
  };

  const handleRoleChange = async (memberId: string, nextRole: Role) => {
    try {
      await apiFetch(`/api/v1/settings/team/${memberId}`, {
        method: "PATCH",
        body: JSON.stringify({ role: nextRole }),
      });
      toast("Team member role updated and audited.", "success");
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Permission denied", "error");
    }
  };

  const handleToggleMemberStatus = async (m: TeamMember) => {
    try {
      const nextStatus = m.status === "active" ? "disabled" : "active";
      await apiFetch(`/api/v1/settings/team/${m.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      toast(`${m.name} marked ${nextStatus}.`, "success");
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Action failed", "error");
    }
  };

  const submitInvitation = async (shouldAutoSend: boolean) => {
    if (!inviteFullName.trim() || !inviteEmail.includes("@")) {
      toast("Enter the staff member's full name and a valid work email address.", "error");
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
      if (created.token) {
        setInviteTokens((prev) => ({ ...prev, [created.id]: created.token }));
      }
      setInviteResult(created);
      setActivityRefresh((n) => n + 1);
      if (created.last_send_status === "SENT") {
        toast(`Invitation created and accepted by Gmail for ${created.email}.`, "success");
      } else if (shouldAutoSend) {
        toast(created.last_send_error || "Invitation created — email was not sent.", "info");
      } else {
        toast(`Invitation created for ${created.email} without sending email.`, "success");
      }
      setInviteFullName("");
      setInviteEmail("");
      setInviteEmpCode("");
      setInviteNotes("");
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create invitation", "error");
    } finally {
      setInviteSubmitting(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitInvitation(inviteAutoSend);
  };

  const handleRetrySend = async (inv: InvitationItem) => {
    setInviteSubmitting(true);
    try {
      const res = await apiFetch<{
        status: InvitationItem["last_send_status"];
        sender_email?: string | null;
        gmail_message_id?: string | null;
        error_message?: string | null;
        sent_at?: string | null;
      }>(`/api/v1/invitations/${inv.id}/send-email`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      const updated: InvitationItem = {
        ...inv,
        last_send_status: res.status,
        sender_email: res.sender_email ?? inv.sender_email,
        last_gmail_message_id: res.gmail_message_id ?? inv.last_gmail_message_id,
        last_send_error: res.status === "SENT" ? null : res.error_message,
        sent_at: res.sent_at ?? inv.sent_at,
        delivery_status: res.status === "SENT" ? "sent_via_gmail" : "send_failed",
      };
      setInviteResult(updated);
      setActivityRefresh((n) => n + 1);
      toast(
        res.status === "SENT"
          ? `Invitation email accepted by Gmail (ID: ${res.gmail_message_id}).`
          : res.error_message || `Send status: ${res.status}`,
        res.status === "SENT" ? "success" : "error"
      );
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Retry failed.", "error");
    } finally {
      setInviteSubmitting(false);
    }
  };

  const handleCopyInviteLink = async (inv: InvitationItem) => {
    try {
      let rawToken = inviteTokens[inv.id] || inv.token;
      if (!rawToken) {
        const refreshed = await apiFetch<InvitationItem>(
          `/api/v1/settings/invitations/${inv.id}/resend`,
          { method: "POST" }
        );
        rawToken = refreshed.token;
        if (rawToken) {
          setInviteTokens((prev) => ({ ...prev, [inv.id]: rawToken }));
        }
        load();
      }
      const inviteUrl = `${window.location.origin}/invite/accept?token=${encodeURIComponent(rawToken)}`;
      if (!navigator.clipboard) {
        toast("Clipboard access is unavailable in this browser.", "error");
        return;
      }
      await navigator.clipboard.writeText(inviteUrl);
      toast(`Invitation link copied for ${inv.email}.`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not copy invitation link.", "error");
    }
  };

  const handleResendInvite = async (inv: InvitationItem) => {
    try {
      const refreshed = await apiFetch<InvitationItem>(
        `/api/v1/settings/invitations/${inv.id}/resend`,
        { method: "POST" }
      );
      if (refreshed.token) {
        setInviteTokens((prev) => ({ ...prev, [inv.id]: refreshed.token }));
      }
      toast(`Invitation refreshed for ${inv.email} (72h expiry).`, "success");
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not resend invitation.", "error");
    }
  };

  const handleRevokeInvite = async (inv: InvitationItem) => {
    try {
      await apiFetch(`/api/v1/settings/invitations/${inv.id}/revoke`, { method: "POST" });
      toast(`Invitation revoked for ${inv.email}.`, "info");
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not revoke invitation.", "error");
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
      toast("Hospital profile updated.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update hospital", "error");
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6) {
      toast("New password must be at least 6 characters.", "error");
      return;
    }
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      toast(error.message, "error");
    } else {
      toast("Password changed successfully.", "success");
      setNewPassword("");
    }
  };

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[{ label: "Overview", href: "/app/dashboard" }, { label: "Settings" }]}
      />
      <PageHeader
        title="Workspace settings"
        subtitle={`Configure checklist templates, team memberships, and profile for ${user?.hospital_name || "your hospital"}.`}
      />

      <div className="flex flex-wrap gap-1 border-b border-[#E3ECE9]">
        {(
          isAdmin
            ? ([
                { id: "rules", label: "Checklist rules" },
                { id: "team", label: "Team & Invitations" },
                { id: "hospital", label: "Hospital profile" },
                { id: "profile", label: "My profile" },
              ] as const)
            : ([{ id: "profile", label: "My profile" }] as const)
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 ${
              activeTab === t.id
                ? "border-[#147D78] text-[#105F5B]"
                : "border-transparent text-[#718389] hover:text-[#192F36]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <SkeletonBlock className="h-64" />
      ) : activeTab === "rules" ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-7 p-5 space-y-3">
            <h2 className="text-base font-semibold text-[#192F36]">
              Hospital readiness template
            </h2>
            <p className="text-xs text-[#718389]">
              Each active rule is evaluated deterministically. Rule changes are admin-only and
              audited.
            </p>
            {rules.length === 0 ? (
              <p className="text-xs text-[#718389] py-4">No checklist rules configured yet.</p>
            ) : (
              <div className="divide-y divide-[#E3ECE9]">
                {rules.map((r, idx) => (
                  <div key={r.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-[#192F36]">{r.title}</div>
                      <div className="text-xs text-[#718389]">
                        {r.owner_department} | {r.required ? "Required" : "Optional"}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={idx === 0 || !isAdmin}
                        onClick={() => handleReorderRule(idx, -1)}
                        aria-label={`Move ${r.title} up`}
                        className="rounded-lg border border-[#E3ECE9] p-1.5 text-[#718389] hover:bg-[#F4F7F6] disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === rules.length - 1 || !isAdmin}
                        onClick={() => handleReorderRule(idx, 1)}
                        aria-label={`Move ${r.title} down`}
                        className="rounded-lg border border-[#E3ECE9] p-1.5 text-[#718389] hover:bg-[#F4F7F6] disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <StatusChip
                        status={r.active ? "active" : "pending"}
                        label={r.active ? "ACTIVE" : "INACTIVE"}
                      />
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() =>
                            r.active && r.required
                              ? setConfirmDeactivate(r)
                              : handleToggleRule(r)
                          }
                          className="rounded-lg border border-[#E3ECE9] px-2.5 py-1 text-xs font-medium hover:bg-[#F4F7F6]"
                        >
                          {r.active ? "Deactivate" : "Activate"}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="lg:col-span-5 p-5 bg-[#F0F8F5] border-[#CFE5DF]">
            <h2 className="text-base font-semibold text-[#192F36]">Add checklist rule</h2>
            <p className="text-xs text-[#718389] mt-1 mb-4">
              {isAdmin
                ? "Add a hospital-configured administrative requirement."
                : "Read-only for non-administrator roles."}
            </p>
            <form onSubmit={handleSaveRule} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#192F36] mb-1">Rule title</label>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Transport desk sign-off"
                  className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#192F36] mb-1">
                  Requirement type
                </label>
                <select
                  disabled={!isAdmin}
                  value={newReqType}
                  onChange={(e) => setNewReqType(e.target.value)}
                  className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm disabled:opacity-50"
                >
                  <option value="document_present">Document present</option>
                  <option value="attestation">Department attestation</option>
                  <option value="billing_settlement">Billing settlement</option>
                  <option value="packet_check">Packet check</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#192F36] mb-1">
                  Owner department
                </label>
                <select
                  disabled={!isAdmin}
                  value={newDept}
                  onChange={(e) => setNewDept(e.target.value as DepartmentName)}
                  className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm disabled:opacity-50"
                >
                  <option value="Nursing">Nursing</option>
                  <option value="Pharmacy">Pharmacy</option>
                  <option value="Billing">Billing</option>
                  <option value="Coordination">Coordination</option>
                  <option value="Documents">Documents</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={!isAdmin}
                className="w-full min-h-[44px] rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-sm font-semibold text-white disabled:opacity-50"
              >
                Save rule
              </button>
            </form>
          </Card>
        </div>
      ) : activeTab === "team" ? (
        composerInvite ? (
          <ManualInvitationComposer
            invitation={composerInvite}
            onBack={() => {
              setComposerInvite(null);
              load();
            }}
            onUpdated={(next) => setComposerInvite(next)}
          />
        ) : (
        <div className="space-y-5">
          {isDemoSession && (
            <Card className="p-4 border-amber-200 bg-amber-50/70 text-xs text-amber-900">
              <strong>Synthetic Judge Demo Roster:</strong> Changes to real team memberships and email
              invitations are disabled inside isolated demo sessions. Use the top-right Demo Role menu
              to switch perspectives.
            </Card>
          )}
          {canManageTeam && (
            <GmailIntegrationPanel
              returnTo="/app/settings"
              onStatusChange={setGmailStatus}
              refreshTrigger={activityRefresh}
            />
          )}
          {canManageTeam && <StaffDiagnosticsPanel refreshTrigger={activityRefresh} />}
          {canManageTeam && (
            <Card className="p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-[#192F36] flex items-center gap-2">
                  <UserPlus className="h-4 w-4 text-[#147D78]" />
                  <span>Create Staff Invitation</span>
                </h2>
                <p className="text-xs text-[#718389] mt-0.5">
                  Provisions a real Supabase Auth identity and emails a single-use activation link so the staff member sets their own password. No passwords are emailed.
                </p>
              </div>
              <form onSubmit={handleInvite} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">Full name</label>
                  <input
                    required
                    type="text"
                    value={inviteFullName}
                    onChange={(e) => setInviteFullName(e.target.value)}
                    placeholder="Riya Sharma"
                    className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">Work email</label>
                  <input
                    required
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="colleague@hospital.org"
                    className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">Staff role</label>
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as Role)}
                    className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm"
                  >
                    <option value="ward_coordinator">Ward Coordinator</option>
                    <option value="nurse">Nurse</option>
                    <option value="clinician">Clinician</option>
                    <option value="pharmacy">Pharmacy</option>
                    <option value="billing">Billing</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">Department</label>
                  <select
                    value={inviteDept}
                    onChange={(e) => setInviteDept(e.target.value as DepartmentName)}
                    className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm"
                  >
                    <option value="Coordination">Coordination</option>
                    <option value="Nursing">Nursing</option>
                    <option value="Pharmacy">Pharmacy</option>
                    <option value="Billing">Billing</option>
                    <option value="Clinician">Clinician</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">Employee code (optional)</label>
                  <input
                    type="text"
                    value={inviteEmpCode}
                    onChange={(e) => setInviteEmpCode(e.target.value)}
                    placeholder="EMP-102"
                    className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">Invitation notes (optional)</label>
                  <input
                    type="text"
                    value={inviteNotes}
                    onChange={(e) => setInviteNotes(e.target.value)}
                    placeholder="Welcome context for the email"
                    className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm"
                  />
                </div>
                <label className="sm:col-span-3 inline-flex items-center gap-2 text-xs font-medium text-[#192F36] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={inviteAutoSend}
                    onChange={(e) => setInviteAutoSend(e.target.checked)}
                    className="rounded border-[#E3ECE9] text-[#147D78]"
                  />
                  <span>Automatically send invitation email after account creation</span>
                </label>
                <div className="sm:col-span-3 flex flex-wrap gap-2.5">
                  <button
                    type="submit"
                    disabled={inviteSubmitting}
                    className="min-h-[42px] rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-5 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {inviteSubmitting
                      ? "Creating & Sending..."
                      : "Create Account & Send Invitation"}
                  </button>
                  <button
                    type="button"
                    disabled={inviteSubmitting}
                    onClick={() => void submitInvitation(false)}
                    className="min-h-[42px] rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-4 text-xs font-semibold text-[#192F36] disabled:opacity-60"
                  >
                    Create Without Sending
                  </button>
                </div>
              </form>

              {inviteResult && (
                <div
                  className={`rounded-xl border p-4 text-xs space-y-2 ${
                    inviteResult.last_send_status === "SENT"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                      : "border-amber-200 bg-amber-50 text-amber-900"
                  }`}
                >
                  <div className="font-semibold">
                    {inviteResult.last_send_status === "SENT"
                      ? "Invitation Created — Email Sent via Gmail"
                      : "Invitation Created — Email Not Sent"}
                  </div>
                  <div className="grid gap-1 sm:grid-cols-2 text-[11px]">
                    <span>Recipient: <strong>{inviteResult.email}</strong></span>
                    {inviteResult.sender_email && (
                      <span>Sending Account: <strong className="font-mono">{inviteResult.sender_email}</strong></span>
                    )}
                    {inviteResult.sent_at && (
                      <span>Sent At: <strong>{new Date(inviteResult.sent_at).toLocaleString()}</strong></span>
                    )}
                    {inviteResult.last_gmail_message_id && (
                      <span>Gmail Message ID: <strong className="font-mono">{inviteResult.last_gmail_message_id}</strong></span>
                    )}
                  </div>
                  {inviteResult.last_send_error && (
                    <p className="text-[11px]">Reason: {inviteResult.last_send_error}</p>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {inviteResult.last_send_status !== "SENT" && (
                      <button
                        type="button"
                        disabled={inviteSubmitting || !gmailStatus?.connected}
                        onClick={() => void handleRetrySend(inviteResult)}
                        className="rounded-lg bg-[#147D78] text-white px-3 py-1.5 text-[11px] font-semibold disabled:opacity-50"
                      >
                        Retry Sending
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setComposerInvite(inviteResult)}
                      className="rounded-lg border border-[#E3ECE9] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#192F36]"
                    >
                      Open Manual Email Composer (Fallback)
                    </button>
                  </div>
                </div>
              )}
            </Card>
          )}

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#F4F7F6] border-b border-[#E3ECE9] text-[11px] font-semibold uppercase tracking-wider text-[#718389]">
                  <tr>
                    <th className="py-3 px-5">Staff Member</th>
                    <th className="py-3 px-4">Email</th>
                    <th className="py-3 px-4">Department</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Joined</th>
                    <th className="py-3 px-4 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E3ECE9]">
                  {members.map((m) => (
                    <tr key={m.id}>
                      <td className="py-3 px-5 font-medium text-[#192F36]">{m.name}</td>
                      <td className="py-3 px-4 text-[#718389]">{m.email}</td>
                      <td className="py-3 px-4 text-[#718389]">{m.department}</td>
                      <td className="py-3 px-4">
                        <select
                          disabled={!canManageTeam}
                          value={m.role}
                          onChange={(e) => handleRoleChange(m.id, e.target.value as Role)}
                          className="rounded-lg border border-[#E3ECE9] bg-white px-2.5 py-1.5 text-xs font-medium disabled:opacity-60"
                        >
                          {(Object.keys(ROLE_META) as Role[]).map((r) => (
                            <option key={r} value={r}>
                              {ROLE_META[r].label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#718389]">
                        {m.created_at ? new Date(m.created_at).toLocaleDateString() : "—"}
                      </td>
                      <td className="py-3 px-4 text-right space-x-2">
                        <StatusChip status={m.status === "active" ? "active" : "blocked"} label={m.status} />
                        {canManageTeam && m.user_id !== user?.user_id && (
                          <button
                            type="button"
                            onClick={() => handleToggleMemberStatus(m)}
                            className="rounded-lg border border-[#E3ECE9] px-2.5 py-1 text-xs hover:bg-[#F4F7F6]"
                          >
                            {m.status === "active" ? "Disable" : "Enable"}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {canManageTeam && invitations.length > 0 && (
            <Card className="p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[#192F36]">Invitations</h3>
              {invitations.map((inv) => (
                <div
                  key={inv.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E3ECE9] p-3.5 text-xs"
                >
                  <div className="space-y-0.5">
                    <div>
                      <strong>{inv.email}</strong> • {ROLE_META[inv.role]?.label} ({inv.department})
                    </div>
                    <div className="text-[11px] text-[#718389]">
                      Invited by {inv.invited_by_name} • Created{" "}
                      {new Date(inv.created_at).toLocaleDateString()}
                      {inv.expires_at
                        ? ` • Expires ${new Date(inv.expires_at).toLocaleDateString()}`
                        : ""}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusChip
                      status={
                        inv.status === "accepted"
                          ? "confirmed"
                          : inv.status === "revoked" || inv.status === "expired"
                          ? "blocked"
                          : "pending"
                      }
                      label={inv.status}
                    />
                    {inv.status === "pending" && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleCopyInviteLink(inv)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-2.5 py-1 font-medium text-[#192F36]"
                        >
                          <Copy className="h-3 w-3" />
                          <span>Copy link</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleResendInvite(inv)}
                          className="rounded-lg border border-[#E3ECE9] bg-white hover:bg-[#F4F7F6] px-2.5 py-1 font-medium text-[#192F36]"
                        >
                          Resend
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRevokeInvite(inv)}
                          className="rounded-lg border border-red-200 bg-white hover:bg-red-50 px-2.5 py-1 font-medium text-red-700"
                        >
                          Revoke
                        </button>
                      </>
                    )}
                    {inv.status === "expired" && (
                      <button
                        type="button"
                        onClick={() => void handleResendInvite(inv)}
                        className="rounded-lg border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-2.5 py-1 font-medium text-[#147D78]"
                      >
                        Resend
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedInvite(selectedInvite?.id === inv.id ? null : inv)}
                      className="rounded-lg px-2 py-1 text-[#718389] hover:text-[#192F36]"
                    >
                      {selectedInvite?.id === inv.id ? "Hide details" : "Details"}
                    </button>
                  </div>
                  {selectedInvite?.id === inv.id && (
                    <div className="w-full mt-2 rounded-lg bg-[#F4F7F6] p-3 text-[11px] text-[#718389] flex flex-wrap gap-4">
                      <span>Status: <strong className="text-[#192F36]">{inv.status}</strong></span>
                      <span>Invited by: <strong className="text-[#192F36]">{inv.invited_by_name}</strong></span>
                      <span>Created: <strong className="text-[#192F36]">{new Date(inv.created_at).toLocaleString()}</strong></span>
                      {inv.expires_at && (
                        <span>Expires: <strong className="text-[#192F36]">{new Date(inv.expires_at).toLocaleString()}</strong></span>
                      )}
                      {inv.accepted_at && (
                        <span>Accepted: <strong className="text-[#192F36]">{new Date(inv.accepted_at).toLocaleString()}</strong></span>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </Card>
          )}
        </div>
        )
      ) : activeTab === "hospital" && hospital ? (
        <Card className="p-6 max-w-2xl">
          <form onSubmit={handleSaveHospital} className="space-y-4">
            <h2 className="text-base font-semibold text-[#192F36]">Hospital profile</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-[#192F36] mb-1">Hospital name</label>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={hospital.name}
                  onChange={(e) => setHospital({ ...hospital, name: e.target.value })}
                  className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#192F36] mb-1">Organization type</label>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={hospital.organization_type}
                  onChange={(e) => setHospital({ ...hospital, organization_type: e.target.value })}
                  className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#192F36] mb-1">Location</label>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={hospital.location}
                  onChange={(e) => setHospital({ ...hospital, location: e.target.value })}
                  className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#192F36] mb-1">Contact email</label>
                <input
                  type="email"
                  disabled={!isAdmin}
                  value={hospital.contact_email}
                  onChange={(e) => setHospital({ ...hospital, contact_email: e.target.value })}
                  className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm disabled:opacity-60"
                />
              </div>
            </div>
            {isAdmin && (
              <button
                type="submit"
                className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2.5 text-sm font-semibold text-white"
              >
                Save hospital profile
              </button>
            )}
          </form>
        </Card>
      ) : (
        <Card className="p-6 max-w-xl space-y-5">
          <div>
            <div className="text-xs text-[#718389]">Signed-in identity</div>
            <div className="text-lg font-semibold text-[#192F36] mt-0.5">{user?.name}</div>
            <div className="text-xs text-[#718389]">
              {user?.email} • {ROLE_META[role]?.label} • {user?.hospital_name}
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
              <button
                type="submit"
                className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-4 py-2 text-xs font-semibold text-white"
              >
                Update
              </button>
            </div>
          </form>

          <div className="pt-2">
            <button
              type="button"
              onClick={signOut}
              className="rounded-xl bg-red-600 hover:bg-red-700 px-4 py-2.5 text-sm font-semibold text-white"
            >
              Sign out
            </button>
          </div>
        </Card>
      )}

      <ConfirmModal
        open={confirmDeactivate !== null}
        title="Deactivate required checklist rule?"
        description={`Deactivating '${confirmDeactivate?.title}' will remove it from new case templates. Existing case snapshots remain audited.`}
        confirmLabel="Deactivate rule"
        destructive
        onCancel={() => setConfirmDeactivate(null)}
        onConfirm={() => confirmDeactivate && handleToggleRule(confirmDeactivate)}
      />
    </div>
  );
}
