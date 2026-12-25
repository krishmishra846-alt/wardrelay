"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api/client";
import { useRole } from "@/components/providers/role-provider";
import { HmsBadge, HmsCard, HmsError, HmsKpiGrid, HmsPageHeader, HmsProfileView } from "@/components/hms/hms-ui";
import type { HmsAdmission, HmsAlert, HmsBed, HmsPatient, HmsWard } from "@/types/hms";

interface CoordDash {
  kpis: {
    active_admissions: number;
    available_beds: number;
    occupied_beds: number;
    pending_cleaning: number;
    pending_discharges: number;
    scheduled_appointments: number;
  };
  wards: HmsWard[];
  beds: HmsBed[];
  admissions: HmsAdmission[];
  alerts: HmsAlert[];
}

export function CoordinatorView({ section }: { section: string }) {
  const { toast } = useRole();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [dash, setDash] = useState<CoordDash | null>(null);
  const [patients, setPatients] = useState<HmsPatient[]>([]);
  const [wards, setWards] = useState<HmsWard[]>([]);
  const [beds, setBeds] = useState<HmsBed[]>([]);
  const [admissions, setAdmissions] = useState<HmsAdmission[]>([]);
  const [alerts, setAlerts] = useState<HmsAlert[]>([]);

  const [admPatientId, setAdmPatientId] = useState("");
  const [admWardId, setAdmWardId] = useState("");
  const [admBedId, setAdmBedId] = useState("");
  const [admNotes, setAdmNotes] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [d, p, w, b, a, al] = await Promise.all([
        apiFetch<CoordDash>("/api/v1/hms/dashboard/coordinator"),
        apiFetch<HmsPatient[]>("/api/v1/hms/patients"),
        apiFetch<HmsWard[]>("/api/v1/hms/wards"),
        apiFetch<HmsBed[]>("/api/v1/hms/beds"),
        apiFetch<HmsAdmission[]>("/api/v1/hms/admissions"),
        apiFetch<HmsAlert[]>("/api/v1/hms/alerts"),
      ]);
      setDash(d);
      setPatients(p);
      setWards(w);
      setBeds(b);
      setAdmissions(a);
      setAlerts(al);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load coordinator data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (section === "profile") return;
    const t = setTimeout(() => void loadData(), 0);
    return () => clearTimeout(t);
  }, [section, loadData]);

  if (section === "profile") {
    return <HmsProfileView portalLabel="Ward Coordinator Portal" />;
  }

  const handleAdmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/v1/hms/admissions", {
        method: "POST",
        body: JSON.stringify({
          patient_id: admPatientId,
          ward_id: admWardId,
          bed_id: admBedId,
          notes: admNotes,
        }),
      });
      toast("Patient admitted, bed occupied, and running billing invoice started.", "success");
      setAdmPatientId("");
      setAdmBedId("");
      setAdmNotes("");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not admit patient.", "error");
    }
  };

  const handleDeparture = async (id: string) => {
    try {
      await apiFetch(`/api/v1/hms/admissions/${id}/record-departure`, { method: "POST" });
      toast("Patient departure recorded; bed moved to PENDING_CLEANING.", "success");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not record departure.", "error");
    }
  };

  const handleReleasePass = async (id: string) => {
    try {
      await apiFetch(`/api/v1/hms/admissions/${id}/release-discharge-pass`, { method: "POST" });
      toast("Final discharge pass released to patient.", "success");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Cannot release pass yet.", "error");
    }
  };

  const handleMarkClean = async (bedId: string) => {
    try {
      await apiFetch(`/api/v1/hms/beds/${bedId}/mark-clean`, { method: "POST" });
      toast("Bed marked AVAILABLE.", "success");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not mark bed clean.", "error");
    }
  };

  const availableBedsForWard = beds.filter((b) => b.ward_id === admWardId && b.status === "AVAILABLE");

  return (
    <div>
      <HmsPageHeader
        title={`Ward Coordinator — ${section.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}`}
        subtitle="Manage admissions, atomic bed allocation, departures, cleaning, and discharge passes."
        onRefresh={() => void loadData()}
        loading={loading}
        actions={
          <Link href="/app/tasks" className="rounded-xl border border-[#E3ECE9] bg-white px-3.5 py-2 text-xs font-medium text-[#192F36] hover:bg-[#F0F8F5]">
            Discharge Tasks Board →
          </Link>
        }
      />
      <HmsError message={error} />

      {dash && (
        <HmsKpiGrid
          items={[
            { label: "Active Admissions", value: dash.kpis.active_admissions },
            { label: "Available Beds", value: dash.kpis.available_beds, tone: "teal" },
            { label: "Pending Cleaning", value: dash.kpis.pending_cleaning, tone: "amber" },
            { label: "Pending Discharges", value: dash.kpis.pending_discharges, tone: "amber" },
          ]}
        />
      )}

      {(section === "dashboard" || section === "admissions") && (
        <HmsCard title="Admit Patient & Allocate Bed" className="mb-6 p-5">
          <form onSubmit={handleAdmit} className="grid gap-3 md:grid-cols-5">
            <select required value={admPatientId} onChange={(e) => setAdmPatientId(e.target.value)} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
              <option value="">Select patient...</option>
              {patients.map((p) => <option key={p.id} value={p.id}>{p.synthetic_display_name} ({p.uhid || p.synthetic_patient_code})</option>)}
            </select>
            <select required value={admWardId} onChange={(e) => { setAdmWardId(e.target.value); setAdmBedId(""); }} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
              <option value="">Select ward...</option>
              {wards.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            <select required value={admBedId} onChange={(e) => setAdmBedId(e.target.value)} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
              <option value="">Available bed...</option>
              {availableBedsForWard.map((b) => <option key={b.id} value={b.id}>{b.bed_number}</option>)}
            </select>
            <input value={admNotes} onChange={(e) => setAdmNotes(e.target.value)} placeholder="Admission note" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
            <button type="submit" className="rounded-xl bg-[#0F6E7A] hover:bg-[#0B525B] text-white px-4 py-2 text-sm font-semibold">
              Admit &amp; Assign
            </button>
          </form>
        </HmsCard>
      )}

      {(section === "dashboard" || section === "admissions" || section === "discharges" || section === "assignments" || section === "staff-work" || section === "tasks") && (
        <HmsCard title={`Admissions & Discharge Coordination (${admissions.length})`} className="mb-6">
          <div className="divide-y divide-[#E3ECE9]">
            {admissions.length === 0 ? (
              <div className="p-5 text-xs text-[#718389]">No active admissions.</div>
            ) : (
              admissions.map((a) => (
                <div key={a.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
                  <div>
                    <div className="font-semibold text-[#192F36]">{a.admission_code}</div>
                    <div className="text-xs text-[#718389]">Admitted {new Date(a.admitted_at).toLocaleString()}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <HmsBadge status={a.status} />
                    {a.status === "DISCHARGE_INITIATED" && (
                      <>
                        <button type="button" onClick={() => void handleDeparture(a.id)} className="rounded-lg border border-[#E3ECE9] px-3 py-1 text-xs font-medium hover:bg-[#F4F7F6]">
                          Record Departure
                        </button>
                        <button type="button" onClick={() => void handleReleasePass(a.id)} className="rounded-lg bg-[#0F6E7A] text-white px-3 py-1 text-xs font-semibold">
                          Release Discharge Pass
                        </button>
                      </>
                    )}
                    {a.status === "DEPARTED" && (
                      <button type="button" onClick={() => void handleReleasePass(a.id)} className="rounded-lg bg-[#0F6E7A] text-white px-3 py-1 text-xs font-semibold">
                        Release Discharge Pass
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </HmsCard>
      )}

      {(section === "dashboard" || section === "beds" || section === "wards" || section === "bed-cleaning") && (
        <HmsCard title={`Bed Census & Cleaning (${beds.length})`} className="mb-6">
          <div className="grid gap-3 p-5 sm:grid-cols-3 lg:grid-cols-5">
            {beds.map((b) => (
              <div key={b.id} className="rounded-xl border border-[#E3ECE9] p-3 text-center space-y-2">
                <div className="font-semibold text-sm text-[#192F36]">{b.bed_number}</div>
                <HmsBadge status={b.status} />
                {b.status === "PENDING_CLEANING" && (
                  <button type="button" onClick={() => void handleMarkClean(b.id)} className="w-full rounded-lg bg-emerald-700 text-white py-1 text-[11px] font-semibold">
                    Mark Clean
                  </button>
                )}
              </div>
            ))}
          </div>
        </HmsCard>
      )}

      {section === "patients" && (
        <HmsCard title={`Registered Patients (${patients.length})`}>
          <div className="divide-y divide-[#E3ECE9]">
            {patients.map((p) => (
              <div key={p.id} className="p-4 flex justify-between text-sm">
                <span className="font-medium text-[#192F36]">{p.synthetic_display_name}</span>
                <span className="font-mono text-xs text-[#718389]">{p.uhid || p.synthetic_patient_code}</span>
              </div>
            ))}
          </div>
        </HmsCard>
      )}

      {section === "notifications" && (
        <HmsCard title="Operational Alerts">
          <div className="divide-y divide-[#E3ECE9]">
            {alerts.length === 0 ? <div className="p-5 text-xs text-[#718389]">No notifications.</div> : alerts.map((al) => (
              <div key={al.id} className="p-4 flex justify-between gap-2 text-sm">
                <div><strong>{al.title}</strong><p className="text-xs text-[#718389]">{al.message}</p></div>
                <HmsBadge status={al.severity} />
              </div>
            ))}
          </div>
        </HmsCard>
      )}
    </div>
  );
}
