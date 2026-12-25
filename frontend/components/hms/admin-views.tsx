"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Copy } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { ROLE_META, useRole } from "@/components/providers/role-provider";
import { ManualInvitationComposer } from "@/components/invitations/manual-invitation-composer";
import { GmailIntegrationPanel } from "@/components/invitations/gmail-integration-panel";
import { StaffDiagnosticsPanel } from "@/components/invitations/staff-diagnostics-panel";
import { AdminSettingsView } from "@/components/hms/admin-settings-view";
import { DepartmentMessagesView } from "@/components/hms/department-orders-panel";
import { PatientRegistrationPanel } from "@/components/hms/patient-registration-panel";
import { HmsBadge, HmsCard, HmsError, HmsKpiGrid, HmsPageHeader, HmsProfileView } from "@/components/hms/hms-ui";
import type {
  HmsAdmission,
  HmsAlert,
  HmsAppointment,
  HmsBed,
  HmsDepartment,
  HmsInvoice,
  HmsMedicine,
  HmsPatient,
  HmsWard,
} from "@/types/hms";
import type { AuditEvent, DepartmentName, InvitationItem, Role, TeamMember } from "@/types/wardrelay";

interface AdminDash {
  kpis: {
    total_patients: number;
    todays_appointments: number;
    active_admissions: number;
    available_beds: number;
    occupied_beds: number;
    pending_cleaning_beds: number;
    pending_discharges: number;
    daily_revenue_inr: number;
    total_revenue_inr: number;
    pending_invoices: number;
    low_stock_count: number;
  };
  recent_alerts: HmsAlert[];
  low_stock_medicines: HmsMedicine[];
  recent_admissions: HmsAdmission[];
  recent_appointments: HmsAppointment[];
}

