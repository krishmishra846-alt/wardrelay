import React from "react";
import Link from "next/link";
import { ArrowRight, Bot, CheckSquare, FileUp, Scale, UserCheck } from "lucide-react";
import { PublicShell } from "@/components/public/public-shell";

const STEPS = [
  {
    number: "01",
    actor: "Human Staff",
    actorBadge: "bg-[#E7F4F0] text-[#105F5B]",
    icon: FileUp,
    title: "Upload an authorized document pack",
    description:
      "A ward coordinator creates or opens a case and uploads administrative PDFs or images (admission records, discharge summaries, nursing, pharmacy, or billing clearances). Files are hashed to warn on duplicates.",
  },
  {
    number: "02",
    actor: "AI Assistance",
    actorBadge: "bg-sky-50 text-sky-800",
    icon: Bot,
    title: "AI classifies and extracts structured fields",
    description:
      "Server-side Gemini structured extraction identifies the document category and administrative metadata alongside source page numbers and exact text snippets. Missing or unreadable data is flagged rather than guessed.",
  },
  {
    number: "03",
    actor: "Human Verification",
    actorBadge: "bg-[#E7F4F0] text-[#105F5B]",
    icon: CheckSquare,
    title: "Staff verify fields against source evidence",
    description:
      "Coordinators review extracted fields side-by-side with the document evidence, correct any discrepancies, and explicitly confirm values.",
  },
  {
    number: "04",
    actor: "Deterministic Rules",
    actorBadge: "bg-amber-50 text-amber-800",
    icon: Scale,
    title: "Hospital rules identify missing requirements",
    description:
      "A deterministic rule engine checks hospital-configured readiness rules. AI output alone never marks a requirement complete—unmet or unconfirmed rules remain blocked with clear explanations.",
  },
  {
    number: "05",
    actor: "Department Teams",
    actorBadge: "bg-[#E7F4F0] text-[#105F5B]",
    icon: CheckSquare,
    title: "Tasks route to Nursing, Pharmacy, Billing & Coordination",
    description:
      "Missing clearances become department-owned tasks with priorities, due times, and role-aware queues in My Work and Tasks.",
  },
  {
    number: "06",
    actor: "Deterministic Gate",
    actorBadge: "bg-amber-50 text-amber-800",
    icon: Scale,
    title: "Case advances to Ready for Human Review",
    description:
      "Only when every active checklist requirement is human-confirmed does the case transition to Ready for Human Review.",
  },
  {
    number: "07",
    actor: "Authorized Clinician",
    actorBadge: "bg-[#E7F4F0] text-[#105F5B]",
    icon: UserCheck,
    title: "Clinician acknowledges review or returns packet",
    description:
      "An authorized clinician inspects the evidence-backed packet in the Approvals queue and records Review Acknowledged or returns the case for administrative follow-up. Every action is logged in the audit trail.",
  },
];

export default function HowItWorksPage() {
  return (
    <PublicShell>
      <section className="border-b border-[#E3ECE9] bg-white">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
          <div className="max-w-3xl">
            <span className="inline-flex rounded-full bg-[#E7F4F0] px-3 py-1 text-xs font-medium text-[#105F5B]">
              How It Works
            </span>
            <h1 className="mt-4 text-3xl font-semibold tracking-tight text-[#192F36] sm:text-4xl">
              Where AI acts, where rules act, and where humans confirm
            </h1>
            <p className="mt-3 text-base leading-relaxed text-[#718389]">
              WardRelay separates AI extraction from deterministic readiness evaluation and human
              accountability at every step of the discharge packet lifecycle.
            </p>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="space-y-4">
          {STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <div
                key={step.number}
                className="flex flex-col gap-4 rounded-2xl border border-[#E3ECE9] bg-white p-6 shadow-xs sm:flex-row sm:items-start"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#E7F4F0] text-[#147D78]">
                  <Icon className="h-5 w-5" />
                </div>
                <div className="flex-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-xs font-semibold text-[#147D78]">
                      STEP {step.number}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${step.actorBadge}`}
                    >
                      {step.actor}
                    </span>
                  </div>
                  <h2 className="mt-1.5 text-base font-semibold text-[#192F36]">{step.title}</h2>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#718389]">
                    {step.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-4 rounded-2xl border border-[#E3ECE9] bg-white p-6 sm:flex-row sm:items-center">
          <div>
            <h3 className="text-base font-semibold text-[#192F36]">
              Walk through this flow in an isolated sandbox
            </h3>
            <p className="mt-1 text-sm text-[#718389]">
              Switch between Coordinator, Nurse, Pharmacy, Billing, and Clinician roles in the
              Interactive Judge Demo.
            </p>
          </div>
          <Link
            href="/judge-demo"
            className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl bg-[#147D78] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#105F5B]"
          >
            <span>Launch Interactive Demo</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>
    </PublicShell>
  );
}
