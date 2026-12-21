import React from "react";
import { PublicShell } from "@/components/public/public-shell";

export default function TermsPage() {
  return (
    <PublicShell>
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="rounded-2xl border border-[#E3ECE9] bg-white p-6 sm:p-10">
          <div className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
            DRAFT — REVIEW REQUIRED BEFORE PRODUCTION LEGAL RELIANCE
          </div>

          <h1 className="mt-4 text-2xl font-semibold text-[#192F36] sm:text-3xl">
            Terms of Use
          </h1>
          <p className="mt-2 text-sm text-[#718389]">
            Governs evaluation and prototype use of WardRelay AI.
          </p>

          <div className="mt-6 space-y-6 text-sm leading-relaxed text-[#192F36]">
            <section>
              <h2 className="text-base font-semibold">1. Administrative Prototype Only</h2>
              <p className="mt-1.5 text-[#718389]">
                WardRelay AI is provided as an administrative workflow coordination prototype. It
                does not provide medical advice, clinical diagnosis, prescribing, risk scoring,
                or discharge authorization.
              </p>
            </section>

            <section>
              <h2 className="text-base font-semibold">2. Human Accountability</h2>
              <p className="mt-1.5 text-[#718389]">
                Hospital staff and authorized clinicians retain full responsibility for verifying
                extracted metadata, confirming checklist requirements, and acknowledging discharge
                readiness packets.
              </p>
            </section>

            <section>
              <h2 className="text-base font-semibold">3. Acceptable Use</h2>
              <p className="mt-1.5 text-[#718389]">
                Users agree not to upload real patient records into the public Judge Demo, attempt
                to access workspaces belonging to other organizations or demo sessions, or abuse
                public API endpoints.
              </p>
            </section>
          </div>
        </div>
      </div>
    </PublicShell>
  );
}
