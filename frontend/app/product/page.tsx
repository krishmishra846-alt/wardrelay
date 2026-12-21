import React from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  FileSearch,
  GitPullRequest,
  ShieldCheck,
  Users,
  XCircle,
} from "lucide-react";
import { PublicShell } from "@/components/public/public-shell";

const LAYERS = [
  {
    icon: FileSearch,
    title: "1. Document Intelligence",
    detail:
      "Classifies uploaded administrative PDFs and images into supported categories (Admission Record, Discharge Summary, Nursing Clearance, Pharmacy Clearance, Billing Clearance, Investigation Report, Other) and extracts structured fields.",
  },
  {
    icon: CheckCircle2,
    title: "2. Evidence Verification",
    detail:
      "Presents extracted values alongside source page numbers and exact text snippets so staff can confirm, correct, or flag missing or conflicting metadata.",
  },
  {
    icon: GitPullRequest,
    title: "3. Workflow Coordination",
    detail:
      "Evaluates hospital-configured deterministic checklist rules and converts missing or unconfirmed items into department-owned tasks with priorities and due dates.",
  },
  {
    icon: ClipboardCheck,
    title: "4. Human Review Packet",
    detail:
      "Advances a case to Ready for Human Review only after all active rules are human-confirmed, giving an authorized clinician a traceable packet to acknowledge or return.",
  },
];

const ROLES = [
  {
    role: "Hospital Administrator",
    scope: "Configures hospital profile, checklist rules, departments, and team invitations.",
  },
  {
    role: "Ward Coordinator",
    scope: "Creates cases, uploads document packs, verifies extracted metadata, and routes tasks.",
  },
  {
    role: "Nurse",
    scope: "Handles nursing clearance tasks and confirms nursing checklist requirements.",
  },
  {
    role: "Pharmacy Staff",
    scope: "Resolves pharmacy clearance tasks and verifies medication reconciliation paperwork.",
  },
  {
    role: "Billing Staff",
    scope: "Completes billing settlement tasks and confirms financial clearance paperwork.",
  },
  {
    role: "Authorized Clinician",
    scope: "Reviews complete packets in the Review Queue to acknowledge or return for follow-up.",
  },
];

export default function ProductPage() {
  return (
    <PublicShell>
      <section className="border-b border-[#E3ECE9] bg-white">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E7F4F0] px-3 py-1 text-xs font-medium text-[#105F5B]">
              Product Overview
            </span>
            <h1 className="mt-4 text-3xl font-semibold tracking-tight text-[#192F36] sm:text-4xl">
              Four connected layers for discharge-readiness coordination
            </h1>
            <p className="mt-3 text-base leading-relaxed text-[#718389]">
              WardRelay AI focuses exclusively on administrative discharge readiness. It connects
              document extraction, human verification, deterministic rules, and department tasks
              without replacing your hospital&apos;s EMR or acting as a clinical decision tool.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link
                href="/judge-demo"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#147D78] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#105F5B]"
              >
                <span>Launch Interactive Demo</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/how-it-works"
                className="inline-flex min-h-[44px] items-center rounded-xl border border-[#E3ECE9] bg-white px-5 py-2.5 text-sm font-medium text-[#192F36] hover:bg-[#F0F8F5]"
              >
                See Step-by-Step Workflow
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Four Product Layers */}
      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <h2 className="text-xl font-semibold text-[#192F36]">Core product layers</h2>
        <div className="mt-6 grid gap-6 md:grid-cols-2">
          {LAYERS.map((layer) => {
            const Icon = layer.icon;
            return (
              <div
                key={layer.title}
                className="rounded-2xl border border-[#E3ECE9] bg-white p-6 shadow-xs"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E7F4F0] text-[#147D78]">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-base font-semibold text-[#192F36]">{layer.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#718389]">{layer.detail}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Supported Roles */}
      <section className="border-y border-[#E3ECE9] bg-white">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <Users className="h-5 w-5 text-[#147D78]" />
            <h2 className="text-xl font-semibold text-[#192F36]">
              Role-based hospital coordination
            </h2>
          </div>
          <p className="mt-2 text-sm text-[#718389]">
            Server-side RBAC governs who can configure rules, confirm checklists, update
            departmental tasks, and acknowledge human review.
          </p>

          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {ROLES.map((item) => (
              <div
                key={item.role}
                className="rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] p-5"
              >
                <h3 className="text-sm font-semibold text-[#192F36]">{item.role}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#718389]">{item.scope}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Scope Clarity: What WardRelay is and is NOT */}
      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-[#CBE4DC] bg-white p-6">
            <div className="flex items-center gap-2 text-[#105F5B]">
              <ShieldCheck className="h-5 w-5" />
              <h2 className="text-base font-semibold">Included in WardRelay</h2>
            </div>
            <ul className="mt-4 space-y-2.5 text-sm text-[#192F36]">
              <li>• Administrative document classification &amp; structured extraction</li>
              <li>• Page-level evidence snippets &amp; human confirmation workflow</li>
              <li>• Configurable deterministic discharge-readiness rules</li>
              <li>• Department task board, personal work queue &amp; audit trail</li>
              <li>• Clinician packet review queue (Acknowledge or Return)</li>
            </ul>
          </div>

          <div className="rounded-2xl border border-[#E3ECE9] bg-white p-6">
            <div className="flex items-center gap-2 text-[#718389]">
              <XCircle className="h-5 w-5" />
              <h2 className="text-base font-semibold text-[#192F36]">
                Explicitly Out of Scope
              </h2>
            </div>
            <ul className="mt-4 space-y-2.5 text-sm text-[#718389]">
              <li>• Clinical diagnosis, prescribing, or treatment recommendations</li>
              <li>• Autonomous discharge authorization or medical fitness decisions</li>
              <li>• Full HIS, EMR, OPD scheduling, or bed-management systems</li>
              <li>• Laboratory Information System (LIS) or Pharmacy POS</li>
              <li>• Patient-facing portals or live clinical monitoring</li>
            </ul>
          </div>
        </div>
      </section>
    </PublicShell>
  );
}
