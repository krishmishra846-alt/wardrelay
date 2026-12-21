"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  ArrowRight,
  Menu,
  ShieldCheck,
  X,
} from "lucide-react";

const NAV_LINKS = [
  { href: "/product", label: "Product" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/security", label: "Security" },
  { href: "/about", label: "About" },
];

export function PublicShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F7F6] text-[#192F36]">
      {/* Top public navigation */}
      <header className="sticky top-0 z-40 border-b border-[#E3ECE9] bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link
            href="/"
            className="flex items-center gap-2.5 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-[#147D78]"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#147D78] text-white shadow-sm">
              <Activity className="h-5 w-5" />
            </div>
            <div className="flex flex-col">
              <span className="text-[15px] font-semibold tracking-tight text-[#192F36]">
                WardRelay AI
              </span>
              <span className="text-[11px] font-medium leading-none text-[#718389]">
                Discharge Coordination
              </span>
            </div>
          </Link>

          {/* Desktop nav */}
          <nav className="hidden items-center gap-1 md:flex" aria-label="Public navigation">
            {NAV_LINKS.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
                    active
                      ? "bg-[#E7F4F0] text-[#105F5B]"
                      : "text-[#718389] hover:bg-[#F0F8F5] hover:text-[#192F36]"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          {/* Desktop actions */}
          <div className="hidden items-center gap-3 md:flex">
            <Link
              href="/login"
              className="rounded-lg px-3.5 py-2 text-sm font-medium text-[#192F36] transition-colors hover:bg-[#F0F8F5]"
            >
              Sign in
            </Link>
            <Link
              href="/judge-demo"
              className="inline-flex items-center gap-2 rounded-xl bg-[#147D78] px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-all hover:bg-[#105F5B] active:scale-[0.98]"
            >
              <span>Launch Interactive Demo</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          {/* Mobile menu button (44px+ touch target) */}
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#E3ECE9] bg-white text-[#192F36] md:hidden"
            aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {/* Mobile drawer */}
        {mobileOpen && (
          <div className="border-t border-[#E3ECE9] bg-white px-4 py-4 md:hidden">
            <nav className="flex flex-col gap-1" aria-label="Mobile public navigation">
              {NAV_LINKS.map((item) => {
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className={`flex min-h-[44px] items-center rounded-xl px-3.5 text-sm font-medium ${
                      active
                        ? "bg-[#E7F4F0] text-[#105F5B]"
                        : "text-[#192F36] hover:bg-[#F0F8F5]"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
              <Link
                href="/contact"
                onClick={() => setMobileOpen(false)}
                className="flex min-h-[44px] items-center rounded-xl px-3.5 text-sm font-medium text-[#192F36] hover:bg-[#F0F8F5]"
              >
                Contact
              </Link>
              <div className="my-2 border-t border-[#E3ECE9]" />
              <Link
                href="/login"
                onClick={() => setMobileOpen(false)}
                className="flex min-h-[44px] items-center justify-center rounded-xl border border-[#E3ECE9] bg-white px-4 text-sm font-medium text-[#192F36]"
              >
                Sign in
              </Link>
              <Link
                href="/judge-demo"
                onClick={() => setMobileOpen(false)}
                className="mt-2 flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#147D78] px-4 text-sm font-medium text-white"
              >
                <span>Launch Interactive Demo</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </nav>
          </div>
        )}
      </header>

      {/* Main page content */}
      <main className="flex-1">{children}</main>

      {/* Public footer */}
      <footer className="border-t border-[#E3ECE9] bg-white">
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="grid gap-8 md:grid-cols-4">
            <div className="md:col-span-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#147D78] text-white">
                  <Activity className="h-4 w-4" />
                </div>
                <span className="text-base font-semibold text-[#192F36]">WardRelay AI</span>
              </div>
              <p className="mt-3 max-w-md text-sm leading-relaxed text-[#718389]">
                WardRelay turns discharge paperwork into a verified, role-based administrative
                workflow so hospital teams can see missing clearances, assign the next action,
                and prepare a source-backed packet for human review.
              </p>
              <div className="mt-4 inline-flex items-start gap-2 rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] px-3 py-2 text-xs text-[#718389]">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#147D78]" />
                <span>
                  Administrative coordination prototype. AI does not diagnose, prescribe,
                  determine clinical fitness, or authorize discharge.
                </span>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#718389]">
                Platform
              </h3>
              <ul className="mt-3 space-y-2.5 text-sm">
                <li>
                  <Link href="/product" className="text-[#192F36] hover:text-[#147D78]">
                    Product Overview
                  </Link>
                </li>
                <li>
                  <Link href="/how-it-works" className="text-[#192F36] hover:text-[#147D78]">
                    How It Works
                  </Link>
                </li>
                <li>
                  <Link href="/security" className="text-[#192F36] hover:text-[#147D78]">
                    Security &amp; Boundaries
                  </Link>
                </li>
                <li>
                  <Link href="/judge-demo" className="text-[#192F36] hover:text-[#147D78]">
                    Interactive Judge Demo
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#718389]">
                Organization &amp; Legal
              </h3>
              <ul className="mt-3 space-y-2.5 text-sm">
                <li>
                  <Link href="/about" className="text-[#192F36] hover:text-[#147D78]">
                    About WardRelay
                  </Link>
                </li>
                <li>
                  <Link href="/contact" className="text-[#192F36] hover:text-[#147D78]">
                    Contact
                  </Link>
                </li>
                <li>
                  <Link href="/privacy" className="text-[#192F36] hover:text-[#147D78]">
                    Privacy Policy (Draft)
                  </Link>
                </li>
                <li>
                  <Link href="/terms" className="text-[#192F36] hover:text-[#147D78]">
                    Terms of Use (Draft)
                  </Link>
                </li>
                <li>
                  <Link href="/login" className="text-[#192F36] hover:text-[#147D78]">
                    Staff Sign In
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-10 flex flex-col items-start justify-between gap-4 border-t border-[#E3ECE9] pt-6 text-xs text-[#718389] sm:flex-row sm:items-center">
            <p>WardRelay AI — Discharge Readiness &amp; Administrative Coordination</p>
            <p>Synthetic data supported in Isolated Judge Demo</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
