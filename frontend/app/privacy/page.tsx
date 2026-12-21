import React from "react";
import { PublicShell } from "@/components/public/public-shell";

export default function PrivacyPage() {
  return (
    <PublicShell>
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="rounded-2xl border border-[#E3ECE9] bg-white p-6 sm:p-10">
          <div className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
            DRAFT — REVIEW REQUIRED BEFORE PRODUCTION LEGAL RELIANCE
          </div>

          <h1 className="mt-4 text-2xl font-semibold text-[#192F36] sm:text-3xl">
            Privacy Policy
          </h1>
          <p className="mt-2 text-sm text-[#718389]">
            Applies to the WardRelay AI prototype and isolated Judge Demo environment.
          </p>

          <div className="mt-6 space-y-6 text-sm leading-relaxed text-[#192F36]">
            <section>
              <h2 className="text-base font-semibold">1. Scope &amp; Synthetic Data Notice</h2>
              <p className="mt-1.5 text-[#718389]">
                WardRelay AI is a hospital discharge-readiness coordination prototype. The
                Interactive Judge Demo uses synthetic records only. Users must not upload real
                patient identifiers or protected health information into the public demo.
              </p>
            </section>

            <section>
              <h2 className="text-base font-semibold">2. Information Processed</h2>
              <p className="mt-1.5 text-[#718389]">
                For registered workspaces, WardRelay stores account credentials via Supabase Auth,
                hospital workspace configuration, uploaded administrative documents in private
                storage, extracted metadata, task states, and audit logs scoped to your hospital
                workspace. For contact inquiries, submitted contact details are stored solely to
                respond to your request.
              </p>
            </section>

            <section>
              <h2 className="text-base font-semibold">3. Session Cookies &amp; Isolation</h2>
              <p className="mt-1.5 text-[#718389]">
                Authenticated sessions use Supabase SSR cookies. Interactive Judge Demo sessions
                issue an HttpOnly session cookie scoped to a single temporary synthetic workspace
                that expires automatically.
              </p>
            </section>

            <section>
              <h2 className="text-base font-semibold">4. AI Processing Boundary</h2>
              <p className="mt-1.5 text-[#718389]">
                Document text submitted for extraction is sent server-side to the configured Gemini
                model solely to classify administrative document types and extract structured
                administrative fields with page evidence.
              </p>
            </section>
          </div>
        </div>
      </div>
    </PublicShell>
  );
}
