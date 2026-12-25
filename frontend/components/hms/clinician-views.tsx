"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api/client";
import { useRole } from "@/components/providers/role-provider";
import { HmsBadge, HmsCard, HmsError, HmsKpiGrid, HmsPageHeader, HmsProfileView } from "@/components/hms/hms-ui";
import { DepartmentMessagesView } from "@/components/hms/department-orders-panel";
import type {
  HmsAdmission,
  HmsAlert,
  HmsAppointment,
  HmsDischargeSummary,
  HmsMedicine,
  HmsOrder,
  HmsPatient,
  HmsPrescription,
  HmsVital,
} from "@/types/hms";

interface ClinicianDash {
  kpis: {
    todays_opd_queue: number;
    admitted_patients: number;
    vital_alerts: number;
    pending_orders: number;
    pending_prescriptions: number;
    discharge_initiated: number;
  };
  opd_queue: HmsAppointment[];
  admissions: HmsAdmission[];
  recent_vitals: HmsVital[];
  alerts: HmsAlert[];
}

export function ClinicianView({ section, patientId }: { section: string; patientId?: string }) {
  const { toast } = useRole();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [dash, setDash] = useState<ClinicianDash | null>(null);
  const [patients, setPatients] = useState<HmsPatient[]>([]);
  const [medicines, setMedicines] = useState<HmsMedicine[]>([]);
  const [prescriptions, setPrescriptions] = useState<HmsPrescription[]>([]);
  const [orders, setOrders] = useState<HmsOrder[]>([]);
  const [summaries, setSummaries] = useState<HmsDischargeSummary[]>([]);
  const [admissions, setAdmissions] = useState<HmsAdmission[]>([]);

  // Forms
  const [rxPatientId, setRxPatientId] = useState(patientId || "");
  const [rxMedId, setRxMedId] = useState("");
  const [rxMedName, setRxMedName] = useState("");
  const [rxDose, setRxDose] = useState("500 mg");
  const [rxQty, setRxQty] = useState("10");
  const [encPatientId, setEncPatientId] = useState(patientId || "");
  const [encComplaint, setEncComplaint] = useState("");
  const [encNotes, setEncNotes] = useState("");
  const [encDiagnosis, setEncDiagnosis] = useState("");
  const [ordPatientId, setOrdPatientId] = useState(patientId || "");
  const [ordTest, setOrdTest] = useState("");
  const [ordType, setOrdType] = useState<"lab" | "radiology">(section === "radiology-orders" ? "radiology" : "lab");
  const [disSummary, setDisSummary] = useState("");
  const [disFollowUp, setDisFollowUp] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [d, p, meds, rx, ord, sums, adm] = await Promise.all([
        apiFetch<ClinicianDash>("/api/v1/hms/dashboard/clinician"),
        apiFetch<HmsPatient[]>("/api/v1/hms/patients"),
        apiFetch<HmsMedicine[]>("/api/v1/hms/medicines"),
        apiFetch<HmsPrescription[]>(patientId ? `/api/v1/hms/prescriptions?patient_id=${patientId}` : "/api/v1/hms/prescriptions"),
        apiFetch<HmsOrder[]>("/api/v1/hms/orders"),
        apiFetch<HmsDischargeSummary[]>("/api/v1/hms/discharge-summaries"),
        apiFetch<HmsAdmission[]>("/api/v1/hms/admissions"),
      ]);
      setDash(d);
      setPatients(p);
      setMedicines(meds);
      setPrescriptions(rx);
      setOrders(ord);
      setSummaries(sums);
      setAdmissions(adm);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load clinician workspace.");
    } finally {
      setLoading(false);
    }
  }, [patientId]);

  useEffect(() => {
    if (section === "profile" || section === "messages") return;
    const t = setTimeout(() => void loadData(), 0);
    return () => clearTimeout(t);
  }, [section, loadData]);

  if (section === "profile") return <HmsProfileView portalLabel="Clinician Portal" />;
  if (section === "messages") return <DepartmentMessagesView portalLabel="Clinician Portal" />;

  const handleCreateRx = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const selectedMed = medicines.find((m) => m.id === rxMedId);
      await apiFetch("/api/v1/hms/prescriptions", {
        method: "POST",
        body: JSON.stringify({
          patient_id: rxPatientId,
          idempotency_key: `rx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          items: [
            {
              medicine_id: rxMedId || undefined,
              medicine_name: selectedMed ? selectedMed.name : rxMedName,
              dose: rxDose,
              quantity_requested: Number(rxQty) || 1,
            },
          ],
        }),
      });
      toast("E-Prescription sent to Pharmacy Fulfillment Queue and Nursing MAR.", "success");
      setRxMedName("");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create prescription.", "error");
    }
  };

  const handleCreateEncounter = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/v1/hms/encounters", {
        method: "POST",
        body: JSON.stringify({
          patient_id: encPatientId,
          chief_complaint: encComplaint,
          clinical_notes: encNotes,
          diagnosis_label: encDiagnosis || undefined,
          sign: true,
        }),
      });
      toast("Consultation note signed and saved.", "success");
      setEncComplaint("");
      setEncNotes("");
      setEncDiagnosis("");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save encounter.", "error");
    }
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/v1/hms/orders", {
        method: "POST",
        body: JSON.stringify({ patient_id: ordPatientId, order_type: ordType, test_name: ordTest }),
      });
      toast("Investigation order created.", "success");
      setOrdTest("");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create order.", "error");
    }
  };

  const handleApproveDischarge = async (admissionId: string) => {
    try {
      await apiFetch(`/api/v1/hms/admissions/${admissionId}/approve-discharge`, {
        method: "POST",
        body: JSON.stringify({
          summary_text: disSummary.trim() || "Clinician approved discharge summary for administrative handoff.",
          follow_up_instructions: disFollowUp.trim(),
        }),
      });
      toast("Clinical discharge approved. Billing flagged as Pending Final Invoice.", "success");
      setDisSummary("");
      setDisFollowUp("");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not approve discharge.", "error");
    }
  };

  return (
    <div>
      <HmsPageHeader
        title={`Clinician Workspace — ${section.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}`}
        subtitle="Manage OPD queue, consultations, diagnoses, e-prescriptions, and human discharge approvals."
        onRefresh={() => void loadData()}
        loading={loading}
      />
      <HmsError message={error} />

      {dash && (
        <HmsKpiGrid
          items={[
            { label: "Today's OPD Queue", value: dash.kpis.todays_opd_queue, tone: "teal" },
            { label: "Admitted Patients", value: dash.kpis.admitted_patients },
            { label: "Vital Alerts", value: dash.kpis.vital_alerts, tone: dash.kpis.vital_alerts > 0 ? "red" : "default" },
            { label: "Pending Prescriptions", value: dash.kpis.pending_prescriptions, tone: "amber" },
          ]}
        />
      )}

      {(section === "dashboard" || section === "prescriptions" || section === "patient") && (
        <HmsCard title="Create E-Prescription" subtitle="Automatically notifies Pharmacy Fulfillment Queue, Nursing MAR, and Patient Portal." className="mb-6 p-5">
          <form onSubmit={handleCreateRx} className="grid gap-3 md:grid-cols-5">
            <select required value={rxPatientId} onChange={(e) => setRxPatientId(e.target.value)} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
              <option value="">Patient...</option>
              {patients.map((p) => <option key={p.id} value={p.id}>{p.synthetic_display_name}</option>)}
            </select>
            <select value={rxMedId} onChange={(e) => { setRxMedId(e.target.value); if (e.target.value) setRxMedName(""); }} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
              <option value="">Select medicine...</option>
              {medicines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            <input value={rxMedName} onChange={(e) => setRxMedName(e.target.value)} placeholder="Or custom medicine" disabled={Boolean(rxMedId)} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm disabled:opacity-50" />
            <div className="flex gap-2">
              <input required value={rxDose} onChange={(e) => setRxDose(e.target.value)} placeholder="Dose" className="w-1/2 rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
              <input required type="number" min="1" value={rxQty} onChange={(e) => setRxQty(e.target.value)} placeholder="Qty" className="w-1/2 rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
            </div>
            <button type="submit" className="rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white px-4 py-2 text-sm font-semibold">
              Issue Prescription
            </button>
          </form>
        </HmsCard>
      )}

      {(section === "encounters" || section === "clinical-notes" || section === "diagnosis" || section === "patient") && (
        <HmsCard title="Sign Consultation & Diagnosis" className="mb-6 p-5">
          <form onSubmit={handleCreateEncounter} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <select required value={encPatientId} onChange={(e) => setEncPatientId(e.target.value)} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
                <option value="">Patient...</option>
                {patients.map((p) => <option key={p.id} value={p.id}>{p.synthetic_display_name}</option>)}
              </select>
              <input required value={encComplaint} onChange={(e) => setEncComplaint(e.target.value)} placeholder="Chief complaint" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
              <input value={encDiagnosis} onChange={(e) => setEncDiagnosis(e.target.value)} placeholder="Diagnosis label" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
            </div>
            <textarea value={encNotes} onChange={(e) => setEncNotes(e.target.value)} rows={3} placeholder="Clinical notes..." className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
            <button type="submit" className="rounded-xl bg-indigo-700 text-white px-4 py-2 text-sm font-semibold">Save &amp; Sign Consultation</button>
          </form>
        </HmsCard>
      )}

      {(section === "lab-orders" || section === "radiology-orders") && (
        <HmsCard title="Order Investigation" className="mb-6 p-5">
          <form onSubmit={handleCreateOrder} className="flex flex-wrap gap-3">
            <select required value={ordPatientId} onChange={(e) => setOrdPatientId(e.target.value)} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
              <option value="">Patient...</option>
              {patients.map((p) => <option key={p.id} value={p.id}>{p.synthetic_display_name}</option>)}
            </select>
            <select value={ordType} onChange={(e) => setOrdType(e.target.value as "lab" | "radiology")} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
              <option value="lab">Lab</option><option value="radiology">Radiology</option>
            </select>
            <input required value={ordTest} onChange={(e) => setOrdTest(e.target.value)} placeholder="Test / scan name" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm flex-1" />
            <button type="submit" className="rounded-xl bg-indigo-700 text-white px-4 py-2 text-sm font-semibold">Place Order</button>
          </form>
        </HmsCard>
      )}

      {(section === "discharges" || section === "discharge-summary" || section === "dashboard") && (
        <HmsCard title="Clinical Discharge Approval" subtitle="Only an authorized human Clinician may approve clinical discharge." className="mb-6 p-5 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <textarea value={disSummary} onChange={(e) => setDisSummary(e.target.value)} rows={2} placeholder="Discharge summary text..." className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
            <textarea value={disFollowUp} onChange={(e) => setDisFollowUp(e.target.value)} rows={2} placeholder="Follow-up instructions..." className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
          </div>
          <div className="divide-y divide-[#E3ECE9]">
            {admissions.filter((a) => a.status === "ADMITTED").map((a) => (
              <div key={a.id} className="py-3 flex items-center justify-between text-sm">
                <span><strong>{a.admission_code}</strong> • Admitted {new Date(a.admitted_at).toLocaleDateString()}</span>
                <button type="button" onClick={() => void handleApproveDischarge(a.id)} className="rounded-xl bg-indigo-700 text-white px-3.5 py-1.5 text-xs font-semibold">
                  Approve Discharge
                </button>
              </div>
            ))}
          </div>
        </HmsCard>
      )}

      {(section === "opd-queue" || section === "dashboard") && dash && (
        <HmsCard title={`Today's Outpatient Queue (${dash.opd_queue.length})`} className="mb-6">
          <div className="divide-y divide-[#E3ECE9]">
            {dash.opd_queue.length === 0 ? <div className="p-5 text-xs text-[#718389]">No appointments scheduled today.</div> : dash.opd_queue.map((a) => (
              <div key={a.id} className="p-4 flex justify-between text-sm">
                <span><strong>{a.appointment_ref}</strong> • {a.department} • {a.scheduled_at}</span>
                <HmsBadge status={a.status} />
              </div>
            ))}
          </div>
        </HmsCard>
      )}

      {section === "patients" && (
        <HmsCard title="Patients">
          <div className="divide-y divide-[#E3ECE9]">{patients.map((p) => <Link key={p.id} href={`/clinician/patient/${p.id}`} className="p-4 flex justify-between text-sm hover:bg-[#F4F7F6]"><span>{p.synthetic_display_name}</span><span className="font-mono text-xs text-[#718389]">{p.uhid || p.synthetic_patient_code} →</span></Link>)}</div>
        </HmsCard>
      )}

      {prescriptions.length > 0 && section === "prescriptions" && (
        <HmsCard title={`Prescriptions (${prescriptions.length})`}>
          <div className="divide-y divide-[#E3ECE9]">{prescriptions.map((r) => <div key={r.id} className="p-4 flex justify-between text-sm"><span><strong>{r.prescription_code}</strong> • {r.items?.map((i) => i.medicine_name).join(", ")}</span><HmsBadge status={r.status} /></div>)}</div>
        </HmsCard>
      )}

      {orders.length > 0 && (section === "lab-orders" || section === "radiology-orders") && (
        <HmsCard title="Investigation Orders">
          <div className="divide-y divide-[#E3ECE9]">{orders.map((o) => <div key={o.id} className="p-4 flex justify-between text-sm"><span>{o.order_type.toUpperCase()} • {o.test_name}</span><HmsBadge status={o.status} /></div>)}</div>
        </HmsCard>
      )}

      {summaries.length > 0 && section === "discharge-summary" && (
        <HmsCard title="Discharge Summaries">
          <div className="divide-y divide-[#E3ECE9]">{summaries.map((s) => <div key={s.id} className="p-4 text-sm"><p>{s.summary_text}</p><p className="text-xs text-[#718389] mt-1">{s.released_to_patient ? "Released to Patient" : "Awaiting final billing & release"}</p></div>)}</div>
        </HmsCard>
      )}
    </div>
  );
}
