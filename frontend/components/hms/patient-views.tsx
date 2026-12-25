"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { useRole } from "@/components/providers/role-provider";
import { HmsBadge, HmsCard, HmsError, HmsKpiGrid, HmsPageHeader, HmsProfileView } from "@/components/hms/hms-ui";
import type {
  HmsAdmission,
  HmsAppointment,
  HmsDischargeSummary,
  HmsDoctor,
  HmsInvoice,
  HmsOrder,
  HmsPatient,
  HmsPrescription,
  HmsVital,
} from "@/types/hms";

interface PatientDash {
  linked: boolean;
  patient: HmsPatient | null;
  appointments?: HmsAppointment[];
  admissions?: HmsAdmission[];
  latest_vitals?: HmsVital[];
  prescriptions?: HmsPrescription[];
  reports?: HmsOrder[];
  invoices?: HmsInvoice[];
  discharge_summaries?: HmsDischargeSummary[];
}

export function PatientView({ section }: { section: string }) {
  const { refreshSession, toast } = useRole();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [dash, setDash] = useState<PatientDash | null>(null);
  const [doctors, setDoctors] = useState<HmsDoctor[]>([]);

  // Secure linking form
  const [uhid, setUhid] = useState("");
  const [verifCode, setVerifCode] = useState("");
  const [linking, setLinking] = useState(false);

  // Appointment booking form
  const [doctorId, setDoctorId] = useState("");
  const [dept, setDept] = useState("General Medicine");
  const [scheduledAt, setScheduledAt] = useState("");
  const [reason, setReason] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const d = await apiFetch<PatientDash>("/api/v1/hms/dashboard/patient");
      setDash(d);
      if (d.linked) {
        setDoctors(await apiFetch<HmsDoctor[]>("/api/v1/hms/doctors"));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load patient portal.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (section === "profile") return;
    const t = setTimeout(() => void loadData(), 0);
    return () => clearTimeout(t);
  }, [section, loadData]);

  if (section === "profile") return <HmsProfileView portalLabel="Patient Portal" />;

  const handleLinkRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinking(true);
    setError(null);
    try {
      await apiFetch("/api/v1/hms/patient-portal/link", {
        method: "POST",
        body: JSON.stringify({ uhid: uhid.trim(), verification_code: verifCode.trim() }),
      });
      await refreshSession();
      toast("Your patient record is securely linked!", "success");
      void loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not link patient record.");
    } finally {
      setLinking(false);
    }
  };

  const handleBookAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/v1/hms/appointments", {
        method: "POST",
        body: JSON.stringify({
          doctor_id: doctorId,
          department: dept,
          scheduled_at: scheduledAt,
          reason,
        }),
      });
      toast("Appointment booked! Visible in your clinician's queue.", "success");
      setScheduledAt("");
      setReason("");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not book appointment.", "error");
    }
  };

  if (!loading && dash && !dash.linked) {
    return (
      <div className="max-w-lg mx-auto py-8">
        <HmsCard className="p-7 space-y-5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#E7F4F0] text-[#147D78]">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-[#192F36]">Link Your Hospital Record</h1>
              <p className="text-xs text-[#718389]">Check your email from the hospital for your UHID and 8-digit one-time verification code.</p>
            </div>
          </div>
          <HmsError message={error} />
          <form onSubmit={handleLinkRecord} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#192F36] mb-1">UHID</label>
              <input required value={uhid} onChange={(e) => setUhid(e.target.value)} placeholder="e.g. WR-UHID-0001" className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm font-mono uppercase" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#192F36] mb-1">8-Digit One-Time Verification Code</label>
              <input required value={verifCode} onChange={(e) => setVerifCode(e.target.value)} placeholder="Enter 8-digit code from email" className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm font-mono tracking-widest" />
            </div>
            <button type="submit" disabled={linking} className="w-full min-h-[44px] rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white text-sm font-semibold disabled:opacity-60">
              {linking ? "Verifying..." : "Verify & Link Record"}
            </button>
          </form>
        </HmsCard>
      </div>
    );
  }

  return (
    <div>
      <HmsPageHeader
        title={`Patient Portal — ${section.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}`}
        subtitle={dash?.patient ? `Welcome, ${dash.patient.synthetic_display_name} (${dash.patient.uhid || dash.patient.synthetic_patient_code})` : "Your personal hospital portal"}
        onRefresh={() => void loadData()}
        loading={loading}
      />
      <HmsError message={error} />

      {dash?.linked && (
        <>
          <HmsKpiGrid
            items={[
              { label: "Appointments", value: dash.appointments?.length || 0, tone: "teal" },
              { label: "Active Prescriptions", value: dash.prescriptions?.length || 0 },
              { label: "Completed Reports", value: dash.reports?.length || 0 },
              { label: "Bills / Invoices", value: dash.invoices?.length || 0, tone: "amber" },
            ]}
          />

          {(section === "book-appointment" || section === "dashboard") && (
            <HmsCard title="Book an Appointment" className="mb-6 p-5">
              <form onSubmit={handleBookAppointment} className="grid gap-3 md:grid-cols-4">
                <select required value={doctorId} onChange={(e) => setDoctorId(e.target.value)} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
                  <option value="">Select doctor...</option>
                  {doctors.map((doc) => <option key={doc.id} value={doc.id}>{doc.full_name} ({doc.specialty})</option>)}
                </select>
                <input required type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
                <input value={reason} onChange={(e) => { setReason(e.target.value); if (!dept) setDept("General Medicine"); }} placeholder="Reason for visit" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
                <button type="submit" className="rounded-xl bg-[#147D78] text-white px-4 py-2 text-sm font-semibold">Book Appointment</button>
              </form>
            </HmsCard>
          )}

          {(section === "dashboard" || section === "appointments") && (
            <HmsCard title="My Appointments" className="mb-6">
              <div className="divide-y divide-[#E3ECE9]">
                {(dash.appointments || []).length === 0 ? <div className="p-5 text-xs text-[#718389]">No appointments scheduled.</div> : dash.appointments?.map((a) => (
                  <div key={a.id} className="p-4 flex justify-between text-sm"><span><strong>{a.appointment_ref}</strong> • {a.department} • {a.scheduled_at}</span><HmsBadge status={a.status} /></div>
                ))}
              </div>
            </HmsCard>
          )}

          {(section === "dashboard" || section === "vitals" || section === "medical-records") && (
            <HmsCard title="Latest Vitals Summary" className="mb-6">
              <div className="divide-y divide-[#E3ECE9]">
                {(dash.latest_vitals || []).length === 0 ? <div className="p-5 text-xs text-[#718389]">No vitals recorded yet.</div> : dash.latest_vitals?.map((v) => (
                  <div key={v.id} className="p-4 flex justify-between text-xs"><span>BP {v.bp_systolic}/{v.bp_diastolic} • Temp {v.temperature_c}°C • SpO2 {v.spo2}% • Pulse {v.pulse_bpm}</span><span className="text-[#718389]">{new Date(v.observed_at).toLocaleString()}</span></div>
                ))}
              </div>
            </HmsCard>
          )}

          {(section === "dashboard" || section === "prescriptions" || section === "medical-records") && (
            <HmsCard title="Active Prescriptions" className="mb-6">
              <div className="divide-y divide-[#E3ECE9]">
                {(dash.prescriptions || []).length === 0 ? <div className="p-5 text-xs text-[#718389]">No prescriptions yet.</div> : dash.prescriptions?.map((r) => (
                  <div key={r.id} className="p-4 flex justify-between text-sm"><span><strong>{r.prescription_code}</strong> • {r.clinician_name}</span><HmsBadge status={r.status} /></div>
                ))}
              </div>
            </HmsCard>
          )}

          {(section === "bills" || section === "payments" || section === "dashboard") && (
            <HmsCard title="My Bills & Receipts" className="mb-6">
              <div className="divide-y divide-[#E3ECE9]">
                {(dash.invoices || []).length === 0 ? <div className="p-5 text-xs text-[#718389]">No bills yet.</div> : dash.invoices?.map((i) => (
                  <div key={i.id} className="p-4 flex justify-between text-sm">
                    <span><strong>{i.invoice_number}</strong> • Total ₹{Number(i.total_inr).toLocaleString()} {i.receipt_number ? `• Receipt ${i.receipt_number}` : ""}</span>
                    <HmsBadge status={i.status} />
                  </div>
                ))}
              </div>
            </HmsCard>
          )}

          {(section === "discharge-summary" || section === "documents" || section === "dashboard") && (
            <HmsCard title="Approved Discharge Summaries">
              <div className="divide-y divide-[#E3ECE9]">
                {(dash.discharge_summaries || []).length === 0 ? <div className="p-5 text-xs text-[#718389]">Discharge summary will appear here after clinician approval, invoice settlement, and coordinator release.</div> : dash.discharge_summaries?.map((s) => (
                  <div key={s.id} className="p-4 text-sm space-y-1">
                    <div className="font-semibold text-[#192F36]">Approved by {s.clinician_name}</div>
                    <p className="text-xs text-[#718389]">{s.summary_text}</p>
                  </div>
                ))}
              </div>
            </HmsCard>
          )}
        </>
      )}
    </div>
  );
}
