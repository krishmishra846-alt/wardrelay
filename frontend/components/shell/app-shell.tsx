"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  CheckSquare,
  ClipboardCheck,
  FileText,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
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
      { label: "Audit Log", href: "/app/audit", icon: Activity },
      { label: "Analytics", href: "/app/analytics", icon: BarChart3 },
    ],
  },
  {
    label: "ADMINISTRATION",
    items: [{ label: "Settings", href: "/app/settings", icon: Settings }],
  },
];

interface NotificationSummary {
  needs_attention: {
    overdue_tasks: number;
    documents_needing_review: number;
    overdue_items?: { id: string; title: string; case_code: string; department: string }[];
    review_docs?: { id: string; filename: string; case_id: string }[];
  };
}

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

  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifData, setNotifData] = useState<NotificationSummary["needs_attention"] | null>(null);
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

  useEffect(() => {
    apiFetch<NotificationSummary>("/api/v1/dashboard/summary?range_days=today", {}, role)
      .then((res) => setNotifData(res.needs_attention))
      .catch(() => {});
  }, [role, pathname]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCopilotOpen(false);
        setNotifOpen(false);
        setProfileMenuOpen(false);
        setMobileNavOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setCopilotOpen]);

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

  const totalNotifs =
    (notifData?.overdue_tasks || 0) + (notifData?.documents_needing_review || 0);

  const renderSidebar = (isMobile = false) => {
    const isCompact = !isMobile && collapsed;
    return (
      <div
        className={`flex h-full flex-col justify-between bg-white border-r border-[#E3ECE9] transition-all duration-200 ${
          isCompact ? "w-[72px]" : "w-64"
        }`}
      >
        <div>
          {/* Brand */}
          <div className="flex items-center justify-between px-4 py-4 border-b border-[#E3ECE9]">
            <Link href="/app/dashboard" className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#147D78] text-white font-bold text-base shrink-0">
                W
              </div>
              {!isCompact && (
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#192F36] leading-tight truncate">
                    WardRelay
                  </div>
                  <div className="text-[11px] font-medium tracking-wider text-[#718389]">
                    HOSPITAL OPS
                  </div>
                </div>
              )}
            </Link>
            {!isMobile && (
              <button
                type="button"
                onClick={() => setCollapsed((v) => !v)}
                aria-label={isCompact ? "Expand sidebar" : "Collapse sidebar"}
                title={isCompact ? "Expand sidebar" : "Collapse sidebar"}
                className="rounded-lg p-1.5 text-[#718389] hover:bg-[#F0F8F5] hover:text-[#192F36] transition-colors"
              >
                {isCompact ? (
                  <PanelLeftOpen className="h-4 w-4" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" />
                )}
              </button>
            )}
          </div>

          {/* Workspace selector */}
          {!isCompact && (
            <div className="px-4 py-3">
              <div className="rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] px-3 py-2.5 flex items-center gap-2.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#147D78] shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#192F36] truncate">
                    {user.hospital_name}
                  </div>
                  <div className="text-[11px] text-[#718389]">Demo workspace</div>
                </div>
              </div>
            </div>
          )}

          {/* Navigation groups */}
          <nav aria-label="Primary navigation" className="px-3 space-y-5 mt-2">
            {NAV_GROUPS.map((group) => (
              <div key={group.label}>
                {!isCompact && (
                  <div className="px-3 mb-1.5 text-[11px] font-semibold tracking-wider text-[#718389]">
                    {group.label}
                  </div>
                )}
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
                          title={isCompact ? item.label : undefined}
                          onClick={() => setMobileNavOpen(false)}
                          className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-150 min-h-[40px] ${
                            isCompact ? "justify-center px-2" : ""
                          } ${
                            active
                              ? "bg-[#E7F4F0] text-[#105F5B] shadow-[inset_3px_0_0_#147D78]"
                              : "text-[#192F36]/80 hover:bg-[#F0F8F5] hover:text-[#192F36]"
                          }`}
                        >
                          <Icon
                            className={`h-4 w-4 shrink-0 ${
                              active ? "text-[#147D78]" : "text-[#718389]"
                            }`}
                          />
                          {!isCompact && <span>{item.label}</span>}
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
          <Link
            href="/app/settings"
            title={isCompact ? `${user.name} (${ROLE_META[role]?.label})` : undefined}
            className={`flex items-center gap-2.5 rounded-xl px-2 py-2 hover:bg-[#F4F7F6] transition-colors ${
              isCompact ? "justify-center" : ""
            }`}
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#E7F4F0] text-xs font-semibold text-[#105F5B] shrink-0">
              {user.name.slice(0, 1)}
            </div>
            {!isCompact && (
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[#192F36] truncate">{user.name}</div>
                <div className="text-[11px] text-[#718389] truncate">
                  {ROLE_META[role]?.label || role}
                </div>
              </div>
            )}
          </Link>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen flex bg-[#F4F7F6] text-[#192F36]">
      {/* Desktop persistent collapsible sidebar */}
      <aside className="hidden lg:block shrink-0 sticky top-0 h-screen">{renderSidebar(false)}</aside>

      {/* Mobile slide-over drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/30 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative z-10 h-full">{renderSidebar(true)}</div>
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
                <Search className="h-4 w-4 text-[#718389] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search cases, patient code, tasks..."
                  className="w-full rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] pl-9 pr-3 py-2 text-sm text-[#192F36] placeholder:text-[#718389] focus:outline-none focus:ring-2 focus:ring-[#147D78] transition-shadow"
                />
              </form>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCopilotOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#E7F4F0] hover:bg-[#d5ece5] px-3.5 py-2 text-xs font-semibold text-[#105F5B] transition-colors min-h-[40px]"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#147D78]" />
                <span>AI Copilot</span>
              </button>

              {/* Notifications popover */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen((v) => !v);
                    setProfileMenuOpen(false);
                  }}
                  aria-label="Notifications"
                  className="relative flex h-10 w-10 items-center justify-center rounded-full border border-[#E3ECE9] bg-white text-[#192F36] hover:bg-[#F0F8F5] transition-colors"
                >
                  <Bell className="h-4 w-4" />
                  {totalNotifs > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">
                      {totalNotifs}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <div className="animate-stagger-in absolute right-0 mt-2 w-80 rounded-2xl border border-[#E3ECE9] bg-white/95 backdrop-blur-md p-3 shadow-lg z-40">
                    <div className="flex items-center justify-between pb-2 border-b border-[#E3ECE9]">
                      <span className="text-xs font-semibold text-[#192F36]">
                        Attention Queue ({totalNotifs})
                      </span>
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        className="text-[#718389] hover:text-[#192F36]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="mt-2 space-y-1.5 max-h-72 overflow-y-auto">
                      {notifData?.overdue_items?.map((t) => (
                        <Link
                          key={t.id}
                          href="/app/tasks"
                          onClick={() => setNotifOpen(false)}
                          className="block rounded-xl p-2.5 hover:bg-[#F0F8F5] transition-colors"
                        >
                          <div className="text-xs font-semibold text-red-800">{t.title}</div>
                          <div className="text-[11px] text-[#718389]">
                            {t.case_code} • {t.department} • Overdue
                          </div>
                        </Link>
                      ))}
                      {notifData?.review_docs?.map((d) => (
                        <Link
                          key={d.id}
                          href={`/app/documents/${d.id}/review`}
                          onClick={() => setNotifOpen(false)}
                          className="block rounded-xl p-2.5 hover:bg-[#F0F8F5] transition-colors"
                        >
                          <div className="text-xs font-semibold text-amber-800">
                            Review extraction: {d.filename}
                          </div>
                          <div className="text-[11px] text-[#718389]">
                            Requires human confirmation
                          </div>
                        </Link>
                      ))}
                      {totalNotifs === 0 && (
                        <div className="py-4 text-center text-xs text-[#718389]">
                          All caught up — no overdue tasks or unreviewed documents.
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Role & Profile menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen((v) => !v);
                    setNotifOpen(false);
                  }}
                  className="flex items-center gap-2 rounded-full border border-[#E3ECE9] bg-white px-2.5 py-1.5 text-xs font-medium text-[#192F36] hover:bg-[#F0F8F5] min-h-[40px] transition-colors"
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
                      <div className="text-[11px] text-[#718389]">{user.email}</div>
                    </div>
                    <div className="px-3 py-1.5 text-[11px] font-semibold text-[#718389]">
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
                        className={`w-full text-left rounded-xl px-3 py-2 text-xs flex items-center justify-between transition-colors ${
                          role === r
                            ? "bg-[#E7F4F0] font-semibold text-[#105F5B]"
                            : "text-[#192F36] hover:bg-[#F4F7F6]"
                        }`}
                      >
                        <span>{ROLE_META[r].label}</span>
                        <span className="text-[11px] text-[#718389]">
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
        <main key={pathname} className="flex-1 p-4 sm:p-6 max-w-[1400px] w-full mx-auto animate-page-enter">
          {children}
        </main>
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
                active ? "text-[#147D78]" : "text-[#718389]"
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
            className="fixed inset-0 bg-black/25 backdrop-blur-[1px]"
            onClick={() => setCopilotOpen(false)}
          />
          <aside
            aria-label="AI Copilot"
            className="relative z-10 w-full max-w-md bg-white h-full border-l border-[#E3ECE9] flex flex-col shadow-xl animate-drawer-in"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#E3ECE9]">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#147D78]" />
                <div>
                  <h2 className="text-sm font-semibold text-[#192F36]">WardRelay AI Copilot</h2>
                  <p className="text-[11px] text-[#718389]">
                    Administrative blockers & evidence only
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCopilotOpen(false)}
                className="p-2 rounded-xl hover:bg-[#F4F7F6] text-[#718389]"
                aria-label="Close AI Copilot"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-[#E3ECE9] bg-[#F4F7F6] flex items-center justify-between gap-2">
              <label htmlFor="copilot-case-select" className="text-xs font-medium text-[#718389]">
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
                <div className="text-xs text-[#718389] italic">Checking administrative state...</div>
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
                    className="rounded-full border border-[#E3ECE9] bg-[#F0F8F5] px-2.5 py-1 text-[11px] font-medium text-[#105F5B] hover:bg-[#E7F4F0]"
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
                  className="rounded-xl bg-[#147D78] hover:bg-[#105F5B] px-3.5 py-2 text-white disabled:opacity-50"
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
