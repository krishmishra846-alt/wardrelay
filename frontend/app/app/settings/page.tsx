"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, RotateCcw } from "lucide-react";
import { ROLE_META, useRole } from "@/components/providers/role-provider";
import {
  Breadcrumbs,
  Card,
  ConfirmModal,
  PageHeader,
  SkeletonBlock,
  StatusChip,
} from "@/components/ui/primitives";
import { apiFetch, clearStoredDemoRole } from "@/lib/api/client";
import type { ChecklistRule, DepartmentName, Role, TeamMember } from "@/types/wardrelay";

export default function SettingsPage() {
  const router = useRouter();
  const { role, user, toast } = useRole();

  const [tab, setTab] = useState<"rules" | "team" | "departments" | "profile">("rules");
  const [rules, setRules] = useState<ChecklistRule[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);

  const [newTitle, setNewTitle] = useState("");
  const [newReqType, setNewReqType] = useState("document_present");
  const [newDept, setNewDept] = useState<DepartmentName>("Nursing");
  const [confirmDeactivate, setConfirmDeactivate] = useState<ChecklistRule | null>(null);

  const isAdmin = role === "administrator";

  const load = () => {
    Promise.all([
      apiFetch<ChecklistRule[]>("/api/v1/settings/checklist-rules", {}, role),
      apiFetch<TeamMember[]>("/api/v1/settings/team", {}, role),
    ])
      .then(([r, m]) => {
        setRules(r);
        setMembers(m);
      })
      .catch(() => {})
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
      await apiFetch(
        "/api/v1/settings/checklist-rules",
        {
          method: "PATCH",
          body: JSON.stringify({
            title: newTitle.trim(),
            requirement_type: newReqType,
            owner_department: newDept,
            required: true,
            human_confirmation_required: true,
            active: true,
          }),
        },
        role
      );
      toast("Checklist rule saved and audited.", "success");
      setNewTitle("");
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save rule", "error");
    }
  };

  const handleToggleRule = async (rule: ChecklistRule) => {
    try {
      await apiFetch(
        "/api/v1/settings/checklist-rules",
        {
          method: "PATCH",
          body: JSON.stringify({ id: rule.id, active: !rule.active }),
        },
        role
      );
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
        apiFetch(
          "/api/v1/settings/checklist-rules",
          { method: "PATCH", body: JSON.stringify({ id: current.id, sort_order: swapWith.sort_order }) },
          role
        ),
        apiFetch(
          "/api/v1/settings/checklist-rules",
          { method: "PATCH", body: JSON.stringify({ id: swapWith.id, sort_order: current.sort_order }) },
          role
        ),
      ]);
      toast("Checklist rule order updated.", "success");
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Permission denied", "error");
    }
  };

  const handleRoleChange = async (memberId: string, nextRole: Role) => {
    try {
      await apiFetch(
        `/api/v1/settings/team/${memberId}`,
        {
          method: "PATCH",
          body: JSON.stringify({ role: nextRole }),
        },
        role
      );
      toast("Team member role updated and audited.", "success");
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Permission denied", "error");
    }
  };

  const handleResetDemo = async () => {
    try {
      await apiFetch("/api/v1/demo/reset", { method: "POST" }, role);
      toast("Synthetic demo dataset reset to initial state.", "success");
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Reset failed", "error");
    }
  };

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[{ label: "Overview", href: "/app/dashboard" }, { label: "Settings" }]}
      />
      <PageHeader
        title="Workspace settings"
        subtitle="Configure checklist templates, departments and access for this demo hospital."
      />

      <div className="flex flex-wrap gap-1 border-b border-[#E3ECE9]">
        {(
          [
            { id: "rules", label: "Checklist rules" },
            { id: "team", label: "Team & roles" },
            { id: "departments", label: "Departments" },
            { id: "profile", label: "Profile" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 ${
              tab === t.id
                ? "border-[#147D78] text-[#0F625F]"
                : "border-transparent text-[#73858A] hover:text-[#192F36]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <SkeletonBlock className="h-64" />
      ) : tab === "rules" ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-7 p-5 space-y-3">
            <h2 className="text-base font-semibold text-[#192F36]">
              Standard inpatient readiness template
            </h2>
            <p className="text-xs text-[#73858A]">
              Each active rule is evaluated deterministically. Rule changes are admin-only and
              audited.
            </p>
            <div className="divide-y divide-[#E3ECE9]">
              {rules.map((r, idx) => (
                <div key={r.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-[#192F36]">{r.title}</div>
                    <div className="text-xs text-[#73858A]">
                      {r.owner_department} | {r.required ? "Required" : "Optional"}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleReorderRule(idx, -1)}
                      aria-label={`Move ${r.title} up`}
                      className="rounded-lg border border-[#E3ECE9] p-1.5 text-[#73858A] hover:bg-[#F4F7F6] disabled:opacity-30"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === rules.length - 1}
                      onClick={() => handleReorderRule(idx, 1)}
                      aria-label={`Move ${r.title} down`}
                      className="rounded-lg border border-[#E3ECE9] p-1.5 text-[#73858A] hover:bg-[#F4F7F6] disabled:opacity-30"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <StatusChip
                      status={r.active ? "active" : "pending"}
                      label={r.active ? "ACTIVE" : "INACTIVE"}
                    />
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
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card className="lg:col-span-5 p-5 bg-[#F0F8F5] border-[#CFE5DF]">
            <h2 className="text-base font-semibold text-[#192F36]">Rule configuration</h2>
            <p className="text-xs text-[#73858A] mt-1 mb-4">
              {isAdmin
                ? "Add a new hospital-configured administrative requirement."
                : "Read-only for non-administrator roles (enforced by API)."}
            </p>
            <form onSubmit={handleSaveRule} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#192F36] mb-1">Rule title</label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Ambulance transport desk sign-off"
                  className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#192F36] mb-1">
                  Requirement type
                </label>
                <select
                  value={newReqType}
                  onChange={(e) => setNewReqType(e.target.value)}
                  className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm"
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
                  value={newDept}
                  onChange={(e) => setNewDept(e.target.value as DepartmentName)}
                  className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3 py-2 text-sm"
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
                className="w-full min-h-[44px] rounded-xl bg-[#147D78] hover:bg-[#0F625F] text-sm font-semibold text-white"
              >
                Save rule
              </button>
            </form>
          </Card>
        </div>
      ) : tab === "team" ? (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#F4F7F6] border-b border-[#E3ECE9] text-[11px] font-semibold uppercase tracking-wider text-[#73858A]">
                <tr>
                  <th className="py-3 px-5">Staff Member</th>
                  <th className="py-3 px-4">Email</th>
                  <th className="py-3 px-4">Department</th>
                  <th className="py-3 px-4">Role (Admin-only edit)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3ECE9]">
                {members.map((m) => (
                  <tr key={m.id}>
                    <td className="py-3 px-5 font-medium text-[#192F36]">{m.name}</td>
                    <td className="py-3 px-4 text-[#73858A]">{m.email}</td>
                    <td className="py-3 px-4 text-[#73858A]">{m.department}</td>
                    <td className="py-3 px-4">
                      <select
                        value={m.role}
                        onChange={(e) => handleRoleChange(m.id, e.target.value as Role)}
                        className="rounded-lg border border-[#E3ECE9] bg-white px-2.5 py-1.5 text-xs font-medium"
                      >
                        {(Object.keys(ROLE_META) as Role[]).map((r) => (
                          <option key={r} value={r}>
                            {ROLE_META[r].label}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : tab === "departments" ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {["Nursing", "Pharmacy", "Billing", "Coordination", "Clinician"].map((dept) => (
            <Card key={dept} className="p-5">
              <div className="text-sm font-semibold text-[#192F36]">{dept}</div>
              <p className="text-xs text-[#73858A] mt-1">
                Active hospital coordination department in {user.hospital_name}.
              </p>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="p-6 max-w-xl space-y-4">
          <div>
            <div className="text-xs text-[#73858A]">Signed-in demo identity</div>
            <div className="text-lg font-semibold text-[#192F36] mt-0.5">{user.name}</div>
            <div className="text-xs text-[#73858A]">
              {ROLE_META[role]?.label} • {user.hospital_name}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={handleResetDemo}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-4 py-2.5 text-sm font-medium text-[#192F36]"
            >
              <RotateCcw className="h-4 w-4 text-[#147D78]" />
              <span>Reset demo data</span>
            </button>
            <button
              type="button"
              onClick={() => {
                clearStoredDemoRole();
                router.push("/login");
              }}
              className="rounded-xl bg-red-600 hover:bg-red-700 px-4 py-2.5 text-sm font-semibold text-white"
            >
              Sign out to role selector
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
