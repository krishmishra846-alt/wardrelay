"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Compass, X } from "lucide-react";
import { useRole } from "@/components/providers/role-provider";

const TOUR_STEPS = [
  {
    title: "Step 1 — Dashboard Overview",
    body: "WardRelay summarizes hospital administrative discharge readiness: Active Cases, Blocked Cases, Ready for Human Review, and Overdue Tasks.",
    route: "/app/dashboard",
  },
  {
    title: "Step 2 — Open a Blocked Case",
    body: "Inspect WR-DEMO-001 (Aarav Mehta) to see outstanding administrative blockers and department owners.",
    route: "/app/cases/WR-DEMO-001",
  },
  {
    title: "Step 3 — Review Documents",
    body: "View the synthetic document pack, upload PDFs/images, or open extraction evidence.",
    route: "/app/cases/WR-DEMO-001/documents",
  },
  {
    title: "Step 4 — Confirm Extracted Information",
    body: "AI extraction never completes a checklist item on its own. Staff review confidence scores and snippets before confirming.",
    route: "/app/cases/WR-DEMO-001/documents",
  },
  {
    title: "Step 5 — Switch to Department Role",
    body: "Use the top-right Demo Role Switcher to switch to Nurse or Billing so you can complete department-owned tasks.",
    route: "/app/tasks",
  },
  {
    title: "Step 6 — Complete Outstanding Tasks",
    body: "Move Nursing and Billing tasks to Done. Unauthorized roles are rejected by the backend with 403.",
    route: "/app/tasks",
  },
  {
    title: "Step 7 — Recheck Readiness",
    body: "When every active rule is human-confirmed, the deterministic engine moves the case to Ready for Human Review.",
    route: "/app/cases/WR-DEMO-001/readiness",
  },
  {
    title: "Step 8 — Human Review Queue",
    body: "Switch to Clinician to acknowledge administrative review or return a packet with a required follow-up reason.",
    route: "/app/approvals",
  },
  {
    title: "Step 9 — Audit Log & Analytics",
    body: "Every action is recorded in the append-only Audit Log and reflected dynamically in Operations Analytics.",
    route: "/app/audit",
  },
];

export function GuidedTour() {
  const router = useRouter();
  const { tourOpen, setTourOpen } = useRole();
  const [stepIdx, setStepIdx] = useState(0);

  if (!tourOpen) return null;

  const current = TOUR_STEPS[stepIdx];

  const goToStep = (nextIdx: number) => {
    setStepIdx(nextIdx);
    router.push(TOUR_STEPS[nextIdx].route);
  };

  return (
    <div
      role="dialog"
      aria-label="Judge Demo Guided Tour"
      className="fixed bottom-20 lg:bottom-6 left-4 sm:left-auto sm:right-6 z-40 w-[calc(100%-2rem)] sm:w-96 rounded-2xl border border-[#CFE5DF] bg-white shadow-xl p-4 animate-stagger-in"
    >
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E3ECE9]">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#105F5B]">
          <Compass className="h-4 w-4 text-[#147D78]" />
          <span>
            Guided Tour ({stepIdx + 1}/{TOUR_STEPS.length})
          </span>
        </div>
        <button
          type="button"
          onClick={() => setTourOpen(false)}
          aria-label="Exit guided tour"
          className="text-[#718389] hover:text-[#192F36] p-1"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3">
        <h3 className="text-sm font-semibold text-[#192F36]">{current.title}</h3>
        <p className="mt-1 text-xs text-[#718389] leading-relaxed">{current.body}</p>
      </div>

      <div className="mt-4 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setTourOpen(false)}
          className="text-xs font-medium text-[#718389] hover:text-[#192F36]"
        >
          Skip
        </button>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={stepIdx === 0}
            onClick={() => goToStep(stepIdx - 1)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E3ECE9] px-2.5 py-1.5 text-xs font-medium disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span>Previous</span>
          </button>
          {stepIdx < TOUR_STEPS.length - 1 ? (
            <button
              type="button"
              onClick={() => goToStep(stepIdx + 1)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#147D78] hover:bg-[#105F5B] px-3 py-1.5 text-xs font-semibold text-white"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setTourOpen(false)}
              className="rounded-lg bg-[#147D78] hover:bg-[#105F5B] px-3 py-1.5 text-xs font-semibold text-white"
            >
              Finish
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
