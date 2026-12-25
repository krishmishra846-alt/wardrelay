"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api/client";
import { useRole } from "@/components/providers/role-provider";
import { HmsBadge, HmsCard, HmsError, HmsKpiGrid, HmsPageHeader, HmsProfileView } from "@/components/hms/hms-ui";
import { DepartmentMessagesView } from "@/components/hms/department-orders-panel";
import type { HmsAdmission, HmsAlert, HmsCarePlan, HmsMAR, HmsNursingNote, HmsPatient, HmsVital } from "@/types/hms";

interface NurseDash {
  kpis: {
    active_patients: number;
    pending_dispense_meds: number;
    ready_to_administer: number;
    threshold_alerts: number;
  };
  admissions: HmsAdmission[];
  ready_mar: HmsMAR[];
  recent_vitals: HmsVital[];
  alerts: HmsAlert[];
}

export function NurseView({ section, patientId }: { section: string; patientId?: string }) {
  const { toast } = useRole();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [dash, setDash] = useState<NurseDash | null>(null);
  const [patients, setPatients] = useState<HmsPatient[]>([]);
  const [vitals, setVitals] = useState<HmsVital[]>([]);
  const [mar, setMar] = useState<HmsMAR[]>([]);
  const [carePlans, setCarePlans] = useState<HmsCarePlan[]>([]);
  const [notes, setNotes] = useState<HmsNursingNote[]>([]);
  const [alerts, setAlerts] = useState<HmsAlert[]>([]);

  // Forms
  const [vPatientId, setVPatientId] = useState(patientId || "");
  const [vBpSys, setVBpSys] = useState("120");
  const [vBpDia, setVBpDia] = useState("80");
  const [vTemp, setVTemp] = useState("37.0");
  const [vSpo2, setVSpo2] = useState("98");
  const [vPulse, setVPulse] = useState("76");
  const [vResp] = useState("16");
  const [notePatientId, setNotePatientId] = useState(patientId || "");
  const [noteText, setNoteText] = useState("");
  const [noteShift, setNoteShift] = useState<"Day" | "Evening" | "Night">("Day");
  const [cpPatientId, setCpPatientId] = useState(patientId || "");
  const [cpTitle, setCpTitle] = useState("");
  const [cpGoals, setCpGoals] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [d, p, v, m, cp, n, al] = await Promise.all([
        apiFetch<NurseDash>("/api/v1/hms/dashboard/nurse"),
        apiFetch<HmsPatient[]>("/api/v1/hms/patients"),
        apiFetch<HmsVital[]>(patientId ? `/api/v1/hms/vitals?patient_id=${patientId}` : "/api/v1/hms/vitals"),
        apiFetch<HmsMAR[]>(patientId ? `/api/v1/hms/mar?patient_id=${patientId}` : "/api/v1/hms/mar"),
        apiFetch<HmsCarePlan[]>(patientId ? `/api/v1/hms/care-plans?patient_id=${patientId}` : "/api/v1/hms/care-plans"),
        apiFetch<HmsNursingNote[]>(patientId ? `/api/v1/hms/nursing-notes?patient_id=${patientId}` : "/api/v1/hms/nursing-notes"),
        apiFetch<HmsAlert[]>("/api/v1/hms/alerts"),
      ]);
      setDash(d);
      setPatients(p);
      setVitals(v);
      setMar(m);
      setCarePlans(cp);
      setNotes(n);
      setAlerts(al);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load nursing workspace.");
    } finally {
      setLoading(false);
    }
  }, [patientId]);

  useEffect(() => {
    if (section === "profile" || section === "messages") return;
    const t = setTimeout(() => void loadData(), 0);
    return () => clearTimeout(t);
  }, [section, loadData]);

  if (section === "profile") return <HmsProfileView portalLabel="Nurse Portal" />;
  if (section === "messages") return <DepartmentMessagesView portalLabel="Nurse Portal" />;

  const handleRecordVitals = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<HmsVital>("/api/v1/hms/vitals", {
        method: "POST",
        body: JSON.stringify({
          patient_id: vPatientId,
          bp_systolic: Number(vBpSys) || undefined,
          bp_diastolic: Number(vBpDia) || undefined,
          temperature_c: Number(vTemp) || undefined,
          spo2: Number(vSpo2) || undefined,
          pulse_bpm: Number(vPulse) || undefined,
          respiratory_rate: Number(vResp) || undefined,
        }),
      });
      toast(
        res.threshold_breached
          ? `Vitals saved — informational alert triggered: ${res.alert_summary}`
          : "Vitals recorded and synced to clinician chart & patient summary.",
        res.threshold_breached ? "info" : "success"
      );
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not record vitals.", "error");
    }
  };

  const handleUpdateMAR = async (marId: string, adminStatus: string) => {
    try {
      await apiFetch(`/api/v1/hms/mar/${marId}`, {
        method: "PATCH",
        body: JSON.stringify({ admin_status: adminStatus }),
      });
      toast(`MAR updated to ${adminStatus}.`, "success");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update MAR.", "error");
    }
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/v1/hms/nursing-notes", {
        method: "POST",
        body: JSON.stringify({ patient_id: notePatientId, note: noteText, shift: noteShift }),
      });
      toast("Nursing note saved.", "success");
      setNoteText("");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save note.", "error");
    }
  };

  const handleCreateCarePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/v1/hms/care-plans", {
        method: "POST",
        body: JSON.stringify({ patient_id: cpPatientId, title: cpTitle, goals: cpGoals }),
      });
      toast("Care plan created.", "success");
      setCpTitle("");
      setCpGoals("");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create care plan.", "error");
    }
  };

  return (
    <div>
      <HmsPageHeader
        title={`Nurse Workspace — ${section.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}`}
        subtitle="Record vitals, document nursing notes, manage care plans, and log MAR administration."
        onRefresh={() => void loadData()}
        loading={loading}
      />
      <HmsError message={error} />

      {dash && (
        <HmsKpiGrid
          items={[
            { label: "Active Patients", value: dash.kpis.active_patients },
            { label: "Pending Dispense Meds", value: dash.kpis.pending_dispense_meds, tone: "amber" },
            { label: "Ready to Administer", value: dash.kpis.ready_to_administer, tone: "teal" },
            { label: "Vital Threshold Alerts", value: dash.kpis.threshold_alerts, tone: dash.kpis.threshold_alerts > 0 ? "red" : "default" },
          ]}
        />
      )}

      {(section === "dashboard" || section === "vitals" || section === "patient") && (
        <HmsCard title="Record Patient Vitals" subtitle="Informational threshold alerts notify clinician automatically (non-diagnostic)." className="mb-6 p-5">
          <form onSubmit={handleRecordVitals} className="grid gap-3 sm:grid-cols-4 lg:grid-cols-8">
            <select required value={vPatientId} onChange={(e) => setVPatientId(e.target.value)} className="sm:col-span-2 rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
              <option value="">Select patient...</option>
              {patients.map((p) => <option key={p.id} value={p.id}>{p.synthetic_display_name}</option>)}
            </select>
            <input type="number" value={vBpSys} onChange={(e) => setVBpSys(e.target.value)} placeholder="Sys BP" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
            <input type="number" value={vBpDia} onChange={(e) => setVBpDia(e.target.value)} placeholder="Dia BP" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
            <input type="number" step="0.1" value={vTemp} onChange={(e) => setVTemp(e.target.value)} placeholder="Temp °C" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
            <input type="number" step="0.1" value={vSpo2} onChange={(e) => setVSpo2(e.target.value)} placeholder="SpO2 %" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
            <input type="number" value={vPulse} onChange={(e) => setVPulse(e.target.value)} placeholder="Pulse" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
            <button type="submit" className="rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2 text-sm font-semibold">
              Log Vitals
            </button>
          </form>
        </HmsCard>
      )}

      {(section === "dashboard" || section === "medication-administration" || section === "my-work" || section === "patient") && (
        <HmsCard title={`Medication Administration Record (${mar.length})`} subtitle="Dispensing and administration are separate audited steps." className="mb-6">
          <div className="divide-y divide-[#E3ECE9]">
            {mar.length === 0 ? (
              <div className="p-5 text-xs text-[#718389]">No prescribed medications scheduled yet.</div>
            ) : (
              mar.map((m) => (
                <div key={m.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
                  <div>
                    <div className="font-semibold text-[#192F36]">{m.medicine_name} — {m.dose} ({m.route})</div>
                    <div className="text-xs text-[#718389]">Scheduled {new Date(m.scheduled_at).toLocaleString()}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <HmsBadge status={m.pharmacy_status} />
                    <HmsBadge status={m.admin_status} />
                    {m.pharmacy_status === "READY_FOR_ADMINISTRATION" && m.admin_status === "SCHEDULED" && (
                      <>
                        <button type="button" onClick={() => void handleUpdateMAR(m.id, "ADMINISTERED")} className="rounded-lg bg-emerald-700 text-white px-2.5 py-1 text-xs font-semibold">
                          Administered
                        </button>
                        <button type="button" onClick={() => void handleUpdateMAR(m.id, "DELAYED")} className="rounded-lg border border-[#E3ECE9] px-2.5 py-1 text-xs">
                          Delayed
                        </button>
                        <button type="button" onClick={() => void handleUpdateMAR(m.id, "REFUSED")} className="rounded-lg border border-red-200 text-red-700 px-2.5 py-1 text-xs">
                          Refused
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </HmsCard>
      )}

      {(section === "nursing-notes" || section === "patient") && (
        <HmsCard title="Add Nursing Note" className="mb-6 p-5">
          <form onSubmit={handleSaveNote} className="space-y-3">
            <div className="flex flex-wrap gap-3">
              <select required value={notePatientId} onChange={(e) => setNotePatientId(e.target.value)} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
                <option value="">Select patient...</option>
                {patients.map((p) => <option key={p.id} value={p.id}>{p.synthetic_display_name}</option>)}
              </select>
              <select value={noteShift} onChange={(e) => setNoteShift(e.target.value as "Day" | "Evening" | "Night")} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
                <option value="Day">Day Shift</option><option value="Evening">Evening Shift</option><option value="Night">Night Shift</option>
              </select>
            </div>
            <textarea required value={noteText} onChange={(e) => setNoteText(e.target.value)} rows={3} placeholder="Nursing observation..." className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
            <button type="submit" className="rounded-xl bg-emerald-700 text-white px-4 py-2 text-sm font-semibold">Save Note</button>
          </form>
        </HmsCard>
      )}

      {(section === "care-plans" || section === "patient") && (
        <HmsCard title="Create Care Plan" className="mb-6 p-5">
          <form onSubmit={handleCreateCarePlan} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <select required value={cpPatientId} onChange={(e) => setCpPatientId(e.target.value)} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
                <option value="">Select patient...</option>
                {patients.map((p) => <option key={p.id} value={p.id}>{p.synthetic_display_name}</option>)}
              </select>
              <input required value={cpTitle} onChange={(e) => setCpTitle(e.target.value)} placeholder="Care plan title" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
            </div>
            <input value={cpGoals} onChange={(e) => setCpGoals(e.target.value)} placeholder="Care plan goals" className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
            <button type="submit" className="rounded-xl bg-emerald-700 text-white px-4 py-2 text-sm font-semibold">Create Care Plan</button>
          </form>
        </HmsCard>
      )}

      {(section === "patients" || section === "ward-board" || section === "dashboard") && (
        <HmsCard title={`Patients on Ward (${patients.length})`} className="mb-6">
          <div className="divide-y divide-[#E3ECE9]">
            {patients.map((p) => (
              <Link key={p.id} href={`/nurse/patient/${p.id}`} className="p-4 flex items-center justify-between hover:bg-[#F4F7F6] text-sm">
                <span className="font-medium text-[#192F36]">{p.synthetic_display_name}</span>
                <span className="text-xs font-mono text-[#718389]">{p.uhid || p.synthetic_patient_code} →</span>
              </Link>
            ))}
          </div>
        </HmsCard>
      )}

      {(section === "vitals" || section === "patient") && vitals.length > 0 && (
        <HmsCard title="Recent Vitals History" className="mb-6">
          <div className="divide-y divide-[#E3ECE9]">
            {vitals.map((v) => (
              <div key={v.id} className="p-4 flex flex-wrap justify-between gap-2 text-xs">
                <span>BP {v.bp_systolic}/{v.bp_diastolic} • Temp {v.temperature_c}°C • SpO2 {v.spo2}% • Pulse {v.pulse_bpm}</span>
                {v.threshold_breached ? <HmsBadge status="CRITICAL" /> : <HmsBadge status="ACTIVE" />}
              </div>
            ))}
          </div>
        </HmsCard>
      )}

      {(section === "alerts" || section === "notifications") && (
        <HmsCard title="Nursing Alerts">
          <div className="divide-y divide-[#E3ECE9]">
            {alerts.length === 0 ? <div className="p-5 text-xs text-[#718389]">No alerts.</div> : alerts.map((a) => (
              <div key={a.id} className="p-4 flex justify-between gap-2 text-sm"><div><strong>{a.title}</strong><p className="text-xs text-[#718389]">{a.message}</p></div><HmsBadge status={a.severity} /></div>
            ))}
          </div>
        </HmsCard>
      )}

      {carePlans.length > 0 && section === "care-plans" && (
        <HmsCard title={`Care Plans (${carePlans.length})`}>
          <div className="divide-y divide-[#E3ECE9]">{carePlans.map((c) => <div key={c.id} className="p-4 text-sm"><strong>{c.title}</strong><p className="text-xs text-[#718389]">{c.goals}</p></div>)}</div>
        </HmsCard>
      )}
      {notes.length > 0 && section === "nursing-notes" && (
        <HmsCard title={`Nursing Notes (${notes.length})`}>
          <div className="divide-y divide-[#E3ECE9]">{notes.map((n) => <div key={n.id} className="p-4 text-sm"><p>{n.note}</p><p className="text-xs text-[#718389] mt-1">{n.shift} shift • {n.created_by_name}</p></div>)}</div>
        </HmsCard>
      )}
    </div>
  );
}