export function AdminView({ section }: { section: string }) {
  const { toast } = useRole();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [dash, setDash] = useState<AdminDash | null>(null);
  const [patients, setPatients] = useState<HmsPatient[]>([]);
  const [appointments, setAppointments] = useState<HmsAppointment[]>([]);
  const [admissions, setAdmissions] = useState<HmsAdmission[]>([]);
  const [wards, setWards] = useState<HmsWard[]>([]);
  const [beds, setBeds] = useState<HmsBed[]>([]);
  const [departments, setDepartments] = useState<HmsDepartment[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [invitations, setInvitations] = useState<InvitationItem[]>([]);
  const [invoices, setInvoices] = useState<HmsInvoice[]>([]);
  const [medicines, setMedicines] = useState<HmsMedicine[]>([]);
  const [alerts, setAlerts] = useState<HmsAlert[]>([]);
  const [audits, setAudits] = useState<AuditEvent[]>([]);

  // Forms
  const [invName, setInvName] = useState("");
  const [invEmail, setInvEmail] = useState("");
  const [invRole, setInvRole] = useState<Role>("ward_coordinator");
  const [invDept, setInvDept] = useState<DepartmentName>("Coordination");
  const [composerInv, setComposerInv] = useState<InvitationItem | null>(null);
  const [inviteTokens, setInviteTokens] = useState<Record<string, string>>({});
  const [wardName, setWardName] = useState("");
  const [wardCode, setWardCode] = useState("");
  const [wardRate, setWardRate] = useState("2500");
  const [bedWardId, setBedWardId] = useState("");
  const [bedNumber, setBedNumber] = useState("");
  const [bedError, setBedError] = useState<string | null>(null);
  const [editingBedId, setEditingBedId] = useState<string | null>(null);
  const [editingBedNumber, setEditingBedNumber] = useState("");
  const [editingBedError, setEditingBedError] = useState<string | null>(null);
  const [newDeptName, setNewDeptName] = useState("");
  const [deptError, setDeptError] = useState<string | null>(null);
  const [docName, setDocName] = useState("");
  const [docSpecialty, setDocSpecialty] = useState("General Medicine");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (section === "dashboard" || section === "analytics" || section === "finance" || section === "pharmacy-overview") {
        const d = await apiFetch<AdminDash>("/api/v1/hms/dashboard/admin");
        setDash(d);
      }
      if (section === "patients") setPatients(await apiFetch<HmsPatient[]>("/api/v1/hms/patients"));
      if (section === "appointments") setAppointments(await apiFetch<HmsAppointment[]>("/api/v1/hms/appointments"));
      if (section === "admissions") setAdmissions(await apiFetch<HmsAdmission[]>("/api/v1/hms/admissions"));
      if (section === "beds") {
        const [w, b] = await Promise.all([
          apiFetch<HmsWard[]>("/api/v1/hms/wards"),
          apiFetch<HmsBed[]>("/api/v1/hms/beds"),
        ]);
        setWards(w);
        setBeds(b);
      }
      if (section === "departments") {
        setDepartments(await apiFetch<HmsDepartment[]>("/api/v1/hms/departments"));
      }
      if (section === "staff") setMembers(await apiFetch<TeamMember[]>("/api/v1/settings/team"));
      if (section === "invitations") {
        setInvitations(await apiFetch<InvitationItem[]>("/api/v1/settings/invitations"));
      }
      if (section === "invoices" || section === "finance") {
        setInvoices(await apiFetch<HmsInvoice[]>("/api/v1/hms/invoices"));
      }
      if (section === "inventory" || section === "pharmacy-overview") {
        setMedicines(await apiFetch<HmsMedicine[]>("/api/v1/hms/medicines"));
      }
      if (section === "alerts") setAlerts(await apiFetch<HmsAlert[]>("/api/v1/hms/alerts"));
      if (section === "audit") setAudits(await apiFetch<AuditEvent[]>("/api/v1/audit-events"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load data.");
    } finally {
      setLoading(false);
    }
  }, [section]);

  useEffect(() => {
    let active = true;
    if (section === "profile" || section === "settings" || section === "messages") {
      return;
    }
    const timer = setTimeout(() => {
      if (active) void loadData();
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [section, loadData]);

  if (section === "profile") {
    return <HmsProfileView portalLabel="Administrator Portal" />;
  }

  if (section === "messages") {
    return <DepartmentMessagesView portalLabel="Administrator Portal" />;
  }

  if (section === "settings") {
    return <AdminSettingsView />;
  }

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const inv = await apiFetch<InvitationItem>("/api/v1/invitations", {
        method: "POST",
        body: JSON.stringify({ full_name: invName.trim() || invEmail.split("@")[0], email: invEmail, role: invRole, department: invDept }),
      });
      if (inv.token) {
        setInviteTokens((p) => ({ ...p, [inv.id]: inv.token }));
      }
      setComposerInv(inv);
      toast(`Invitation prepared for ${inv.email}. Copy and send manually.`, "success");
      setInvName("");
      setInvEmail("");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not prepare invitation.", "error");
    }
  };

  const handleCopyLink = async (inv: InvitationItem) => {
    try {
      let tok = inviteTokens[inv.id] || inv.token;
      if (!tok) {
        const res = await apiFetch<InvitationItem>(`/api/v1/settings/invitations/${inv.id}/resend`, { method: "POST" });
        tok = res.token;
        if (tok) setInviteTokens((p) => ({ ...p, [inv.id]: tok }));
      }
      await navigator.clipboard.writeText(`${window.location.origin}/invite/accept?token=${encodeURIComponent(tok)}`);
      toast("Invitation activation link copied.", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not copy link.", "error");
    }
  };

  const handleToggleDelegate = async (member: TeamMember) => {
    try {
      await apiFetch(`/api/v1/settings/team/${member.id}`, {
        method: "PATCH",
        body: JSON.stringify({ can_invite_operational_staff: !member.can_invite_operational_staff }),
      });
      toast("Coordinator invitation delegation updated.", "success");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update permission.", "error");
    }
  };

  const handleCreateWard = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/v1/hms/wards", {
        method: "POST",
        body: JSON.stringify({ name: wardName, code: wardCode, daily_rate_inr: Number(wardRate) || 2500 }),
      });
      toast("Ward created.", "success");
      setWardName("");
      setWardCode("");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create ward.", "error");
    }
  };

  const handleCreateBed = async (e: React.FormEvent) => {
    e.preventDefault();
    setBedError(null);
    try {
      await apiFetch("/api/v1/hms/beds", {
        method: "POST",
        body: JSON.stringify({ ward_id: bedWardId, bed_number: bedNumber }),
      });
      toast("Bed added.", "success");
      setBedNumber("");
      void loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not add bed.";
      setBedError(msg);
      toast(msg, "error");
    }
  };

  const handleUpdateBed = async (bedId: string) => {
    setEditingBedError(null);
    try {
      await apiFetch(`/api/v1/hms/beds/${bedId}`, {
        method: "PATCH",
        body: JSON.stringify({ bed_number: editingBedNumber }),
      });
      toast("Bed number updated.", "success");
      setEditingBedId(null);
      setEditingBedNumber("");
      void loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not update bed.";
      setEditingBedError(msg);
      toast(msg, "error");
    }
  };

  const handleCreateDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeptError(null);
    try {
      await apiFetch("/api/v1/hms/departments", {
        method: "POST",
        body: JSON.stringify({ name: newDeptName }),
      });
      toast("Department created.", "success");
      setNewDeptName("");
      void loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not create department.";
      setDeptError(msg);
      toast(msg, "error");
    }
  };

  const handleCreateDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/v1/hms/doctors", {
        method: "POST",
        body: JSON.stringify({ full_name: docName, specialty: docSpecialty, department: "Clinician" }),
      });
      toast("Doctor added to appointment directory.", "success");
      setDocName("");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not add doctor.", "error");
    }
  };

  if (section === "dashboard" || section === "analytics" || section === "finance" || section === "pharmacy-overview") {
    return (
      <div>
        <HmsPageHeader
          title={
            section === "finance"
              ? "Finance Overview"
              : section === "analytics"
              ? "Hospital Analytics"
              : section === "pharmacy-overview"
              ? "Pharmacy Overview"
              : "Administrator Dashboard"
          }
          subtitle="Live hospital-wide metrics calculated from persisted workspace records."
          onRefresh={() => void loadData()}
          loading={loading}
        />
        <HmsError message={error} />
        {dash && (
          <>
            <HmsKpiGrid
              items={[
                { label: "Total Patients", value: dash.kpis.total_patients },
                { label: "Today's Appointments", value: dash.kpis.todays_appointments, tone: "teal" },
                { label: "Active Admissions", value: dash.kpis.active_admissions },
                { label: "Available / Occupied Beds", value: `${dash.kpis.available_beds} / ${dash.kpis.occupied_beds}`, tone: "teal" },
                { label: "Pending Discharges", value: dash.kpis.pending_discharges, tone: "amber" },
                { label: "Daily Revenue (INR)", value: `₹${dash.kpis.daily_revenue_inr.toLocaleString()}`, tone: "teal" },
                { label: "Pending Invoices", value: dash.kpis.pending_invoices, tone: "amber" },
                { label: "Low-Stock Alerts", value: dash.kpis.low_stock_count, tone: dash.kpis.low_stock_count > 0 ? "red" : "default" },
              ]}
            />
            <div className="grid gap-6 lg:grid-cols-2">
              <HmsCard title="Recent Operational Alerts" subtitle="Cross-role events and threshold alerts">
                <div className="divide-y divide-[#E3ECE9]">
                  {dash.recent_alerts.length === 0 ? (
                    <div className="p-5 text-xs text-[#718389]">No operational alerts yet.</div>
                  ) : (
                    dash.recent_alerts.map((a) => (
                      <div key={a.id} className="p-4 flex items-start justify-between gap-3">
                        <div>
                          <div className="text-sm font-medium text-[#192F36]">{a.title}</div>
                          <div className="text-xs text-[#718389] mt-0.5">{a.message}</div>
                        </div>
                        <HmsBadge status={a.severity} />
                      </div>
                    ))
                  )}
                </div>
              </HmsCard>
              <HmsCard title="Low-Stock Medicines" subtitle="Items at or below reorder threshold">
                <div className="divide-y divide-[#E3ECE9]">
                  {dash.low_stock_medicines.length === 0 ? (
                    <div className="p-5 text-xs text-[#718389]">No low-stock medicines detected.</div>
                  ) : (
                    dash.low_stock_medicines.map((m) => (
                      <div key={m.id} className="p-4 flex items-center justify-between text-sm">
                        <span className="font-medium text-[#192F36]">{m.name}</span>
                        <span className="text-xs font-semibold text-red-700">
                          {m.total_stock ?? 0} {m.unit} (threshold {m.reorder_threshold})
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </HmsCard>
            </div>
          </>
        )}
      </div>
    );
  }

  if (section === "patients") {
    return (
      <div>
        <HmsPageHeader
          title="Hospital Patients"
          subtitle="Register patients with automatic UHID generation and secure Gmail activation codes."
          onRefresh={() => void loadData()}
          loading={loading}
        />
        <HmsError message={error} />
        <PatientRegistrationPanel patients={patients} onChanged={() => void loadData()} />
      </div>
    );
  }

  if (section === "invitations") {
    if (composerInv) {
      return (
        <ManualInvitationComposer
          invitation={composerInv}
          onBack={() => { setComposerInv(null); void loadData(); }}
          onUpdated={(next) => setComposerInv(next)}
        />
      );
    }
    return (
      <div className="space-y-5">
        <HmsPageHeader title="Staff Invitations" subtitle="Provision real Supabase Auth accounts and send secure activation-link emails automatically through Gmail API." onRefresh={() => void loadData()} loading={loading} />
        <HmsError message={error} />
        <GmailIntegrationPanel returnTo="/admin/invitations" />
        <StaffDiagnosticsPanel />
        <HmsCard title="Create Staff Invitation" className="mb-6 p-5">
          <form onSubmit={handleInvite} className="grid gap-3 sm:grid-cols-5">
            <input required value={invName} onChange={(e) => setInvName(e.target.value)} placeholder="Full name" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
            <input required type="email" value={invEmail} onChange={(e) => setInvEmail(e.target.value)} placeholder="staff@hospital.org" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
            <select value={invRole} onChange={(e) => setInvRole(e.target.value as Role)} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
              <option value="ward_coordinator">Ward Coordinator</option>
              <option value="nurse">Nurse</option>
              <option value="clinician">Clinician</option>
              <option value="pharmacy">Pharmacy</option>
              <option value="billing">Billing</option>
            </select>
            <select value={invDept} onChange={(e) => setInvDept(e.target.value as DepartmentName)} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
              <option value="Coordination">Coordination</option>
              <option value="Nursing">Nursing</option>
              <option value="Clinician">Clinician</option>
              <option value="Pharmacy">Pharmacy</option>
              <option value="Billing">Billing</option>
            </select>
            <button type="submit" className="rounded-xl bg-[#147D78] text-white px-4 py-2 text-sm font-semibold">Create & Send</button>
          </form>
        </HmsCard>
        <HmsCard title={`Invitations (${invitations.length})`}>
          <div className="divide-y divide-[#E3ECE9]">
            {invitations.map((inv) => (
              <div key={inv.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <strong className="text-[#192F36]">{inv.full_name || inv.email}</strong> ({inv.email}) • {ROLE_META[inv.role]?.label} ({inv.department})
                </div>
                <div className="flex items-center gap-2">
                  <HmsBadge status={inv.delivery_status || inv.status} />
                  {inv.status === "pending" && (
                    <>
                      <Link href={`/app/settings/invitations/compose/${inv.id}`} className="rounded-lg border border-[#E3ECE9] px-2.5 py-1 hover:bg-[#F0F8F5]">
                        Composer
                      </Link>
                      <button type="button" onClick={() => void handleCopyLink(inv)} className="inline-flex items-center gap-1 rounded-lg border border-[#E3ECE9] px-2.5 py-1 hover:bg-[#F0F8F5]">
                        <Copy className="h-3 w-3" /> Copy Link
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </HmsCard>
      </div>
    );
  }

  if (section === "staff") {
    return (
      <div>
        <HmsPageHeader title="Staff Directory" subtitle="Manage hospital memberships and Ward Coordinator invitation delegation." onRefresh={() => void loadData()} loading={loading} />
        <HmsError message={error} />
        <HmsCard title="Add Doctor to OPD Directory" className="mb-6 p-5">
          <form onSubmit={handleCreateDoctor} className="flex flex-wrap gap-3">
            <input required value={docName} onChange={(e) => setDocName(e.target.value)} placeholder="Dr. Full Name" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm flex-1 min-w-[200px]" />
            <input value={docSpecialty} onChange={(e) => setDocSpecialty(e.target.value)} placeholder="Specialty" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm w-52" />
            <button type="submit" className="rounded-xl bg-[#147D78] text-white px-4 py-2 text-sm font-semibold">Add Doctor</button>
          </form>
        </HmsCard>
        <HmsCard title={`Team Members (${members.length})`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#F4F7F6] border-b border-[#E3ECE9] text-[11px] uppercase text-[#718389]">
                <tr><th className="py-3 px-4">Name</th><th className="py-3 px-4">Role</th><th className="py-3 px-4">Department</th><th className="py-3 px-4">Delegated Invites</th><th className="py-3 px-4">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-[#E3ECE9]">
                {members.map((m) => (
                  <tr key={m.id}>
                    <td className="py-3 px-4"><div className="font-medium text-[#192F36]">{m.name}</div><div className="text-xs text-[#718389]">{m.email}</div></td>
                    <td className="py-3 px-4">{ROLE_META[m.role]?.label}</td>
                    <td className="py-3 px-4">{m.department}</td>
                    <td className="py-3 px-4">
                      {m.role === "ward_coordinator" ? (
                        <button type="button" onClick={() => void handleToggleDelegate(m)} className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${m.can_invite_operational_staff ? "bg-[#E7F4F0] border-[#147D78] text-[#105F5B]" : "border-[#E3ECE9] text-[#718389]"}`}>
                          {m.can_invite_operational_staff ? "Enabled (Ops roles)" : "Disabled"}
                        </button>
                      ) : "—"}
                    </td>
                    <td className="py-3 px-4"><HmsBadge status={m.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </HmsCard>
      </div>
    );
  }

  if (section === "departments") {
    return (
      <div>
        <HmsPageHeader
          title="Hospital Departments"
          subtitle="Manage real hospital departments, active assigned staff, and quick order routing."
          onRefresh={() => void loadData()}
          loading={loading}
          actions={
            <Link
              href="/admin/settings?tab=orders"
              className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white px-3.5 py-2 text-xs font-semibold"
            >
              Send Department Order
            </Link>
          }
        />
        <HmsError message={error} />
        <HmsCard title="Add Department" className="mb-6 p-5">
          <form onSubmit={handleCreateDepartment} className="flex flex-wrap items-start gap-3">
            <div className="flex-1 min-w-[240px]">
              <input
                required
                value={newDeptName}
                onChange={(e) => {
                  setNewDeptName(e.target.value);
                  if (deptError) setDeptError(null);
                }}
                placeholder="Department name (e.g. Radiology, Transport)"
                className={`w-full rounded-xl border px-3 py-2 text-sm ${deptError ? "border-red-400 bg-red-50/40" : "border-[#E3ECE9]"}`}
              />
              {deptError && (
                <p role="alert" className="mt-1 text-xs text-red-700 font-medium">
                  {deptError}
                </p>
              )}
            </div>
            <button type="submit" className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white px-4 py-2 text-sm font-semibold">
              Add Department
            </button>
          </form>
        </HmsCard>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {departments.length === 0 ? (
            <HmsCard className="p-6 text-xs text-[#718389] md:col-span-2 lg:col-span-3">
              No departments configured yet.
            </HmsCard>
          ) : (
            departments.map((d) => (
              <HmsCard
                key={d.id}
                title={d.name}
                subtitle={`${d.staff_count} active staff member${d.staff_count === 1 ? "" : "s"}`}
              >
                <div className="p-4 space-y-2">
                  {d.staff.length === 0 ? (
                    <p className="text-xs text-[#718389]">No active staff assigned yet.</p>
                  ) : (
                    d.staff.map((st) => (
                      <div key={st.user_id} className="rounded-lg border border-[#E3ECE9] bg-[#F4F7F6]/60 px-3 py-2 text-xs">
                        <div className="font-semibold text-[#192F36]">{st.display_name}</div>
                        <div className="text-[#718389]">{ROLE_META[st.role as Role]?.label || st.role} • {st.email}</div>
                      </div>
                    ))
                  )}
                </div>
              </HmsCard>
            ))
          )}
        </div>
      </div>
    );
  }

  if (section === "beds") {
    const wardMap = new Map(wards.map((w) => [w.id, w]));
    return (
      <div>
        <HmsPageHeader
          title="Wards & Beds"
          subtitle="Configure hospital wards, daily room rates, and hospital-wide unique bed numbers."
          onRefresh={() => void loadData()}
          loading={loading}
        />
        <HmsError message={error} />
        <div className="grid gap-6 md:grid-cols-2 mb-6">
          <HmsCard title="Create Ward" className="p-5">
            <form onSubmit={handleCreateWard} className="space-y-3">
              <input required value={wardName} onChange={(e) => setWardName(e.target.value)} placeholder="Ward name (e.g. General Ward A)" className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
              <div className="grid grid-cols-2 gap-3">
                <input required value={wardCode} onChange={(e) => setWardCode(e.target.value)} placeholder="Code (e.g. GWA)" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
                <input required type="number" value={wardRate} onChange={(e) => setWardRate(e.target.value)} placeholder="Daily Rate INR" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
              </div>
              <button type="submit" className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white px-4 py-2 text-sm font-semibold">Add Ward</button>
            </form>
          </HmsCard>
          <HmsCard title="Add Bed" subtitle="Bed numbers are enforced as unique across all wards in this hospital." className="p-5">
            <form onSubmit={handleCreateBed} className="space-y-3">
              <select required value={bedWardId} onChange={(e) => setBedWardId(e.target.value)} className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
                <option value="">Select ward...</option>
                {wards.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
              </select>
              <div>
                <input
                  required
                  value={bedNumber}
                  onChange={(e) => {
                    setBedNumber(e.target.value);
                    if (bedError) setBedError(null);
                  }}
                  placeholder="Bed number (e.g. A-101)"
                  className={`w-full rounded-xl border px-3 py-2 text-sm ${bedError ? "border-red-400 bg-red-50/40" : "border-[#E3ECE9]"}`}
                />
                {bedError && (
                  <p role="alert" className="mt-1.5 text-xs font-medium text-red-700">
                    {bedError}
                  </p>
                )}
              </div>
              <button type="submit" className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white px-4 py-2 text-sm font-semibold">Add Bed</button>
            </form>
          </HmsCard>
        </div>
        <HmsCard title={`Beds (${beds.length})`}>
          {editingBedError && (
            <div role="alert" className="mx-5 mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
              {editingBedError}
            </div>
          )}
          <div className="grid gap-3 p-5 sm:grid-cols-3 lg:grid-cols-5">
            {beds.map((b) => {
              const ward = wardMap.get(b.ward_id);
              const isEditing = editingBedId === b.id;
              return (
                <div key={b.id} className="rounded-xl border border-[#E3ECE9] p-3 text-center space-y-2">
                  {isEditing ? (
                    <div className="space-y-1.5">
                      <input
                        value={editingBedNumber}
                        onChange={(e) => setEditingBedNumber(e.target.value)}
                        className="w-full rounded-lg border border-[#147D78] px-2 py-1 text-xs text-center"
                      />
                      <div className="flex gap-1 justify-center">
                        <button
                          type="button"
                          onClick={() => void handleUpdateBed(b.id)}
                          className="rounded-md bg-[#147D78] text-white px-2 py-0.5 text-[10px] font-semibold"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => { setEditingBedId(null); setEditingBedError(null); }}
                          className="rounded-md border border-[#E3ECE9] px-2 py-0.5 text-[10px]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="font-semibold text-sm text-[#192F36]">{b.bed_number}</div>
                      {ward && <div className="text-[10px] text-[#718389]">{ward.code}</div>}
                      <HmsBadge status={b.status} />
                      <button
                        type="button"
                        onClick={() => { setEditingBedId(b.id); setEditingBedNumber(b.bed_number); setEditingBedError(null); }}
                        className="block w-full text-[10px] text-[#147D78] hover:underline pt-0.5"
                      >
                        Edit number
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </HmsCard>
      </div>
    );
  }

  return (
    <div>
      <HmsPageHeader title={section.charAt(0).toUpperCase() + section.slice(1)} onRefresh={() => void loadData()} loading={loading} />
      <HmsError message={error} />
      <HmsCard className="p-5">
        {section === "appointments" && <div className="divide-y divide-[#E3ECE9]">{appointments.length === 0 ? <p className="text-xs text-[#718389]">No appointments recorded.</p> : appointments.map((a) => <div key={a.id} className="py-3 flex justify-between text-sm"><span>{a.appointment_ref} • {a.department} • {a.scheduled_at}</span><HmsBadge status={a.status} /></div>)}</div>}
        {section === "admissions" && <div className="divide-y divide-[#E3ECE9]">{admissions.length === 0 ? <p className="text-xs text-[#718389]">No admissions recorded.</p> : admissions.map((a) => <div key={a.id} className="py-3 flex justify-between text-sm"><span>{a.admission_code}</span><HmsBadge status={a.status} /></div>)}</div>}
        {section === "invoices" && <div className="divide-y divide-[#E3ECE9]">{invoices.length === 0 ? <p className="text-xs text-[#718389]">No invoices recorded.</p> : invoices.map((i) => <div key={i.id} className="py-3 flex justify-between text-sm"><span>{i.invoice_number} — ₹{Number(i.total_inr).toLocaleString()}</span><HmsBadge status={i.status} /></div>)}</div>}
        {section === "inventory" && <div className="divide-y divide-[#E3ECE9]">{medicines.length === 0 ? <p className="text-xs text-[#718389]">No medicines configured.</p> : medicines.map((m) => <div key={m.id} className="py-3 flex justify-between text-sm"><span>{m.name} ({m.sku})</span><span>₹{m.unit_price_inr}</span></div>)}</div>}
        {section === "alerts" && <div className="divide-y divide-[#E3ECE9]">{alerts.length === 0 ? <p className="text-xs text-[#718389]">No alerts.</p> : alerts.map((a) => <div key={a.id} className="py-3 flex justify-between gap-2 text-sm"><div><strong>{a.title}</strong><p className="text-xs text-[#718389]">{a.message}</p></div><HmsBadge status={a.severity} /></div>)}</div>}
        {section === "audit" && <div className="divide-y divide-[#E3ECE9]">{audits.length === 0 ? <p className="text-xs text-[#718389]">No audit events.</p> : audits.slice(0, 40).map((ev) => <div key={ev.id} className="py-2.5 text-xs"><strong className="text-[#192F36]">{ev.summary}</strong> <span className="text-[#718389]">— {ev.actor_name} ({ev.actor_role})</span></div>)}</div>}
      </HmsCard>
    </div>
  );
}
