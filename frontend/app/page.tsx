import React from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  FileSearch,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import { PublicShell } from "@/components/public/public-shell";

const CAPABILITIES = [
  {
    icon: FileSearch,
    title: "Evidence-Backed Document Intelligence",
    description:
      "Classify discharge summaries, nursing, pharmacy, and billing clearances, and extract administrative metadata with page numbers and exact source snippets.",
  },
  {
    icon: Users,
    title: "Department Task Coordination",
    description:
      "Deterministic hospital-configured checklist rules surface unmet administrative requirements and route tasks directly to Nursing, Pharmacy, Billing, or Coordination.",
  },
  {
    icon: UserCheck,
    title: "Accountable Human Review",
    description:
      "AI never completes a rule or approves discharge. Cases reach Ready for Human Review only after staff confirmation, with full audit trail for clinician acknowledgment.",
  },
];

const WORKFLOW_STEPS = [
  { step: "01", title: "Upload Document Pack", detail: "PDF or image clearances enter the case packet." },
  { step: "02", title: "AI Extraction + Evidence", detail: "Fields extracted with page numbers and snippets." },
  { step: "03", title: "Staff Verification", detail: "Coordinators confirm or correct extracted fields." },
  { step: "04", title: "Deterministic Rules", detail: "Hospital rules flag missing clearances and tasks." },
  { step: "05", title: "Human Review", detail: "Clinician acknowledges or returns the packet." },
];

