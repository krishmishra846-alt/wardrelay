"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, CheckCircle2, Mail, ShieldCheck, UserCheck } from "lucide-react";
import { useRole } from "@/components/providers/role-provider";
import { apiFetch } from "@/lib/api/client";
import type { InvitationItem } from "@/types/wardrelay";

export default function OnboardingPage() {
  const router = useRouter();
  const { refreshSession, signOut, toast } = useRole();

  const [step, setStep] = useState(1);
  const [invitations, setInvitations] = useState<InvitationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Step 1: Organization
  const [hospitalName, setHospitalName] = useState("");
  const [orgType, setOrgType] = useState("General Hospital");
  const [location, setLocation] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [timezone, setTimezone] = useState("Asia/Kolkata");

  // Step 2: Admin profile
  const [adminName, setAdminName] = useState("");
  const [designation, setDesignation] = useState("Hospital Administrator");
  const [contactPhone, setContactPhone] = useState("");

  // Step 3: Workspace setup
  const [useDefaultChecklist, setUseDefaultChecklist] = useState(true);

  useEffect(() => {
    apiFetch<{ email: string; name: string; onboarded: boolean }>("/api/v1/me")
      .then((me) => {
        if (me.onboarded) {
          router.replace("/app/dashboard");
          return;
        }
        setContactEmail(me.email);
        setAdminName(me.name);
        return apiFetch<InvitationItem[]>("/api/v1/invitations/pending");
      })
      .then((invs) => {
        if (invs) setInvitations(invs);
      })
      .catch(() => {});
  }, [router]);

  const handleAcceptInvitation = async (token: string) => {
    setLoading(true);
    try {
      await apiFetch(`/api/v1/invitations/${token}/accept`, { method: "POST" });
      await refreshSession();
      toast("Invitation accepted! Entering hospital workspace.", "success");
      router.push("/app/dashboard");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not accept invitation", "error");
    } finally {
      setLoading(false);
    }
  };

  const handleCompleteOnboarding = async () => {
    setErrorMsg(null);
    if (!hospitalName.trim() || !adminName.trim() || !contactEmail.trim()) {
      setErrorMsg("Hospital name, administrator name, and contact email are required.");
      return;
    }
    setLoading(true);
    try {
      await apiFetch("/api/v1/onboarding", {
        method: "POST",
        body: JSON.stringify({
          hospital_name: hospitalName.trim(),
          organization_type: orgType,
          location: location.trim(),
          contact_email: contactEmail.trim(),
          timezone,
          admin_full_name: adminName.trim(),
          designation: designation.trim(),
          contact_phone: contactPhone.trim(),
          use_default_checklist: useDefaultChecklist,
        }),
      });
      await refreshSession();
      toast("Hospital workspace created!", "success");
      router.push("/admin/dashboard");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Onboarding failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7F6] py-8 px-4 flex flex-col items-center justify-center">
      <div className="w-full max-w-2xl space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#147D78] text-white font-bold">
              W
            </span>
            <div>
              <div className="text-sm font-semibold text-[#192F36]">WardRelay Onboarding</div>
              <div className="text-xs text-[#718389]">Set up your hospital workspace</div>
            </div>
          </div>
          <button
            type="button"
            onClick={signOut}
            className="text-xs font-medium text-[#718389] hover:text-[#192F36]"
          >
            Sign out
          </button>
        </div>

        {/* Pending Invitations */}
        {invitations.length > 0 && (
          <div className="rounded-2xl border border-[#CFE5DF] bg-[#F0F8F5] p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#105F5B]">
              <Mail className="h-4 w-4" />
              <span>You have a pending hospital invitation</span>
            </div>
            {invitations.map((inv) => (
              <div
                key={inv.id}
                className="flex items-center justify-between gap-3 rounded-xl bg-white border border-[#E3ECE9] p-3.5"
              >
                <div className="text-xs">
                  <div className="font-semibold text-[#192F36]">
                    Invited as {inv.role.replace("_", " ")} ({inv.department})
                  </div>
                  <div className="text-[#718389]">Invited by {inv.invited_by_name}</div>
                </div>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleAcceptInvitation(inv.token)}
                  className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-3.5 py-2 text-xs font-semibold text-white"
                >
                  Accept & Join
                </button>
              </div>
            ))}
          </div>
        )}

        {/* 4-Step Wizard */}
        <div className="rounded-3xl border border-[#E3ECE9] bg-white p-6 sm:p-8 shadow-sm">
          {/* Progress indicator */}
          <div className="grid grid-cols-4 gap-2 mb-6">
            {[
              { n: 1, label: "Organization", icon: Building2 },
              { n: 2, label: "Admin Profile", icon: UserCheck },
              { n: 3, label: "Checklist", icon: ShieldCheck },
              { n: 4, label: "Finish", icon: CheckCircle2 },
            ].map((s) => {
              const Icon = s.icon;
              const active = step === s.n;
              const done = step > s.n;
              return (
                <div
                  key={s.n}
                  className={`rounded-xl border px-3 py-2 text-xs flex items-center gap-2 ${
                    active
                      ? "border-[#147D78] bg-[#E7F4F0] text-[#105F5B] font-semibold"
                      : done
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-[#E3ECE9] text-[#718389]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{s.label}</span>
                </div>
              );
            })}
          </div>

          {step === 1 && (
            <div className="space-y-4">
              <h1 className="text-lg font-semibold text-[#192F36]">Step 1 — Organization details</h1>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#192F36] mb-1">
                    Hospital / organization name *
                  </label>
                  <input
                    type="text"
                    value={hospitalName}
                    onChange={(e) => setHospitalName(e.target.value)}
                    placeholder="e.g. City Care General Hospital"
                    className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">
                    Organization type
                  </label>
                  <select
                    value={orgType}
                    onChange={(e) => setOrgType(e.target.value)}
                    className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3.5 py-2.5 text-sm"
                  >
                    <option value="General Hospital">General Hospital</option>
                    <option value="Specialty Clinic">Specialty Clinic</option>
                    <option value="Community Hospital">Community Hospital</option>
                    <option value="Nursing Home">Nursing Home</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">Location</label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="City, State"
                    className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">
                    Contact email *
                  </label>
                  <input
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">Time zone</label>
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="w-full rounded-xl border border-[#E3ECE9] bg-white px-3.5 py-2.5 text-sm"
                  >
                    <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                    <option value="UTC">UTC</option>
                    <option value="America/New_York">America/New_York (EST)</option>
                    <option value="Europe/London">Europe/London (GMT)</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => {
                    if (!hospitalName.trim() || !contactEmail.trim()) {
                      setErrorMsg("Hospital name and contact email are required.");
                      return;
                    }
                    setErrorMsg(null);
                    setStep(2);
                  }}
                  className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-5 py-2.5 text-sm font-semibold text-white"
                >
                  Continue
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <h1 className="text-lg font-semibold text-[#192F36]">
                Step 2 — Administrator profile
              </h1>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">
                    Full name *
                  </label>
                  <input
                    type="text"
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                    className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">
                    Designation
                  </label>
                  <input
                    type="text"
                    value={designation}
                    onChange={(e) => setDesignation(e.target.value)}
                    className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#192F36] mb-1">
                    Contact phone (optional)
                  </label>
                  <input
                    type="text"
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    placeholder="+91 ..."
                    className="w-full rounded-xl border border-[#E3ECE9] px-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>
              <div className="flex justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="rounded-xl border border-[#E3ECE9] px-4 py-2.5 text-sm font-medium"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-5 py-2.5 text-sm font-semibold text-white"
                >
                  Continue
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <h1 className="text-lg font-semibold text-[#192F36]">Step 3 — Workspace setup</h1>
              <div className="rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] p-4 space-y-2">
                <div className="text-xs font-semibold text-[#192F36]">
                  Default administrative departments
                </div>
                <p className="text-xs text-[#718389]">
                  Documents, Nursing, Pharmacy, Billing, Coordination, and Clinician will be
                  initialized for your hospital.
                </p>
              </div>
              <label className="flex items-start gap-2.5 rounded-xl border border-[#E3ECE9] p-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useDefaultChecklist}
                  onChange={(e) => setUseDefaultChecklist(e.target.checked)}
                  className="mt-0.5 rounded border-[#E3ECE9] text-[#147D78]"
                />
                <div className="text-xs">
                  <div className="font-semibold text-[#192F36]">
                    Initialize standard 6-rule inpatient discharge checklist template
                  </div>
                  <div className="text-[#718389] mt-0.5">
                    Includes Admission record, Discharge summary, Nursing clearance, Pharmacy
                    clearance, Billing settlement, and Coordinator packet check (editable anytime in
                    Settings).
                  </div>
                </div>
              </label>
              <div className="flex justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="rounded-xl border border-[#E3ECE9] px-4 py-2.5 text-sm font-medium"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => setStep(4)}
                  className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-5 py-2.5 text-sm font-semibold text-white"
                >
                  Review & Finish
                </button>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <h1 className="text-lg font-semibold text-[#192F36]">
                Step 4 — Confirm & launch workspace
              </h1>
              <div className="rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] p-4 text-xs space-y-1.5">
                <div>
                  <span className="text-[#718389]">Hospital:</span>{" "}
                  <strong>{hospitalName}</strong> ({orgType})
                </div>
                <div>
                  <span className="text-[#718389]">Administrator:</span>{" "}
                  <strong>{adminName}</strong> — {designation}
                </div>
                <div>
                  <span className="text-[#718389]">Initial state:</span> Fresh empty workspace (0
                  cases, 0 tasks, 0 documents)
                </div>
              </div>
              {errorMsg && (
                <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {errorMsg}
                </p>
              )}
              <div className="flex justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="rounded-xl border border-[#E3ECE9] px-4 py-2.5 text-sm font-medium"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleCompleteOnboarding}
                  className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                >
                  {loading ? "Creating workspace..." : "Create hospital workspace"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
