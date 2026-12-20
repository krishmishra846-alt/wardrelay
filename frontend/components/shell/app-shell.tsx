"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckSquare,
  ClipboardCheck,
  FileText,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  Search,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { ROLE_META, useRole } from "@/components/providers/role-provider";
import { apiFetch, clearStoredDemoRole } from "@/lib/api/client";
import type { Role } from "@/types/wardrelay";

const NAV_GROUPS = [
  {
    label: "WORKSPACE",
    items: [
      { label: "Overview", href: "/app/dashboard", icon: LayoutDashboard },
      { label: "Cases", href: "/app/cases", icon: FolderKanban },
      { label: "Documents", href: "/app/documents", icon: FileText },
    ],
  },
  {
    label: "COORDINATION",
    items: [
      { label: "Tasks", href: "/app/tasks", icon: CheckSquare },
      { label: "Approvals", href: "/app/approvals", icon: ClipboardCheck },
    ],
  },
  {
    label: "INSIGHTS",
    items: [
      { label: "Audit log", href: "/app/audit", icon: Activity },
      { label: "Analytics", href: "/app/analytics", icon: Activity },
    ],
  },
  {
    label: "ADMIN",
    items: [{ label: "Settings", href: "/app/settings", icon: Settings }],
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    role,
    user,
    setRole,
    toast,
    copilotOpen,
    setCopilotOpen,
    copilotCaseCode,
    setCopilotCaseCode,
  } = useRole();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [copilotPrompt, setCopilotPrompt] = useState("");
  const [copilotLoading, setCopilotLoading] = useState(false);
  const [copilotMessages, setCopilotMessages] = useState<
    { role: "user" | "assistant"; text: string; isMock?: boolean; refused?: boolean }[]
  >([
    {
      role: "assistant",
      text: "Ask me to summarize administrative blockers, explain checklist status, or point to supporting document evidence. I do not provide medical diagnosis or discharge authorization.",
      isMock: true,
    },
  ]);

  const handleGlobalSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    router.push(q ? `/app/cases?q=${encodeURIComponent(q)}` : "/app/cases");
  };

  const handleAskCopilot = async (customPrompt?: string) => {
    const prompt = (customPrompt ?? copilotPrompt).trim();
    if (!prompt) return;
    setCopilotPrompt("");
    setCopilotMessages((prev) => [...prev, { role: "user", text: prompt }]);
    setCopilotLoading(true);
    try {
      const res = await apiFetch<{
        reply: string;
        refused: boolean;
        is_mock: boolean;
        model_used: string;
      }>(
        "/api/v1/ai/assist",
        {
          method: "POST",
          body: JSON.stringify({
            case_id: copilotCaseCode || "WR-26018",
            prompt,
          }),
        },
        role
      );
      setCopilotMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: res.reply,
          isMock: res.is_mock,
          refused: res.refused,
        },
      ]);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Copilot request failed", "error");
    } finally {
      setCopilotLoading(false);
    }
  };

  const SidebarContent = (
    <div className="flex h-full flex-col justify-between bg-white border-r border-[#E3ECE9] w-64">
      <div>
        {/* Brand */}
        <div className="flex items-center gap-2.5 px-5 py-4 border-b border-[#E3ECE9]">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#147D78] text-white font-bold text-base">
            W
          </div>
          <div>
            <div className="text-sm font-semibold text-[#192F36] leading-tight">WardRelay</div>
            <div className="text-[11px] font-medium tracking-wider text-[#73858A]">HOSPITAL OPS</div>
          </div>
        </div>

        {/* Workspace selector */}
        <div className="px-4 py-3">
          <div className="rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] px-3 py-2.5 flex items-center gap-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#147D78] shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#192F36] truncate">
                {user.hospital_name}
              </div>
              <div className="text-[11px] text-[#73858A]">Demo workspace</div>
            </div>
          </div>
        </div>

        {/* Navigation groups */}
        <nav aria-label="Primary navigation" className="px-3 space-y-5 mt-1">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="px-3 mb-1.5 text-[11px] font-semibold tracking-wider text-[#73858A]">
                {group.label}
              </div>
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active =
                    pathname === item.href ||
                    (item.href !== "/app/dashboard" && pathname.startsWith(item.href));
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        onClick={() => setMobileNavOpen(false)}
                        className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors min-h-[40px] ${
                          active
                            ? "bg-[#E7F4F0] text-[#0F625F]"
                            : "text-[#192F36]/80 hover:bg-[#F0F8F5] hover:text-[#192F36]"
                        }`}
                      >
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            active ? "text-[#147D78]" : "text-[#73858A]"
                          }`}
                        />
                        <span>{item.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </div>

      {/* Signed-in profile */}
      <div className="border-t border-[#E3ECE9] p-3">
        <div className="flex items-center gap-2.5 rounded-xl px-2.5 py-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#E7F4F0] text-xs font-semibold text-[#0F625F] shrink-0">
            {user.name.slice(0, 1)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-[#192F36] truncate">{user.name}</div>
            <div className="text-[11px] text-[#73858A] truncate">
              {ROLE_META[role]?.label || role}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F4F7F6] text-[#192F36]">
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block shrink-0">{SidebarContent}</aside>

      {/* Mobile slide-over drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/30"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative z-10 h-full">{SidebarContent}</div>
        </div>
      )}

      {/* Main column */}
      <div className="flex-1 flex flex-col min-w-0 pb-16 lg:pb-0">
        {/* Top bar */}
        <header className="sticky top-0 z-30 border-b border-[#E3ECE9] bg-white/95 backdrop-blur-sm px-4 sm:px-6 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 flex-1 max-w-md">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-[#E3ECE9] text-[#192F36]"
                aria-label="Open navigation menu"
              >
                <Menu className="h-5 w-5" />
              </button>
              <form onSubmit={handleGlobalSearch} className="relative flex-1">
                <Search className="h-4 w-4 text-[#73858A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search cases, patient code, tasks..."
                  className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] pl-9 pr-3 py-2 text-sm text-[#192F36] placeholder:text-[#73858A] focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                />
              </form>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCopilotOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#E7F4F0] hover:bg-[#d5ece5] px-3.5 py-2 text-xs font-semibold text-[#0F625F] transition-colors min-h-[40px]"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#147D78]" />
                <span>AI Copilot</span>
              </button>

              <Link
                href="/app/tasks"
                aria-label="Notifications and overdue tasks"
                className="relative flex h-10 w-10 items-center justify-center rounded-full border border-[#E3ECE9] bg-white text-[#192F36] hover:bg-[#F0F8F5]"
              >
                <Bell className="h-4 w-4" />
                <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-amber-500" />
              </Link>

              {/* Role & Profile menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((v) => !v)}
                  className="flex items-center gap-2 rounded-full border border-[#E3ECE9] bg-white px-2.5 py-1.5 text-xs font-medium text-[#192F36] hover:bg-[#F0F8F5] min-h-[40px]"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#147D78] text-white text-[11px] font-semibold">
                    {user.name.slice(0, 1)}
                  </span>
                  <span className="hidden sm:inline">{ROLE_META[role]?.label}</span>
                </button>

                {profileMenuOpen && (
                  <div className="absolute right-0 mt-2 w-60 rounded-2xl border border-[#E3ECE9] bg-white p-2 shadow-lg z-40">
                    <div className="px-3 py-2 border-b border-[#E3ECE9]">
                      <div className="text-xs font-semibold text-[#192F36]">{user.name}</div>
                      <div className="text-[11px] text-[#73858A]">{user.email}</div>
                    </div>
                    <div className="px-3 py-1.5 text-[11px] font-semibold text-[#73858A]">
                      Switch demo role
                    </div>
                    {(Object.keys(ROLE_META) as Role[]).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => {
                          setRole(r);
                          setProfileMenuOpen(false);
                          toast(`Switched demo role to ${ROLE_META[r].label}`, "info");
                        }}
                        className={`w-full text-left rounded-xl px-3 py-2 text-xs flex items-center justify-between ${
                          role === r
                            ? "bg-[#E7F4F0] font-semibold text-[#0F625F]"
                            : "text-[#192F36] hover:bg-[#F4F7F6]"
                        }`}
                      >
                        <span>{ROLE_META[r].label}</span>
                        <span className="text-[11px] text-[#73858A]">
                          {ROLE_META[r].department}
                        </span>
                      </button>
                    ))}
                    <div className="mt-1 border-t border-[#E3ECE9] pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          clearStoredDemoRole();
                          setProfileMenuOpen(false);
                          router.push("/login");
                        }}
                        className="w-full flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-red-700 hover:bg-red-50"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Sign out / Role screen</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        {/* Persistent Demo Data Safety Banner */}
        <div className="border-b border-amber-200 bg-amber-50/90 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
          <div className="flex items-center gap-2 font-medium">
            <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0" />
            <span>
              <strong>DEMO DATA — NOT FOR CLINICAL USE.</strong> Synthetic inpatient records only.
              AI assists with administrative metadata extraction and never authorizes discharge.
            </span>
          </div>
          <span className="rounded-full border border-amber-300 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
            DEMO MODE • {ROLE_META[role]?.label.toUpperCase()}
          </span>
        </div>

        {/* Page body */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1400px] w-full mx-auto">{children}</main>
      </div>

      {/* Mobile bottom navigation */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 inset-x-0 z-30 flex lg:hidden border-t border-[#E3ECE9] bg-white px-2 py-1 justify-around"
      >
        {[
          { label: "Overview", href: "/app/dashboard", icon: LayoutDashboard },
          { label: "Cases", href: "/app/cases", icon: FolderKanban },
          { label: "Tasks", href: "/app/tasks", icon: CheckSquare },
          { label: "Approvals", href: "/app/approvals", icon: ClipboardCheck },
        ].map((item) => {
          const Icon = item.icon;
          const active = pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center justify-center min-h-[44px] min-w-[60px] rounded-xl px-2 text-[11px] font-medium ${
                active ? "text-[#147D78]" : "text-[#73858A]"
              }`}
            >
              <Icon className="h-4 w-4 mb-0.5" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* AI Copilot slide-over drawer */}
      {copilotOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-black/25"
            onClick={() => setCopilotOpen(false)}
          />
          <aside
            aria-label="AI Copilot"
            className="relative z-10 w-full max-w-md bg-white h-full border-l border-[#E3ECE9] flex flex-col shadow-xl"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#E3ECE9]">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#147D78]" />
                <div>
                  <h2 className="text-sm font-semibold text-[#192F36]">WardRelay AI Copilot</h2>
                  <p className="text-[11px] text-[#73858A]">
                    Administrative blockers & evidence only
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCopilotOpen(false)}
                className="p-2 rounded-xl hover:bg-[#F4F7F6] text-[#73858A]"
                aria-label="Close AI Copilot"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-[#E3ECE9] bg-[#F4F7F6] flex items-center justify-between gap-2">
              <label htmlFor="copilot-case-select" className="text-xs font-medium text-[#73858A]">
                Case context:
              </label>
              <select
                id="copilot-case-select"
                value={copilotCaseCode || "WR-26018"}
                onChange={(e) => setCopilotCaseCode(e.target.value)}
                className="rounded-lg border border-[#E3ECE9] bg-white px-2.5 py-1.5 text-xs font-medium text-[#192F36]"
              >
                <option value="WR-26018">WR-26018 (Aarav Mehta)</option>
                <option value="WR-26017">WR-26017 (Diya Kulkarni)</option>
                <option value="WR-26016">WR-26016 (Ishaan Rao)</option>
                <option value="WR-26015">WR-26015 (Mira Deshmukh)</option>
                <option value="WR-26014">WR-26014 (Kabir Joshi)</option>
                <option value="WR-26006">WR-26006 (Nila Das)</option>
              </select>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {copilotMessages.map((m, idx) => (
                <div
                  key={idx}
                  className={`rounded-2xl p-3.5 text-xs whitespace-pre-line leading-relaxed ${
                    m.role === "user"
                      ? "bg-[#147D78] text-white ml-8"
                      : m.refused
                      ? "bg-amber-50 border border-amber-200 text-amber-900 mr-4"
                      : "bg-[#F4F7F6] border border-[#E3ECE9] text-[#192F36] mr-4"
                  }`}
                >
                  {m.role === "assistant" && m.isMock && (
                    <div className="mb-1.5 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                      <AlertTriangle className="h-3 w-3" />
                      <span>Sample AI output / Demo mode</span>
                    </div>
                  )}
                  <div>{m.text}</div>
                </div>
              ))}
              {copilotLoading && (
                <div className="text-xs text-[#73858A] italic">Checking administrative state...</div>
              )}
            </div>

            <div className="px-5 py-3 border-t border-[#E3ECE9] space-y-2.5 bg-white">
              <div className="flex flex-wrap gap-1.5">
                {[
                  "Summarize blockers",
                  "Explain checklist status",
                  "Show supporting evidence",
                ].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => handleAskCopilot(q)}
                    className="rounded-full border border-[#E3ECE9] bg-[#F0F8F5] px-2.5 py-1 text-[11px] font-medium text-[#0F625F] hover:bg-[#E7F4F0]"
                  >
                    {q}
                  </button>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleAskCopilot();
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={copilotPrompt}
                  onChange={(e) => setCopilotPrompt(e.target.value)}
                  placeholder="Ask about blockers or evidence..."
                  className="flex-1 rounded-xl border border-[#E3ECE9] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                />
                <button
                  type="submit"
                  disabled={copilotLoading}
                  className="rounded-xl bg-[#147D78] hover:bg-[#0F625F] px-3.5 py-2 text-white disabled:opacity-50"
                  aria-label="Send message"
                >
                  <Send className="h-4 w-4" />
                </button>
              </form>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
