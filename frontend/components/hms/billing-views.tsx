"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api/client";
import { useRole } from "@/components/providers/role-provider";
import { HmsBadge, HmsCard, HmsError, HmsKpiGrid, HmsPageHeader, HmsProfileView } from "@/components/hms/hms-ui";
import { DepartmentMessagesView } from "@/components/hms/department-orders-panel";
import type { HmsAdmission, HmsInvoice, HmsInvoiceItem, HmsPatient, HmsPayment } from "@/types/hms";

interface BillingDash {
  kpis: {
    daily_collection_inr: number;
    outstanding_balance_inr: number;
    running_invoices: number;
    pending_final_invoices: number;
    settled_invoices: number;
  };
  pending_final: HmsInvoice[];
  running: HmsInvoice[];
  recent_payments: HmsPayment[];
}

export function BillingView({ section, invoiceId }: { section: string; invoiceId?: string }) {
  const { toast } = useRole();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [dash, setDash] = useState<BillingDash | null>(null);
  const [invoices, setInvoices] = useState<HmsInvoice[]>([]);
  const [payments, setPayments] = useState<HmsPayment[]>([]);
  const [receipts, setReceipts] = useState<HmsInvoice[]>([]);
  const [admissions, setAdmissions] = useState<HmsAdmission[]>([]);
  const [patients, setPatients] = useState<HmsPatient[]>([]);
  const [detail, setDetail] = useState<{ invoice: HmsInvoice; items: HmsInvoiceItem[]; payments: HmsPayment[] } | null>(null);

  const [payMethod, setPayMethod] = useState<"cash" | "card" | "upi" | "bank_transfer" | "insurance">("upi");
  const [payRef, setPayRef] = useState("");
  const [chargeDesc, setChargeDesc] = useState("");
  const [chargeAmt, setChargeAmt] = useState("500");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [d, inv, pay, rec, adm, pat] = await Promise.all([
        apiFetch<BillingDash>("/api/v1/hms/dashboard/billing"),
        apiFetch<HmsInvoice[]>("/api/v1/hms/invoices"),
        apiFetch<HmsPayment[]>("/api/v1/hms/payments"),
        apiFetch<HmsInvoice[]>("/api/v1/hms/receipts"),
        apiFetch<HmsAdmission[]>("/api/v1/hms/admissions"),
        apiFetch<HmsPatient[]>("/api/v1/hms/patients"),
      ]);
      setDash(d);
      setInvoices(inv);
      setPayments(pay);
      setReceipts(rec);
      setAdmissions(adm);
      setPatients(pat);
      if (invoiceId) {
        setDetail(await apiFetch(`/api/v1/hms/invoices/${invoiceId}`));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load billing workspace.");
    } finally {
      setLoading(false);
    }
  }, [invoiceId]);

  useEffect(() => {
    if (section === "profile" || section === "messages") return;
    const t = setTimeout(() => void loadData(), 0);
    return () => clearTimeout(t);
  }, [section, loadData]);

  if (section === "profile") return <HmsProfileView portalLabel="Billing Portal" />;
  if (section === "messages") return <DepartmentMessagesView portalLabel="Billing Portal" />;

  const handleSettle = async (inv: HmsInvoice) => {
    const remaining = Math.max(0, Number(inv.total_inr) - Number(inv.paid_inr));
    try {
      await apiFetch(`/api/v1/hms/invoices/${inv.id}/settle`, {
        method: "POST",
        body: JSON.stringify({
          amount_inr: remaining > 0 ? remaining : Number(inv.total_inr),
          payment_method: payMethod,
          payment_reference: payRef.trim() || `BILL-${Date.now().toString().slice(-6)}`,
          idempotency_key: `settle-${inv.id}-${Date.now()}`,
        }),
      });
      toast(`Invoice ${inv.invoice_number} settled and receipt generated.`, "success");
      setPayRef("");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not settle invoice.", "error");
    }
  };

  const handleAddCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoiceId) return;
    try {
      await apiFetch(`/api/v1/hms/invoices/${invoiceId}/charges`, {
        method: "POST",
        body: JSON.stringify({
          category: "OTHER",
          description: chargeDesc,
          quantity: 1,
          unit_price_inr: Number(chargeAmt) || 0,
          idempotency_key: `chg-${invoiceId}-${Date.now()}`,
        }),
      });
      toast("Charge item posted.", "success");
      setChargeDesc("");
      void loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not add charge.", "error");
    }
  };

  return (
    <div>
      <HmsPageHeader
        title={`Billing Workspace — ${section.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}`}
        subtitle="Manage running room charges, pharmacy charges, settlements, and receipts."
        onRefresh={() => void loadData()}
        loading={loading}
      />
      <HmsError message={error} />

      {dash && (
        <HmsKpiGrid
          items={[
            { label: "Daily Collection (INR)", value: `₹${dash.kpis.daily_collection_inr.toLocaleString()}`, tone: "teal" },
            { label: "Outstanding Balance", value: `₹${dash.kpis.outstanding_balance_inr.toLocaleString()}`, tone: "amber" },
            { label: "Pending Final Invoices", value: dash.kpis.pending_final_invoices, tone: "amber" },
            { label: "Settled Invoices", value: dash.kpis.settled_invoices, tone: "teal" },
          ]}
        />
      )}

      {section === "invoice" && detail && (
        <div className="space-y-6 mb-6">
          <HmsCard title={`Invoice ${detail.invoice.invoice_number}`} subtitle={`Total: ₹${detail.invoice.total_inr} • Paid: ₹${detail.invoice.paid_inr}`}>
            <div className="p-5 space-y-4">
              <div className="divide-y divide-[#E3ECE9]">
                {detail.items.map((it) => (
                  <div key={it.id} className="py-2.5 flex justify-between text-sm">
                    <span><strong>{it.category}</strong> — {it.description}</span>
                    <span>₹{Number(it.amount_inr).toLocaleString()}</span>
                  </div>
                ))}
              </div>
              {detail.invoice.status !== "PAID" && (
                <>
                  <form onSubmit={handleAddCharge} className="flex flex-wrap gap-2 pt-3 border-t border-[#E3ECE9]">
                    <input required value={chargeDesc} onChange={(e) => setChargeDesc(e.target.value)} placeholder="Add manual charge description" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm flex-1" />
                    <input required type="number" value={chargeAmt} onChange={(e) => setChargeAmt(e.target.value)} className="w-28 rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
                    <button type="submit" className="rounded-xl border border-[#E3ECE9] bg-white px-4 py-2 text-sm font-medium">Add Charge</button>
                  </form>
                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#E3ECE9]">
                    <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as "cash" | "card" | "upi" | "bank_transfer" | "insurance")} className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white">
                      <option value="upi">UPI</option><option value="card">Card</option><option value="cash">Cash</option><option value="bank_transfer">Bank Transfer</option><option value="insurance">Insurance</option>
                    </select>
                    <input value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="Payment reference" className="rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm" />
                    <button type="button" onClick={() => void handleSettle(detail.invoice)} className="rounded-xl bg-slate-800 text-white px-4 py-2 text-sm font-semibold">
                      Settle Full Balance
                    </button>
                  </div>
                </>
              )}
            </div>
          </HmsCard>
        </div>
      )}

      {(section === "dashboard" || section === "invoices" || section === "final-billing" || section === "room-charges" || section === "pharmacy-charges" || section === "insurance" || section === "reconciliation" || section === "reports") && (
        <HmsCard title={`Invoices (${invoices.length})`} className="mb-6">
          <div className="divide-y divide-[#E3ECE9]">
            {invoices.length === 0 ? <div className="p-5 text-xs text-[#718389]">No invoices yet.</div> : invoices.map((inv) => (
              <div key={inv.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div>
                  <Link href={`/billing/invoice/${inv.id}`} className="font-semibold text-[#147D78] hover:underline">{inv.invoice_number}</Link>
                  <div className="text-xs text-[#718389]">Total ₹{Number(inv.total_inr).toLocaleString()} • Paid ₹{Number(inv.paid_inr).toLocaleString()} {inv.receipt_number ? `• Receipt ${inv.receipt_number}` : ""}</div>
                </div>
                <div className="flex items-center gap-2">
                  <HmsBadge status={inv.status} />
                  {inv.status !== "PAID" && (
                    <button type="button" onClick={() => void handleSettle(inv)} className="rounded-lg bg-slate-800 text-white px-3 py-1 text-xs font-semibold">
                      Mark Paid
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </HmsCard>
      )}

      {section === "payments" && (
        <HmsCard title={`Payments (${payments.length})`}>
          <div className="divide-y divide-[#E3ECE9]">{payments.map((p) => <div key={p.id} className="p-4 flex justify-between text-sm"><span>{p.payment_reference} ({p.payment_method})</span><strong>₹{Number(p.amount_inr).toLocaleString()}</strong></div>)}</div>
        </HmsCard>
      )}
      {section === "receipts" && (
        <HmsCard title={`Receipts (${receipts.length})`}>
          <div className="divide-y divide-[#E3ECE9]">{receipts.map((r) => <div key={r.id} className="p-4 flex justify-between text-sm"><span>{r.receipt_number} • {r.invoice_number}</span><strong>₹{Number(r.paid_inr).toLocaleString()}</strong></div>)}</div>
        </HmsCard>
      )}
      {section === "patients" && (
        <HmsCard title="Patients"><div className="divide-y divide-[#E3ECE9]">{patients.map((p) => <div key={p.id} className="p-4 text-sm">{p.synthetic_display_name} ({p.uhid})</div>)}</div></HmsCard>
      )}
      {section === "admissions" && (
        <HmsCard title="Admissions"><div className="divide-y divide-[#E3ECE9]">{admissions.map((a) => <div key={a.id} className="p-4 flex justify-between text-sm"><span>{a.admission_code}</span><HmsBadge status={a.status} /></div>)}</div></HmsCard>
      )}
    </div>
  );
}
