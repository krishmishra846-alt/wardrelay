"use client";

import React, { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api/client";
import { useRole } from "@/components/providers/role-provider";
import { HmsBadge, HmsCard, HmsError, HmsKpiGrid, HmsPageHeader, HmsProfileView } from "@/components/hms/hms-ui";
import { DepartmentMessagesView } from "@/components/hms/department-orders-panel";
import type { HmsAlert, HmsBatch, HmsMedicine, HmsMovement, HmsPrescription } from "@/types/hms";

interface PharmacyDash {
  kpis: {
    pending_prescriptions: number;
    dispensed_count: number;
    total_medicines: number;
    low_stock_count: number;
    expiring_batches: number;
  };
  pending_queue: HmsPrescription[];
  low_stock_medicines: HmsMedicine[];
}

export function PharmacyView({ section }: { section: string; prescriptionId?: string }) {
  const { toast } = useRole();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [dash, setDash] = useState<PharmacyDash | null>(null);
  const [prescriptions, setPrescriptions] = useState<HmsPrescription[]>([]);
  const [medicines, setMedicines] = useState<HmsMedicine[]>([]);
  const [batches, setBatches] = useState<HmsBatch[]>([]);
  const [movements, setMovements] = useState<HmsMovement[]>([]);
  const [alerts, setAlerts] = useState<HmsAlert[]>([]);

  const [medSku, setMedSku] = useState("");
  const [medName, setMedName] = useState("");
  const [medPrice, setMedPrice] = useState("25");
  const [medThreshold, setMedThreshold] = useState("20");
  const [bMedId, setBMedId] = useState("");
  const [bNum, setBNum] = useState("");
  const [bQty, setBQty] = useState("100");
  const [bExp, setBExp] = useState("2027-12-31");
  const [selectedBatch, setSelectedBatch] = useState<Record<string, string>>({});
  const [dispenseQty, setDispenseQty] = useState<Record<string, string>>({});

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [d, rx, med, bat, mov, al] = await Promise.all([
        apiFetch<PharmacyDash>("/api/v1/hms/dashboard/pharmacy"),
        apiFetch<HmsPrescription[]>("/api/v1/hms/prescriptions"),
        apiFetch<HmsMedicine[]>("/api/v1/hms/medicines"),
        apiFetch<HmsBatch[]>("/api/v1/hms/inventory/batches"),
        apiFetch<HmsMovement[]>("/api/v1/hms/inventory/movements"),
        apiFetch<HmsAlert[]>("/api/v1/hms/alerts"),
      ]);
      setDash(d);
      setPrescriptions(rx);
      setMedicines(med);
      setBatches(bat);
      setMovements(mov);
      setAlerts(al);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load pharmacy workspace.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (section === "profile" || section === "messages") return;
    const t = setTimeout(() => void loadData(), 0);
    return () => clearTimeout(t);
  }, [section, loadData]);

  if (section === "profile") return <HmsProfileView portalLabel="Pharmacy Portal" />;
  if (section === "messages") return <DepartmentMessagesView portalLabel="Pharmacy Portal" />;

  const handleAddMedicine = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/v1/hms/medicines", {
        method: "POST",
        body: JSON.stringify({
          sku: medSku,
          name: medName,
          unit_price_inr: Number(medPrice) || 0,
          reorder_threshold: Number(medThreshold) || 20,
        }),
      });
      toast("Medicine added to master catalog.", "success");
      setMedSku("");
      setMedName("");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not add medicine.", "error");
    }
  };

  const handleAddBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/v1/hms/inventory/batches", {
        method: "POST",
        body: JSON.stringify({
          medicine_id: bMedId,
          batch_number: bNum,
          quantity_available: Number(bQty) || 1,
          expiry_date: bExp,
        }),
      });
      toast("Inventory batch added.", "success");
      setBNum("");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not add batch.", "error");
    }
  };

  const handleDispense = async (rxId: string) => {
    const batchId = selectedBatch[rxId] || batches[0]?.id;
    const qty = Number(dispenseQty[rxId] || "1");
    if (!batchId) {
      toast("Add an inventory batch before dispensing.", "error");
      return;
    }
    try {
      await apiFetch(`/api/v1/hms/prescriptions/${rxId}/dispense`, {
        method: "POST",
        body: JSON.stringify({
          batch_id: batchId,
          quantity: qty,
          idempotency_key: `disp-${rxId}-${batchId}-${qty}`,
        }),
      });
      toast("Prescription dispensed! Stock deducted, MAR ready, and billing charge posted.", "success");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not dispense prescription.", "error");
    }
  };

  return (
    <div>
      <HmsPageHeader
        title={`Pharmacy Workspace — ${section.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}`}
        subtitle="Fulfill prescriptions atomically, manage batch-level stock, and track expiry alerts."
        onRefresh={() => void loadData()}
        loading={loading}
      />
      <HmsError message={error} />

      {dash && (
        <HmsKpiGrid
          items={[
            { label: "Pending Fulfillment", value: dash.kpis.pending_prescriptions, tone: "amber" },
            { label: "Dispensed Orders", value: dash.kpis.dispensed_count, tone: "teal" },
            { label: "Low-Stock Medicines", value: dash.kpis.low_stock_count, tone: dash.kpis.low_stock_count > 0 ? "red" : "default" },
            { label: "Expired Batches", value: dash.kpis.expiring_batches, tone: dash.kpis.expiring_batches > 0 ? "red" : "default" },
          ]}
        />
      )}

      {(section === "dashboard" || section === "fulfillment" || section === "prescriptions" || section === "prescription") && (
        <HmsCard title={`Prescription Queue (${prescriptions.length})`} className="mb-6">
          <div className="divide-y divide-[#E3ECE9]">
            {prescriptions.length === 0 ? <div className="p-5 text-xs text-[#718389]">No prescriptions in queue.</div> : prescriptions.map((rx) => (
              <div key={rx.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div>
                  <div className="font-semibold text-[#192F36]">{rx.prescription_code} • {rx.items?.map((i) => `${i.medicine_name} (${i.dose})`).join(", ")}</div>
                  <div className="text-xs text-[#718389]">Prescribed by {rx.clinician_name}</div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <HmsBadge status={rx.status} />
                  {rx.status === "PENDING" && batches.length > 0 && (
                    <>
                      <select value={selectedBatch[rx.id] || batches[0]?.id || ""} onChange={(e) => setSelectedBatch((p) => ({ ...p, [rx.id]: e.target.value }))} className="rounded-lg border border-[#E3ECE9] px-2 py-1 text-xs bg-white">
                        {batches.map((b) => <option key={b.id} value={b.id}>{b.batch_number} (qty {b.quantity_available})</option>)}
                      </select>
                      <input type="number" min="1" value={dispenseQty[rx.id] || "1"} onChange={(e) => setDispenseQty((p) => ({ ...p, [rx.id]: e.target.value }))} className="w-16 rounded-lg border border-[#E3ECE9] px-2 py-1 text-xs" />
                      <button type="button" onClick={() => void handleDispense(rx.id)} className="rounded-lg bg-teal-700 text-white px-3 py-1 text-xs font-semibold">
                        Dispense
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </HmsCard>
      )}

      {(section === "inventory" || section === "medicines" || section === "batches") && (
        <div className="grid gap-6 md:grid-cols-2 mb-6">
          <HmsCard title="Add Medicine" className="p-5">
            <form onSubmit={handleAddMedicine} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <input required value={medSku} onChange={(e) => setMedSku(e.target.value)} placeholder="SKU" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
                <input required value={medName} onChange={(e) => setMedName(e.target.value)} placeholder="Medicine name" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input required type="number" step="0.01" value={medPrice} onChange={(e) => setMedPrice(e.target.value)} placeholder="Price INR" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
                <input required type="number" value={medThreshold} onChange={(e) => setMedThreshold(e.target.value)} placeholder="Reorder threshold" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
              </div>
              <button type="submit" className="rounded-xl bg-teal-700 text-white px-4 py-2 text-sm font-semibold">Add Medicine</button>
            </form>
          </HmsCard>
          <HmsCard title="Add Stock Batch" className="p-5">
            <form onSubmit={handleAddBatch} className="space-y-3">
              <select required value={bMedId} onChange={(e) => setBMedId(e.target.value)} className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
                <option value="">Select medicine...</option>
                {medicines.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.sku})</option>)}
              </select>
              <div className="grid grid-cols-3 gap-2">
                <input required value={bNum} onChange={(e) => setBNum(e.target.value)} placeholder="Batch #" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
                <input required type="number" min="1" value={bQty} onChange={(e) => setBQty(e.target.value)} placeholder="Qty" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
                <input required type="date" value={bExp} onChange={(e) => setBExp(e.target.value)} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
              </div>
              <button type="submit" className="rounded-xl bg-teal-700 text-white px-4 py-2 text-sm font-semibold">Add Batch</button>
            </form>
          </HmsCard>
        </div>
      )}

      {(section === "inventory" || section === "batches" || section === "expiry") && (
        <HmsCard title={`Inventory Batches (${batches.length})`}>
          <div className="divide-y divide-[#E3ECE9]">{batches.map((b) => <div key={b.id} className="p-4 flex justify-between text-sm"><span><strong>{b.batch_number}</strong> • Exp {b.expiry_date}</span><span className="font-semibold">Qty: {b.quantity_available}</span></div>)}</div>
        </HmsCard>
      )}
      {section === "stock-movements" && (
        <HmsCard title="Stock Movements"><div className="divide-y divide-[#E3ECE9]">{movements.map((m) => <div key={m.id} className="p-4 flex justify-between text-xs"><span>{m.movement_type} • {m.reference_id}</span><strong>{m.quantity_delta > 0 ? `+${m.quantity_delta}` : m.quantity_delta}</strong></div>)}</div></HmsCard>
      )}
      {section === "alerts" && (
        <HmsCard title="Pharmacy Alerts"><div className="divide-y divide-[#E3ECE9]">{alerts.map((a) => <div key={a.id} className="p-4 flex justify-between text-sm"><div><strong>{a.title}</strong><p className="text-xs text-[#718389]">{a.message}</p></div><HmsBadge status={a.severity} /></div>)}</div></HmsCard>
      )}
    </div>
  );
}
