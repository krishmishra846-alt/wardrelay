"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { useRole } from "@/components/providers/role-provider";
import { Breadcrumbs, Card, PageHeader } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api/client";
import type { DischargeCase } from "@/types/wardrelay";

export default function NewCasePage() {
  const router = useRouter();
  const { role, toast } = useRole();

  const [patientDisplayName, setPatientDisplayName] = useState("");
  const [patientCode, setPatientCode] = useState("DEMO-P-007");
  const [ward, setWard] = useState("Ward B");
  const [bed, setBed] = useState("");
  const [admissionReference, setAdmissionReference] = useState("");
  const [assignedCoordinator, setAssignedCoordinator] = useState("Maya Patil");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (
      !patientDisplayName.trim() ||
      !patientCode.trim() ||
      !ward.trim() ||
      !bed.trim() ||
      !admissionReference.trim() ||
      !assignedCoordinator.trim()
    ) {
      setError("All synthetic case fields are required.");
      return;
    }

    setSubmitting(true);
    try {
      const created = await apiFetch<DischargeCase>(
        "/api/v1/cases",
        {
          method: "POST",
          body: JSON.stringify({
            patient_display_name: patientDisplayName,
            patient_code: patientCode,
            ward,
            bed,
            admission_reference: admissionReference,
            assigned_coordinator: assignedCoordinator,
          }),
        },
        role
      );
      toast(`Created synthetic case ${created.case_code}`, "success");
      router.push(`/app/cases/${created.case_code}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to create case";
      setError(msg);
      toast(msg, "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl">
      <Breadcrumbs
        items={[
          { label: "Overview", href: "/app/dashboard" },
          { label: "Cases", href: "/app/cases" },
          { label: "Create case" },
        ]}
      />
      <PageHeader
        title="Create a discharge case"
        subtitle="Use synthetic demo information only. Attaches the active hospital checklist template."
      />

      <Card className="p-6">
        <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0" />
          <span>Never enter real patient names, MRNs, or hospital identifiers.</span>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="patient_name" className="block text-xs font-medium text-[#192F36] mb-1">
                Patient display name *
              </label>
              <input
                id="patient_name"
                type="text"
                value={patientDisplayName}
                onChange={(e) => setPatientDisplayName(e.target.value)}
                placeholder="e.g. Rohan Kulkarni"
                className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
              />
            </div>

            <div>
              <label htmlFor="patient_code" className="block text-xs font-medium text-[#192F36] mb-1">
                Synthetic patient code *
              </label>
              <input
                id="patient_code"
                type="text"
                value={patientCode}
                onChange={(e) => setPatientCode(e.target.value)}
                placeholder="DEMO-P-007"
                className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
              />
            </div>

            <div>
              <label htmlFor="ward" className="block text-xs font-medium text-[#192F36] mb-1">
                Ward *
              </label>
              <input
                id="ward"
                type="text"
                value={ward}
                onChange={(e) => setWard(e.target.value)}
                className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
              />
            </div>

            <div>
              <label htmlFor="bed" className="block text-xs font-medium text-[#192F36] mb-1">
                Bed *
              </label>
              <input
                id="bed"
                type="text"
                value={bed}
                onChange={(e) => setBed(e.target.value)}
                placeholder="e.g. 211"
                className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
              />
            </div>

            <div>
              <label htmlFor="adm_ref" className="block text-xs font-medium text-[#192F36] mb-1">
                Admission reference *
              </label>
              <input
                id="adm_ref"
                type="text"
                value={admissionReference}
                onChange={(e) => setAdmissionReference(e.target.value)}
                placeholder="e.g. ADM-DEMO-025"
                className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
              />
            </div>

            <div>
              <label htmlFor="coord" className="block text-xs font-medium text-[#192F36] mb-1">
                Assigned coordinator *
              </label>
              <input
                id="coord"
                type="text"
                value={assignedCoordinator}
                onChange={(e) => setAssignedCoordinator(e.target.value)}
                className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
              />
            </div>
          </div>

          <div className="rounded-xl border border-[#CFE5DF] bg-[#F0F8F5] px-4 py-3 text-xs text-[#0F625F]">
            <strong>Initial checklist template:</strong> Standard inpatient administrative readiness
            — 6 active requirements attached automatically.
          </div>

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <span className="text-xs text-[#73858A]">
              Creation records an audit event and opens the new case detail page.
            </span>
            <div className="flex items-center gap-2">
              <Link
                href="/app/cases"
                className="min-h-[44px] inline-flex items-center rounded-xl border border-[#E3ECE9] bg-white px-4 text-sm font-medium text-[#192F36] hover:bg-[#F4F7F6]"
              >
                Cancel
              </Link>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] rounded-xl bg-[#147D78] hover:bg-[#0F625F] px-5 text-sm font-semibold text-white disabled:opacity-60"
              >
                {submitting ? "Creating..." : "Create case"}
              </button>
            </div>
          </div>
        </form>
      </Card>
    </div>
  );
}
