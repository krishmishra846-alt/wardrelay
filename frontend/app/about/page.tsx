import React from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Compass, ShieldCheck } from "lucide-react";
import { PublicShell } from "@/components/public/public-shell";

export default function AboutPage() {
  return (
    <PublicShell>
      <section className="border-b border-[#E3ECE9] bg-white">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
          <div className="max-w-3xl">
            <span className="inline-flex rounded-full bg-[#E7F4F0] px-3 py-1 text-xs font-medium text-[#105F5B]">
              About WardRelay AI
            </span>
            <h1 className="mt-4 text-3xl font-semibold tracking-tight text-[#192F36] sm:text-4xl">
              Focused administrative coordination for hospital discharge readiness
            </h1>
            <p className="mt-3 text-base leading-relaxed text-[#718389]">
              Hospital discharge delays often stem from fragmented administrative handoffs across
              nursing, pharmacy, billing, and ward coordination rather than clinical uncertainty
              alone. WardRelay AI was built to make those administrative dependencies visible,
              verifiable, and auditable.
            </p>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid gap-6 md:grid-cols-3">
          <div className="rounded-2xl border border-[#E3ECE9] bg-white p-6">
            <Compass className="h-5 w-5 text-[#147D78]" />
            <h2 className="mt-3 text-base font-semibold text-[#192F36]">
              Why administrative readiness matters
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#718389]">
              Missing signatures, unconfirmed pharmacy returns, or pending billing settlements stall
              discharge packets at the last mile. Centralizing document evidence and department
              tasks surfaces blockers early.
            </p>
          </div>

          <div className="rounded-2xl border border-[#E3ECE9] bg-white p-6">
            <CheckCircle2 className="h-5 w-5 text-[#147D78]" />
            <h2 className="mt-3 text-base font-semibold text-[#192F36]">
              Human-in-the-loop by design
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#718389]">
              AI extracts metadata and points to page-level evidence, while deterministic rules and
              hospital staff remain responsible for every confirmation and final review
              acknowledgment.
            </p>
          </div>

          <div className="rounded-2xl border border-[#E3ECE9] bg-white p-6">
            <ShieldCheck className="h-5 w-5 text-[#147D78]" />
            <h2 className="mt-3 text-base font-semibold text-[#192F36]">
              Prototype transparency
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#718389]">
              WardRelay AI is currently a hackathon/evaluation prototype designed for synthetic and
              authorized test workflows. Real hospital deployments require formal institutional
              review and configuration.
            </p>
          </div>
        </div>

        <div className="mt-10 flex flex-wrap items-center gap-3">
          <Link
            href="/judge-demo"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#147D78] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#105F5B]"
          >
            <span>Explore Interactive Demo</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
          <Link
            href="/contact"
            className="inline-flex min-h-[44px] items-center rounded-xl border border-[#E3ECE9] bg-white px-5 py-2.5 text-sm font-medium text-[#192F36] hover:bg-[#F0F8F5]"
          >
            Contact the Team
          </Link>
        </div>
      </section>
    </PublicShell>
  );
}
