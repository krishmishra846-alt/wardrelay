import React from "react";
import Link from "next/link";
import { Database, KeyRound, Lock, Server, ShieldAlert, ShieldCheck } from "lucide-react";
import { PublicShell } from "@/components/public/public-shell";

const SAFEGUARDS = [
  {
    icon: KeyRound,
    title: "Server-verified authentication & RBAC",
    description:
      "Real workspaces authenticate via Supabase Auth with server-side JWT verification and hospital membership lookups. Browser-supplied roles or hospital IDs are never trusted.",
  },
  {
    icon: Database,
    title: "Tenant isolation & Row Level Security",
    description:
      "Hospital cases, documents, checklist rules, tasks, and audit logs are partitioned by hospital_id with PostgreSQL Row Level Security policies and server-side scoping.",
  },
  {
    icon: Lock,
    title: "Private document storage & Judge Demo separation",
    description:
      "Uploaded documents are stored in a private case-documents bucket with signed server-side access. Interactive Judge Demo sessions run in isolated per-session demo workspaces via HttpOnly cookies.",
  },
  {
    icon: Server,
    title: "Server-side AI keys & structured validation",
    description:
      "Gemini credentials remain strictly on the FastAPI backend. AI responses undergo strict Pydantic schema validation and never bypass deterministic rules or human confirmation.",
  },
];

export default function SecurityPage() {
  return (
    <PublicShell>
      <section className="border-b border-[#E3ECE9] bg-white">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E7F4F0] px-3 py-1 text-xs font-medium text-[#105F5B]">
              <ShieldCheck className="h-3.5 w-3.5" />
              Security &amp; Clinical Boundaries
            </span>
            <h1 className="mt-4 text-3xl font-semibold tracking-tight text-[#192F36] sm:text-4xl">
              Architecture designed for tenant isolation and human accountability
            </h1>
            <p className="mt-3 text-base leading-relaxed text-[#718389]">
              WardRelay AI enforces strict separation between real hospital workspaces and
              synthetic Judge Demo sessions, while keeping clinical decisions outside AI scope.
            </p>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid gap-6 md:grid-cols-2">
          {SAFEGUARDS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-2xl border border-[#E3ECE9] bg-white p-6 shadow-xs"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E7F4F0] text-[#147D78]">
                  <Icon className="h-5 w-5" />
                </div>
                <h2 className="mt-4 text-base font-semibold text-[#192F36]">{item.title}</h2>
                <p className="mt-2 text-sm leading-relaxed text-[#718389]">{item.description}</p>
              </div>
            );
          })}
        </div>

        <div className="mt-8 rounded-2xl border border-amber-200 bg-amber-50/70 p-6">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" />
            <div>
              <h2 className="text-base font-semibold text-[#192F36]">
                Clinical &amp; Regulatory Status Disclosure
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[#192F36]/80">
                WardRelay AI is a software coordination prototype and is not a certified medical
                device. It does not diagnose, prescribe, assess clinical risk, recommend
                treatment, or authorize patient discharge. Production hospital adoption requires
                local institutional security, privacy, and compliance review.
              </p>
              <div className="mt-4 flex flex-wrap gap-3 text-xs font-medium">
                <Link href="/privacy" className="text-[#105F5B] underline underline-offset-4">
                  Privacy Policy (Draft)
                </Link>
                <Link href="/terms" className="text-[#105F5B] underline underline-offset-4">
                  Terms of Use (Draft)
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>
    </PublicShell>
  );
}
