"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CheckCircle2, FileSearch, ShieldCheck, Users } from "lucide-react";
import { useRole } from "@/components/providers/role-provider";
import { apiFetch, setDemoToken } from "@/lib/api/client";

export default function JudgeDemoPage() {
  const router = useRouter();
  const { refreshSession, toast } = useRole();
  const [launching, setLaunching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleLaunch = async () => {
    setErrorMsg(null);
    setLaunching(true);
    try {
      const res = await apiFetch<{
        session_id: string;
        hospital_name: string;
        demo_token: string;
      }>("/api/v1/judge-demo/sessions", { method: "POST", timeoutMs: 45000 });
      setDemoToken(res.demo_token);
      await refreshSession();
      toast("Isolated Judge Demo workspace initialized.", "success");
      router.push("/app/dashboard");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not launch demo session.";
      setErrorMsg(msg);
      toast(msg, "error");
    } finally {
      setLaunching(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7F6] flex flex-col justify-between p-4 sm:p-8">
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#147D78] text-white font-bold">
            W
          </span>
          <div>
            <div className="text-sm font-semibold text-[#192F36]">WardRelay AI</div>
            <div className="text-[11px] text-[#718389]">Interactive Judge Demo</div>
          </div>
        </div>
        <Link
          href="/login"
          className="rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-4 py-2 text-xs font-semibold text-[#192F36]"
        >
          Real Hospital Sign In
        </Link>
      </header>

      <main className="max-w-4xl w-full mx-auto my-10">
        <div className="rounded-3xl border border-[#E3ECE9] bg-white p-8 sm:p-12 shadow-[0_20px_50px_rgba(15,98,95,0.06)]">
          <div className="inline-flex items-center gap-2 rounded-full bg-[#E7F4F0] px-3 py-1 text-xs font-semibold text-[#105F5B] mb-5">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>ISOLATED SYNTHETIC SANDBOX</span>
          </div>

          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-[#192F36]">
            Explore WardRelay AI
          </h1>
          <p className="mt-3 text-base text-[#718389] max-w-2xl leading-relaxed">
            Experience how hospitals can coordinate discharge readiness, documents, departmental
            tasks and human review through one intelligent workspace.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-4">
            <button
              type="button"
              disabled={launching}
              onClick={handleLaunch}
              className="inline-flex items-center gap-2 rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-6 py-3.5 text-sm font-semibold text-white shadow-xs transition-all active:scale-[0.99] disabled:opacity-60"
            >
              <span>{launching ? "Provisioning isolated workspace..." : "Launch Interactive Demo"}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <span className="text-xs text-[#718389]">
              No registration required. Every record is synthetic and isolated.
            </span>
          </div>

          {errorMsg && (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              {errorMsg}
            </div>
          )}

          <div className="mt-10 pt-8 border-t border-[#E3ECE9] grid grid-cols-1 sm:grid-cols-3 gap-5">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#192F36]">
                <FileSearch className="h-4 w-4 text-[#147D78]" />
                <span>Source-Backed Extraction</span>
              </div>
              <p className="text-xs text-[#718389]">
                Upload synthetic PDFs, inspect page snippets, and require human confirmation.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#192F36]">
                <Users className="h-4 w-4 text-[#147D78]" />
                <span>6-Role Coordination</span>
              </div>
              <p className="text-xs text-[#718389]">
                Switch between Admin, Coordinator, Nurse, Pharmacy, Billing, and Clinician.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#192F36]">
                <CheckCircle2 className="h-4 w-4 text-[#147D78]" />
                <span>Per-Session Isolation</span>
              </div>
              <p className="text-xs text-[#718389]">
                Your session gets its own private workspace with 12-hour expiry and one-click reset.
              </p>
            </div>
          </div>
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto text-center text-xs text-[#718389]">
        DEMO DATA — NOT FOR CLINICAL USE. Separate from real hospital workspaces.
      </footer>
    </div>
  );
}
