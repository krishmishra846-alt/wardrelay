"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Mail, Plus, RefreshCw } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { useRole } from "@/components/providers/role-provider";
import { HmsBadge, HmsCard } from "@/components/hms/hms-ui";
import type { HmsPatient } from "@/types/hms";
import type { GmailStatus } from "@/types/wardrelay";

interface ActivationEmailResult {
  patient_id: string;
  uhid: string;
  masked_email: string;
  status: string;
  gmail_message_id?: string | null;
  sender_email?: string | null;
  error_message?: string | null;
  sent_at?: string | null;
  can_retry?: boolean;
}

interface RegisterPatientResponse extends HmsPatient {
  activation_email?: ActivationEmailResult;
}

export function PatientRegistrationPanel({
  patients,
  onChanged,
}: {
  patients: HmsPatient[];
  onChanged: () => void;
}) {
  const { role, toast } = useRole();
  const [gmailStatus, setGmailStatus] = useState<GmailStatus | null>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [gender, setGender] = useState("");
  const [dob, setDob] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{
    name: string;
    uhid: string;
    emailResult: ActivationEmailResult;
  } | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  useEffect(() => {
    if (role !== "administrator" && role !== "ward_coordinator") return;
    let active = true;
    const t = setTimeout(() => {
      apiFetch<GmailStatus>("/api/v1/integrations/gmail/status")
        .then((s) => {
          if (active) setGmailStatus(s);
        })
        .catch(() => {});
    }, 0);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [role]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setLastResult(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<RegisterPatientResponse>("/api/v1/hms/patients", {
        method: "POST",
        body: JSON.stringify({
          display_name: fullName.trim(),
          email: email.trim(),
          phone: phone.trim() || undefined,
          gender: gender || undefined,
          date_of_birth: dob || undefined,
        }),
      });
      if (res.activation_email) {
        setLastResult({
          name: res.synthetic_display_name,
          uhid: res.activation_email.uhid,
          emailResult: res.activation_email,
        });
        if (res.activation_email.status === "SENT") {
          toast(
            `Patient registered (${res.activation_email.uhid}). Activation email sent to ${res.activation_email.masked_email}.`,
            "success"
          );
        } else {
          toast(
            `Patient created (${res.activation_email.uhid}), but activation email was not sent.`,
            "info"
          );
        }
      } else {
        toast("Patient registered successfully.", "success");
      }
      setFullName("");
      setEmail("");
      setPhone("");
      setGender("");
      setDob("");
      onChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not register patient.";
      setFormError(msg);
      toast(msg, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryEmail = async (patientId: string, patientName: string) => {
    setRetryingId(patientId);
    try {
      const res = await apiFetch<ActivationEmailResult>(
        `/api/v1/hms/patients/${patientId}/retry-email`,
        { method: "POST" }
      );
      setLastResult({ name: patientName, uhid: res.uhid, emailResult: res });
      toast(
        res.status === "SENT"
          ? `Verification email sent to ${res.masked_email} (${res.uhid}).`
          : res.error_message || `Email status: ${res.status}`,
        res.status === "SENT" ? "success" : "error"
      );
      onChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not retry patient email.", "error");
    } finally {
      setRetryingId(null);
    }
  };

  const gmailDisconnected = gmailStatus && !gmailStatus.connected;

  return (
    <div className="space-y-5">
      {gmailDisconnected && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              Hospital Gmail is not connected. Patients can still be registered with an automatic UHID, but activation emails cannot be sent until Gmail is connected.
            </span>
          </div>
          {role === "administrator" && (
            <Link
              href="/admin/settings?tab=team"
              className="rounded-lg border border-amber-300 bg-white px-3 py-1 font-semibold text-amber-900 hover:bg-amber-100"
            >
              Connect Gmail
            </Link>
          )}
        </div>
      )}

      {lastResult && (
        <div
          className={`rounded-2xl border px-4 py-3.5 text-xs flex flex-wrap items-center justify-between gap-3 ${
            lastResult.emailResult.status === "SENT"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-amber-200 bg-amber-50 text-amber-900"
          }`}
        >
          <div className="flex items-start gap-2.5">
            {lastResult.emailResult.status === "SENT" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-700" />
            ) : (
              <Mail className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
            )}
            <div>
              <div className="font-semibold">
                {lastResult.emailResult.status === "SENT"
                  ? `Patient Registered — Activation Email SENT (${lastResult.uhid})`
                  : `PATIENT CREATED — EMAIL NOT SENT (${lastResult.uhid})`}
              </div>
              <div className="mt-0.5">
                {lastResult.emailResult.status === "SENT"
                  ? `${lastResult.name}'s UHID and single-use 8-digit verification code were emailed to ${lastResult.emailResult.masked_email}. No code is displayed here for privacy.`
                  : `${lastResult.emailResult.error_message || "Email delivery failed."} The patient record and UHID are preserved.`}
              </div>
            </div>
          </div>
          {lastResult.emailResult.status !== "SENT" && (
            <button
              type="button"
              disabled={retryingId === lastResult.emailResult.patient_id}
              onClick={() => void handleRetryEmail(lastResult.emailResult.patient_id, lastResult.name)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 px-3 py-1.5 font-semibold text-white disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry Email</span>
            </button>
          )}
        </div>
      )}

      <HmsCard title="Register Patient" subtitle="UHID and a secure 8-digit one-time activation code are generated automatically and emailed to the patient." className="p-5">
        {formError && (
          <div role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            {formError}
          </div>
        )}
        <form onSubmit={handleRegister} className="grid gap-3 md:grid-cols-6">
          <div className="md:col-span-2">
            <label className="block text-[11px] font-medium text-[#52666C] mb-1">Full Name *</label>
            <input
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Patient full name"
              className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[11px] font-medium text-[#52666C] mb-1">Patient Email Address *</label>
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="patient@gmail.com"
              className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#52666C] mb-1">Phone (optional)</label>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98..."
              className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#52666C] mb-1">Gender (optional)</label>
            <select
              value={gender}
              onChange={(e) => setGender(e.target.value)}
              className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm bg-white"
            >
              <option value="">Select</option>
              <option value="Female">Female</option>
              <option value="Male">Male</option>
              <option value="Other">Other</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#52666C] mb-1">Date of Birth</label>
            <input
              type="date"
              value={dob}
              onChange={(e) => setDob(e.target.value)}
              className="w-full rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm"
            />
          </div>
          <div className="md:col-span-5 flex items-end justify-between flex-wrap gap-2">
            <p className="text-[11px] text-[#718389]">
              Activation email contains only hospital name, UHID, and single-use code (no clinical data or passwords).
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white px-5 py-2.5 text-sm font-semibold disabled:opacity-60"
            >
              <Plus className="h-4 w-4" />
              <span>{submitting ? "Registering & Emailing..." : "Register & Send Code"}</span>
            </button>
          </div>
        </form>
      </HmsCard>

      <HmsCard title={`Patients (${patients.length})`}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#F4F7F6] border-b border-[#E3ECE9] text-[11px] uppercase text-[#718389]">
              <tr>
                <th className="py-3 px-4">Name</th>
                <th className="py-3 px-4">Email</th>
                <th className="py-3 px-4">UHID</th>
                <th className="py-3 px-4">Portal Status</th>
                <th className="py-3 px-4">Activation Email</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E3ECE9]">
              {patients.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 px-4 text-center text-xs text-[#718389]">
                    No patients registered yet.
                  </td>
                </tr>
              ) : (
                patients.map((p) => {
                  const emailStatus = p.activation_email_status || "NONE";
                  return (
                    <tr key={p.id}>
                      <td className="py-3 px-4 font-medium text-[#192F36]">{p.synthetic_display_name}</td>
                      <td className="py-3 px-4 text-xs text-[#52666C]">{p.masked_email || p.email || "—"}</td>
                      <td className="py-3 px-4 font-mono text-xs text-[#718389]">{p.uhid || p.synthetic_patient_code}</td>
                      <td className="py-3 px-4">
                        <HmsBadge status={p.linked_user_id ? "ACTIVE" : "PENDING"} />
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
                            emailStatus === "SENT"
                              ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                              : emailStatus === "NONE"
                              ? "bg-slate-100 text-slate-600 border border-slate-200"
                              : "bg-amber-50 text-amber-800 border border-amber-200"
                          }`}
                        >
                          {emailStatus === "NONE" ? "NOT SENT" : emailStatus}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        {p.linked_user_id ? (
                          <span className="text-[11px] text-emerald-700 font-medium">Linked</span>
                        ) : p.email ? (
                          <button
                            type="button"
                            disabled={retryingId === p.id}
                            onClick={() => void handleRetryEmail(p.id, p.synthetic_display_name)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E3ECE9] px-3 py-1 text-xs font-medium hover:bg-[#F0F8F5] disabled:opacity-50"
                          >
                            <Mail className="h-3 w-3" />
                            <span>{emailStatus === "SENT" ? "Resend Code" : "Retry Email"}</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-[#718389]">No email</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </HmsCard>
    </div>
  );
}