export default function HomePage() {
  return (
    <PublicShell>
      {/* Hero */}
      <section className="border-b border-[#E3ECE9] bg-white">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
          <div className="grid items-center gap-12 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#CBE4DC] bg-[#E7F4F0] px-3 py-1 text-xs font-medium text-[#105F5B]">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Administrative Discharge-Readiness Coordination</span>
              </div>

              <h1 className="mt-5 text-3xl font-semibold tracking-tight text-[#192F36] sm:text-4xl lg:text-[42px] lg:leading-[1.15]">
                Turn discharge paperwork into a verified, department-owned workflow.
              </h1>

              <p className="mt-4 text-base leading-relaxed text-[#718389] sm:text-lg">
                WardRelay AI helps hospital teams classify administrative clearances, verify
                extracted fields against source evidence, track department tasks, and prepare a
                complete packet for human review.
              </p>

              <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
                <Link
                  href="/judge-demo"
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#147D78] px-6 py-3 text-sm font-medium text-white shadow-sm transition-all hover:bg-[#105F5B]"
                >
                  <span>Launch Interactive Demo</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/how-it-works"
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#E3ECE9] bg-white px-6 py-3 text-sm font-medium text-[#192F36] transition-colors hover:bg-[#F0F8F5]"
                >
                  <span>See How It Works</span>
                </Link>
              </div>

              <p className="mt-4 text-xs text-[#718389]">
                Interactive Demo runs in an isolated synthetic sandbox — no registration required.
              </p>
            </div>

            {/* Explanatory product preview card (accurate representation of WardRelay states) */}
            <div className="lg:col-span-6">
              <div className="rounded-2xl border border-[#E3ECE9] bg-[#F4F7F6] p-4 shadow-sm sm:p-6">
                <div className="flex items-center justify-between border-b border-[#E3ECE9] pb-3">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wider text-[#718389]">
                      Explanatory Workflow Preview
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-[#192F36]">
                      Case Packet &amp; Readiness Gate
                    </p>
                  </div>
                  <span className="rounded-full bg-[#E7F4F0] px-2.5 py-1 text-xs font-medium text-[#105F5B]">
                    Human-Verified
                  </span>
                </div>

                <div className="mt-4 space-y-3">
                  <div className="rounded-xl border border-[#E3ECE9] bg-white p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#192F36]">
                        1. Extracted Field • Discharge Summary Date
                      </span>
                      <span className="rounded-full bg-[#E7F4F0] px-2 py-0.5 text-[11px] font-medium text-[#105F5B]">
                        Page 1 Evidence
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-[#718389]">
                      Source snippet verified by Ward Coordinator before rule confirmation.
                    </p>
                  </div>

                  <div className="rounded-xl border border-[#E3ECE9] bg-white p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#192F36]">
                        2. Department Tasks • Nursing, Pharmacy, Billing
                      </span>
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                        Deterministic Rules
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
                      <div className="rounded-lg bg-[#F4F7F6] px-2.5 py-1.5 text-[#192F36]">
                        Nursing: Confirmed
                      </div>
                      <div className="rounded-lg bg-[#F4F7F6] px-2.5 py-1.5 text-[#192F36]">
                        Pharmacy: In Progress
                      </div>
                      <div className="rounded-lg bg-[#F4F7F6] px-2.5 py-1.5 text-[#192F36]">
                        Billing: To Do
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#E3ECE9] bg-white p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#192F36]">
                        3. Clinician Review Queue
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#E7F4F0] px-2 py-0.5 text-[11px] font-medium text-[#105F5B]">
                        <CheckCircle2 className="h-3 w-3" />
                        Ready for Human Review
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#718389]">
                      Authorized clinician acknowledges packet or returns it for follow-up.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Three Capabilities */}
      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-semibold tracking-tight text-[#192F36]">
            Built for administrative clarity across hospital departments
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#718389]">
            WardRelay bridges document intake, rule evaluation, and human review without acting
            as a clinical decision-maker.
          </p>
        </div>

        <div className="mt-8 grid gap-6 md:grid-cols-3">
          {CAPABILITIES.map((cap) => {
            const Icon = cap.icon;
            return (
              <div
                key={cap.title}
                className="rounded-2xl border border-[#E3ECE9] bg-white p-6 shadow-xs transition-all hover:border-[#CBE4DC]"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E7F4F0] text-[#147D78]">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-base font-semibold text-[#192F36]">{cap.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#718389]">{cap.description}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Workflow Strip */}
      <section className="border-y border-[#E3ECE9] bg-white">
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <h2 className="text-xl font-semibold text-[#192F36]">
                End-to-end administrative workflow
              </h2>
              <p className="mt-1 text-sm text-[#718389]">
                Every step separates AI assistance from deterministic rules and human confirmation.
              </p>
            </div>
            <Link
              href="/product"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[#147D78] hover:text-[#105F5B]"
            >
              <span>Explore product capabilities</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {WORKFLOW_STEPS.map((item) => (
              <div
                key={item.step}
                className="rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] p-4"
              >
                <span className="text-xs font-semibold text-[#147D78]">Step {item.step}</span>
                <h3 className="mt-1 text-sm font-semibold text-[#192F36]">{item.title}</h3>
                <p className="mt-1 text-xs leading-relaxed text-[#718389]">{item.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Responsible AI Note */}
      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="flex flex-col items-start justify-between gap-6 rounded-2xl border border-[#CBE4DC] bg-[#E7F4F0] p-6 sm:flex-row sm:items-center sm:p-8">
          <div className="flex items-start gap-3.5">
            <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-[#105F5B]" />
            <div>
              <h2 className="text-base font-semibold text-[#192F36]">
                Responsible AI &amp; Clinical Boundary
              </h2>
              <p className="mt-1 max-w-2xl text-sm text-[#192F36]/80">
                WardRelay AI does not diagnose, prescribe, recommend treatment, assess clinical
                fitness, or autonomously approve discharge. Readiness depends on hospital-configured
                rules and explicit human confirmation.
              </p>
            </div>
          </div>
          <Link
            href="/security"
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-white px-4 py-2.5 text-sm font-medium text-[#105F5B] shadow-xs transition-colors hover:bg-[#F0F8F5]"
          >
            Read Security &amp; Governance
          </Link>
        </div>
      </section>
    </PublicShell>
  );
}
