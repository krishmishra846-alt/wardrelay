"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileSearch,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { useRole } from "@/components/providers/role-provider";
import { API_BASE, ApiError, apiFetch, setDemoToken } from "@/lib/api/client";

type LaunchStage =
  | "idle"
  | "connecting"
  | "waking"
  | "checking_readiness"
  | "provisioning"
  | "ready"
  | "error";

const STAGE_COPY: Record<Exclude<LaunchStage, "idle" | "error">, string> = {
  connecting: "Connecting to WardRelay...",
  waking: "Waking up the application...",
  checking_readiness: "Checking secure demo availability...",
  provisioning: "Preparing your isolated workspace...",
  ready: "Ready to explore WardRelay.",
};

const STARTUP_WINDOW_MS = 120_000;

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `demo-${crypto.randomUUID()}`;
  }
  return `demo-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

async function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function probeHealth(
  path: "/health/live" | "/health/ready",
  parentSignal: AbortSignal,
  timeoutMs = 7000
): Promise<{ ok: boolean; status: number; detail?: string }> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onParentAbort = () => controller.abort();
  if (parentSignal.aborted) {
    clearTimeout(timer);
    throw new DOMException("Aborted", "AbortError");
  }
  parentSignal.addEventListener("abort", onParentAbort, { once: true });

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    const text = await res.text().catch(() => "");
    let detail: string | undefined;
    try {
      const parsed = JSON.parse(text);
      if (parsed?.dependencies?.supabase === "unavailable") {
        detail = "Database dependency is currently unavailable.";
      }
    } catch {
      // Render startup interstitial or 502/503 HTML is non-JSON
    }
    return { ok: res.ok, status: res.status, detail };
  } catch (err) {
    if (parentSignal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (timedOut || (err instanceof DOMException && err.name === "AbortError")) {
      return { ok: false, status: 408 };
    }
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener("abort", onParentAbort);
  }
}

export default function JudgeDemoPage() {
  const router = useRouter();
  const { refreshSession, toast } = useRole();

  const [stage, setStage] = useState<LaunchStage>("idle");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [attemptNote, setAttemptNote] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);
  const launchedStartedAtRef = useRef<number | null>(null);

  useEffect(() => {
    if (stage === "idle" || stage === "error" || stage === "ready") return;
    const interval = setInterval(() => {
      if (launchedStartedAtRef.current) {
        setElapsedSec(Math.floor((Date.now() - launchedStartedAtRef.current) / 1000));
      }
    }, 500);
    return () => clearInterval(interval);
  }, [stage]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleCancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    idempotencyKeyRef.current = null;
    launchedStartedAtRef.current = null;
    setElapsedSec(0);
    setAttemptNote(null);
    setErrorMsg(null);
    setStage("idle");
  };

  const handleLaunch = async (isRetry = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (!isRetry || !idempotencyKeyRef.current) {
      idempotencyKeyRef.current = generateIdempotencyKey();
    }

    const startedAt = Date.now();
    launchedStartedAtRef.current = startedAt;
    setElapsedSec(0);
    setErrorMsg(null);
    setAttemptNote(null);
    setStage("connecting");

    try {
      // 1. Lightweight liveness probe + exponential backoff wake-up if asleep
      let live = await probeHealth("/health/live", controller.signal, 6000);
      let backoffMs = 1500;

      while (!live.ok) {
        const elapsed = Date.now() - startedAt;
        if (elapsed >= STARTUP_WINDOW_MS) {
          throw new Error(
            "Backend wake-up timed out after 120 seconds. Render may still be starting — click Retry to continue."
          );
        }
        setStage("waking");
        setAttemptNote(
          live.status === 0
            ? "Waiting for Render instance to wake up and accept connections..."
            : `Backend returned HTTP ${live.status} during startup; retrying automatically...`
        );
        const jitter = Math.round(backoffMs * (0.8 + Math.random() * 0.4));
        await sleepWithAbort(jitter, controller.signal);
        backoffMs = Math.min(8000, Math.round(backoffMs * 1.6));
        live = await probeHealth("/health/live", controller.signal, 7000);
      }

      // 2. Readiness probe (confirms Supabase dependency is reachable)
      setStage("checking_readiness");
      setAttemptNote(null);
      let ready = await probeHealth("/health/ready", controller.signal, 8000);
      let readyBackoffMs = 1500;

      while (!ready.ok) {
        const elapsed = Date.now() - startedAt;
        if (elapsed >= STARTUP_WINDOW_MS) {
          throw new Error(
            ready.detail ||
              "Application readiness check timed out. Required database dependency is not ready yet."
          );
        }
        setStage("waking");
        setAttemptNote(
          ready.detail || "Backend is online; verifying database readiness before provisioning..."
        );
        const jitter = Math.round(readyBackoffMs * (0.8 + Math.random() * 0.4));
        await sleepWithAbort(jitter, controller.signal);
        readyBackoffMs = Math.min(6000, Math.round(readyBackoffMs * 1.5));
        ready = await probeHealth("/health/ready", controller.signal, 8000);
      }

      // 3. Idempotent workspace provisioning
      setStage("provisioning");
      setAttemptNote(null);

      const res = await apiFetch<{
        session_id: string;
        hospital_name: string;
        demo_token: string;
      }>("/api/v1/judge-demo/sessions", {
        method: "POST",
        headers: {
          "X-Idempotency-Key": idempotencyKeyRef.current,
        },
        signal: controller.signal,
        timeoutMs: 45000,
      });

      setDemoToken(res.demo_token);
      await refreshSession();
      idempotencyKeyRef.current = null;
      setStage("ready");
      toast("Isolated Judge Demo workspace initialized.", "success");
      router.push("/app/dashboard");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      if (err instanceof ApiError && err.status === 499) {
        return;
      }
      const msg =
        err instanceof Error
          ? err.message
          : "Could not initialize an isolated demo workspace.";
      setErrorMsg(msg);
      setStage("error");
      toast(msg, "error");
    }
  };

  const isLaunching = stage !== "idle" && stage !== "error";

  return (
    <div className="min-h-screen bg-[#F4F7F6] flex flex-col justify-between p-4 sm:p-8">
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2.5 hover:opacity-90 transition-opacity">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#147D78] text-white font-bold">
            W
          </span>
          <div>
            <div className="text-sm font-semibold text-[#192F36]">WardRelay AI</div>
            <div className="text-[11px] text-[#718389]">Interactive Judge Demo</div>
          </div>
        </Link>
        <div className="flex items-center gap-2.5">
          <Link
            href="/"
            className="rounded-xl px-3 py-2 text-xs font-medium text-[#718389] hover:text-[#192F36]"
          >
            ← Back to home
          </Link>
          <Link
            href="/login"
            className="rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F0F8F5] px-4 py-2 text-xs font-semibold text-[#192F36]"
          >
            Real Hospital Sign In
          </Link>
        </div>
      </header>

      <main className="max-w-4xl w-full mx-auto my-10">
        {isLaunching || stage === "error" ? (
          <div className="rounded-3xl border border-[#E3ECE9] bg-white p-8 sm:p-12 shadow-[0_20px_50px_rgba(15,98,95,0.06)] max-w-2xl mx-auto">
            <div className="flex items-center justify-between gap-3 mb-6">
              <div className="inline-flex items-center gap-2 rounded-full bg-[#E7F4F0] px-3 py-1 text-xs font-semibold text-[#105F5B]">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>ISOLATED SYNTHETIC SANDBOX</span>
              </div>
              {isLaunching && (
                <span className="text-xs font-mono text-[#718389]">{elapsedSec}s elapsed</span>
              )}
            </div>

            {stage === "error" ? (
              <div className="space-y-5">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-red-50 border border-red-200 text-red-600 shrink-0">
                    <AlertCircle className="h-5 w-5" />
                  </div>
                  <div>
                    <h1 className="text-xl font-semibold text-[#192F36]">
                      Connection interrupted
                    </h1>
                    <p className="mt-1.5 text-sm text-red-800 leading-relaxed">{errorMsg}</p>
                  </div>
                </div>

                <p className="text-xs text-[#718389] leading-relaxed">
                  Retrying reuses your launch idempotency key so duplicate workspaces will not be
                  created if provisioning already started.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => void handleLaunch(true)}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-5 py-3 text-sm font-semibold text-white min-h-[44px]"
                  >
                    <RefreshCw className="h-4 w-4" />
                    <span>Retry connection</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F4F7F6] px-4 py-3 text-sm font-medium text-[#192F36] min-h-[44px]"
                  >
                    <span>Return</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="flex items-center gap-4">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E7F4F0] text-[#147D78] shrink-0">
                    {stage === "ready" ? (
                      <CheckCircle2 className="h-6 w-6" />
                    ) : (
                      <Loader2 className="h-6 w-6 animate-spin" />
                    )}
                  </div>
                  <div>
                    <h1 className="text-xl sm:text-2xl font-semibold text-[#192F36]">
                      {STAGE_COPY[stage]}
                    </h1>
                    <p className="mt-1 text-sm text-[#718389]">
                      Our application is starting up. Your demo workspace will remain isolated while
                      we establish a secure connection.
                    </p>
                  </div>
                </div>

                {attemptNote && (
                  <div className="rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] px-4 py-3 text-xs text-[#192F36]/85">
                    {attemptNote}
                  </div>
                )}

                <div className="space-y-2 pt-2 border-t border-[#E3ECE9]">
                  {(
                    [
                      { key: "connecting", label: "Connecting to WardRelay" },
                      { key: "waking", label: "Waking up application server (if asleep)" },
                      { key: "checking_readiness", label: "Checking secure demo availability" },
                      { key: "provisioning", label: "Preparing your isolated workspace" },
                      { key: "ready", label: "Ready to explore WardRelay" },
                    ] as const
                  ).map((item) => {
                    const order = ["connecting", "waking", "checking_readiness", "provisioning", "ready"];
                    const curIdx = order.indexOf(stage);
                    const itemIdx = order.indexOf(item.key);
                    const isDone = itemIdx < curIdx || stage === "ready";
                    const isCurrent = itemIdx === curIdx && stage !== "ready";
                    if (item.key === "waking" && stage !== "waking" && curIdx < 2) return null;
                    return (
                      <div key={item.key} className="flex items-center gap-2.5 text-xs">
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${
                            isDone
                              ? "bg-emerald-600"
                              : isCurrent
                              ? "bg-[#147D78] animate-pulse"
                              : "bg-[#E3ECE9]"
                          }`}
                        />
                        <span
                          className={
                            isDone || isCurrent ? "font-medium text-[#192F36]" : "text-[#718389]"
                          }
                        >
                          {item.label}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between pt-2">
                  <span className="text-[11px] text-[#718389]">
                    Free-tier cold starts may take 20–50 seconds.
                  </span>
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F4F7F6] px-3.5 py-2 text-xs font-medium text-[#718389] hover:text-[#192F36]"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Cancel</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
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
                onClick={() => void handleLaunch(false)}
                className="inline-flex items-center gap-2 rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-6 py-3.5 text-sm font-semibold text-white shadow-xs transition-all active:scale-[0.99] min-h-[44px]"
              >
                <span>Launch Interactive Demo</span>
                <ArrowRight className="h-4 w-4" />
              </button>
              <span className="text-xs text-[#718389]">
                No registration required. Every record is synthetic and isolated.
              </span>
            </div>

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
        )}
      </main>

      <footer className="max-w-5xl w-full mx-auto text-center text-xs text-[#718389]">
        DEMO DATA — NOT FOR CLINICAL USE. Separate from real hospital workspaces.
      </footer>
    </div>
  );
}
