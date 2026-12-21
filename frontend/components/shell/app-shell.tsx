"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  BarChart3,
  Bell,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  Compass,
  FileText,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plus,
  RotateCcw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { ROLE_META, useRole } from "@/components/providers/role-provider";
import { GuidedTour } from "@/components/demo/guided-tour";
import { ConfirmModal } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api/client";
import type { DischargeCase, Role } from "@/types/wardrelay";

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
      { label: "My Work", href: "/app/my-work", icon: Compass },
      { label: "Tasks", href: "/app/tasks", icon: CheckSquare },
      { label: "Approvals", href: "/app/approvals", icon: ClipboardCheck },
    ],
  },
  {
    label: "INSIGHTS",
    items: [
      { label: "Notifications", href: "/app/notifications", icon: Bell },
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
    isDemoSession,
    authLoading,
    switchDemoRole,
    resetDemoSession,
    exitDemoSession,
    signOut,
    toast,
    copilotOpen,
    setCopilotOpen,
    copilotCaseCode,
    setCopilotCaseCode,
    tourOpen,
    setTourOpen,
  } = useRole();

  const [collapsed, setCollapsed] = useState(false);
  const [sidebarView, setSidebarView] = useState<"nav" | "alerts">("nav");
  const [casesTreeOpen, setCasesTreeOpen] = useState(true);
  const [darkGlass, setDarkGlass] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifData, setNotifData] = useState<NotificationSummary["needs_attention"] | null>(null);
  const [casesList, setCasesList] = useState<DischargeCase[]>([]);
  const topSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [copilotPrompt, setCopilotPrompt] = useState("");
  const [copilotLoading, setCopilotLoading] = useState(false);
  const [copilotMessages, setCopilotMessages] = useState<
    { role: "user" | "assistant"; text: string; refused?: boolean; references?: { label: string; href: string }[] }[]
  >([
    {
      role: "assistant",
      text: "Ask me to summarize administrative blockers, explain checklist status, or point to supporting document evidence. I do not provide medical diagnosis or discharge authorization.",
    },
  ]);

  useEffect(() => {
    if (!user) return;
    const refreshHeaderContext = () => {
      apiFetch<NotificationSummary>("/api/v1/dashboard/summary?range_days=today")
        .then((res) => setNotifData(res.needs_attention))
        .catch(() => {});
      apiFetch<{ items: DischargeCase[] }>("/api/v1/cases?page_size=20")
        .then((res) => {
          setCasesList(res.items);
          if (!copilotCaseCode && res.items.length > 0) {
            setCopilotCaseCode(res.items[0].case_code);
          }
        })
        .catch(() => {});
    };
    refreshHeaderContext();
    window.addEventListener("wardrelay:mutated", refreshHeaderContext);
    return () => window.removeEventListener("wardrelay:mutated", refreshHeaderContext);
  }, [user, pathname, copilotCaseCode, setCopilotCaseCode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        topSearchInputRef.current?.focus();
      }
      if (e.key === "Escape") {
        setCopilotOpen(false);
        setNotifOpen(false);
        setProfileMenuOpen(false);
        setMobileNavOpen(false);
        setSidebarView("nav");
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
        configured: boolean;
        model_used: string;
        references?: { label: string; href: string }[];
      }>("/api/v1/ai/assist", {
        method: "POST",
        body: JSON.stringify({
          case_id: copilotCaseCode || undefined,
          prompt,
        }),
      });
      setCopilotMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: res.reply,
          refused: res.refused || !res.configured,
          references: res.references,
        },
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Copilot request failed";
      toast(msg, "error");
      setCopilotMessages((prev) => [
        ...prev,
        { role: "assistant", text: `Unable to reach WardRelay Copilot: ${msg}`, refused: true },
      ]);
    } finally {
      setCopilotLoading(false);
    }
  };

  if (authLoading || !user) {
    return (
      <div className="min-h-screen bg-[#F4F7F6] flex items-center justify-center p-6">
        <div className="rounded-2xl border border-[#E3ECE9] bg-white px-6 py-4 text-sm text-[#718389]">
          Verifying workspace session...
        </div>
      </div>
    );
  }

  const totalNotifs =
    (notifData?.overdue_tasks || 0) + (notifData?.documents_needing_review || 0);

  const renderSidebar = (isMobile = false) => {
    const isCompact = !isMobile && collapsed;
    const isDark = darkGlass;
    const surfaceCls = isDark ? "glass-sidebar-dark text-white" : "glass-sidebar-light text-[#192F36]";
    const mutedCls = isDark ? "text-white/55" : "text-[#718389]";
    const itemDefaultCls = isDark
      ? "text-white/80 hover:bg-white/10 hover:text-white"
      : "text-[#192F36]/80 hover:bg-[#F0F8F5] hover:text-[#192F36]";
    const itemActiveCls = isDark
      ? "bg-white/16 text-white border border-white/20 shadow-[0_4px_14px_rgba(0,0,0,0.22)]"
      : "bg-[#E7F4F0] text-[#105F5B] border border-[#147D78]/20 shadow-[0_2px_8px_rgba(20,125,120,0.08)]";

    const getBadgeForHref = (href: string): number => {
      if (href === "/app/tasks") return notifData?.overdue_tasks || 0;
      if (href === "/app/documents") return notifData?.documents_needing_review || 0;
      return 0;
    };

    return (
      <div
        className={`relative flex h-full flex-col justify-between transition-[width,border-radius,background-color,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${surfaceCls} ${
          isCompact ? "w-[68px] rounded-[34px]" : "w-[264px] rounded-[28px]"
        }`}
      >
        {!isMobile && (
          <div className="group/toggle absolute -right-3.5 top-6 z-30">
            <button
              type="button"
              onClick={() => {
                setCollapsed((v) => !v);
                setSidebarView("nav");
              }}
              aria-label={isCompact ? "Expand sidebar" : "Collapse sidebar"}
              className={`flex h-7 w-7 items-center justify-center rounded-full border shadow-md transition-transform duration-150 hover:scale-105 active:scale-95 ${
                isDark
                  ? "bg-[#283137] border-white/20 text-white"
                  : "bg-white border-[#E3ECE9] text-[#192F36]"
              }`}
            >
              {isCompact ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
            </button>
            {isCompact && (
              <span
                className={`pointer-events-none absolute left-9 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-xl px-2.5 py-1 text-[11px] font-medium shadow-md opacity-0 translate-x-1 group-hover/toggle:opacity-100 group-hover/toggle:translate-x-0 transition-all duration-150 ${
                  isDark ? "bg-[#242C31] text-white border border-white/15" : "bg-white text-[#192F36] border border-[#E3ECE9]"
                }`}
              >
                Expand
              </span>
            )}
          </div>
        )}

        {sidebarView === "alerts" && !isCompact ? (
          <div key="alerts" className="flex flex-1 flex-col justify-between p-3.5 animate-panel-in min-h-0">
            <div className="min-h-0 flex flex-col">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-current/10">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSidebarView("nav")}
                    aria-label="Back to navigation"
                    className={`flex h-8 w-8 items-center justify-center rounded-full border transition-colors ${
                      isDark ? "border-white/15 hover:bg-white/10" : "border-[#E3ECE9] hover:bg-[#F4F7F6]"
                    }`}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <div>
                    <div className="text-sm font-semibold leading-tight">Alerts</div>
                    <div className={`text-[11px] ${mutedCls}`}>
                      {totalNotifs > 0 ? `${totalNotifs} needing attention` : "All caught up"}
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-3 space-y-1.5 overflow-y-auto pr-0.5 flex-1">
                {notifData?.overdue_items?.map((t) => (
                  <Link
                    key={t.id}
                    href="/app/tasks"
                    onClick={() => setMobileNavOpen(false)}
                    className={`flex items-center gap-2.5 rounded-2xl p-2.5 transition-colors ${
                      isDark ? "hover:bg-white/10" : "hover:bg-[#F0F8F5]"
                    }`}
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-500/90 text-xs font-bold text-white">
                      {t.department.slice(0, 1)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate">{t.title}</div>
                      <div className={`text-[11px] truncate ${mutedCls}`}>
                        {t.case_code} • Overdue
                      </div>
                    </div>
                    <span className="h-2 w-2 rounded-full bg-red-500 shrink-0" />
                  </Link>
                ))}
                {notifData?.review_docs?.map((d) => (
                  <Link
                    key={d.id}
                    href={`/app/documents/${d.id}/review`}
                    onClick={() => setMobileNavOpen(false)}
                    className={`flex items-center gap-2.5 rounded-2xl p-2.5 transition-colors ${
                      isDark ? "hover:bg-white/10" : "hover:bg-[#F0F8F5]"
                    }`}
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-500/90 text-xs font-bold text-white">
                      D
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate">{d.filename}</div>
                      <div className={`text-[11px] truncate ${mutedCls}`}>
                        Needs human review
                      </div>
                    </div>
                    <span className="h-2 w-2 rounded-full bg-amber-400 shrink-0" />
                  </Link>
                ))}
                {totalNotifs === 0 && (
                  <div className={`py-8 text-center text-xs ${mutedCls}`}>
                    All caught up — no overdue tasks or unreviewed documents.
                  </div>
                )}
              </div>
            </div>

            <div className="pt-3 space-y-2 border-t border-current/10">
              <Link
                href="/app/cases/new"
                onClick={() => setMobileNavOpen(false)}
                className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[#147D78] hover:bg-[#105F5B] py-2.5 text-xs font-semibold text-white shadow-sm transition-transform active:scale-[0.98]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New discharge case</span>
              </Link>
              <div className={`text-center text-[10px] ${mutedCls}`}>
                Synced with your live workspace
              </div>
            </div>
          </div>
        ) : (
          <div key="nav" className="flex flex-1 flex-col justify-between min-h-0 animate-panel-in">
            <div className="flex flex-col min-h-0">
              {/* Brand header */}
              <div className={`flex items-center px-3.5 pt-4 pb-3 ${isCompact ? "justify-center" : "gap-2.5"}`}>
                <Link href="/app/dashboard" className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#147D78] text-white font-bold text-sm shrink-0 shadow-xs">
                    W
                  </div>
                  {!isCompact && (
                    <div className="min-w-0">
                      <div className="text-sm font-semibold leading-tight truncate">WardRelay</div>
                      <div className={`text-[11px] truncate ${mutedCls}`}>{user.hospital_name}</div>
                    </div>
                  )}
                </Link>
              </div>

              {/* Search pill */}
              <div className="px-3 pb-3">
                {isCompact ? (
                  <div className="group/item relative flex justify-center">
                    <button
                      type="button"
                      onClick={() => {
                        setCollapsed(false);
                        setTimeout(() => topSearchInputRef.current?.focus(), 120);
                      }}
                      aria-label="Search"
                      className={`flex h-10 w-10 items-center justify-center rounded-full border transition-colors ${
                        isDark
                          ? "bg-white/10 border-white/15 text-white/80 hover:bg-white/15"
                          : "bg-[#F4F7F6] border-[#E3ECE9] text-[#718389] hover:text-[#192F36]"
                      }`}
                    >
                      <Search className="h-4 w-4" />
                    </button>
                    <span
                      className={`pointer-events-none absolute left-[calc(100%+12px)] top-1/2 -translate-y-1/2 whitespace-nowrap rounded-xl px-2.5 py-1 text-[11px] font-medium shadow-md opacity-0 translate-x-1 group-hover/item:opacity-100 group-hover/item:translate-x-0 transition-all duration-150 ${
                        isDark ? "bg-[#242C31] text-white border border-white/15" : "bg-white text-[#192F36] border border-[#E3ECE9]"
                      }`}
                    >
                      Search
                    </span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => topSearchInputRef.current?.focus()}
                    className={`flex w-full items-center justify-between rounded-full border px-3.5 py-2 text-xs transition-colors ${
                      isDark
                        ? "bg-white/8 border-white/12 text-white/65 hover:bg-white/12"
                        : "bg-[#F4F7F6]/90 border-[#E3ECE9] text-[#718389] hover:border-[#147D78]/40"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Search className="h-3.5 w-3.5" />
                      <span>Search cases...</span>
                    </span>
                    <kbd
                      className={`rounded-md border px-1.5 py-0.5 text-[10px] font-mono ${
                        isDark ? "border-white/15 bg-white/10 text-white/75" : "border-[#E3ECE9] bg-white text-[#718389]"
                      }`}
                    >
                      ⌘K
                    </kbd>
                  </button>
                )}
              </div>

              {/* Navigation groups */}
              <nav
                aria-label="Primary navigation"
                className={`flex-1 px-2.5 space-y-4 ${isCompact ? "overflow-visible" : "overflow-y-auto"}`}
              >
                {NAV_GROUPS.map((group) => (
                  <div key={group.label}>
                    {!isCompact && (
                      <div className={`px-3 mb-1 text-[10px] font-semibold tracking-widest uppercase ${mutedCls}`}>
                        {group.label}
                      </div>
                    )}
                    <ul className="space-y-0.5">
                      {group.items
                        .filter((item) => {
                          if (item.href === "/app/approvals") {
                            return role === "administrator" || role === "ward_coordinator" || role === "clinician";
                          }
                          if (item.href === "/app/audit" || item.href === "/app/analytics") {
                            return role === "administrator" || role === "ward_coordinator" || role === "clinician";
                          }
                          return true;
                        })
                        .map((item) => {
                        const Icon = item.icon;
                        const active =
                          pathname === item.href ||
                          (item.href !== "/app/dashboard" && pathname.startsWith(item.href));
                        const badgeCount = getBadgeForHref(item.href);
                        const isCasesItem = item.href === "/app/cases";

                        return (
                          <li key={item.href} className="group/item relative">
                            <div className="flex items-center">
                              <Link
                                href={item.href}
                                onClick={() => setMobileNavOpen(false)}
                                className={`flex flex-1 items-center gap-2.5 rounded-full px-3 py-2 text-[13px] font-medium transition-all duration-150 min-h-[38px] active:scale-[0.98] ${
                                  isCompact ? "justify-center px-0 w-10 h-10 mx-auto" : ""
                                } ${active ? itemActiveCls : itemDefaultCls}`}
                              >
                                <span className="relative flex items-center justify-center shrink-0">
                                  <Icon className="h-4 w-4" />
                                  {isCompact && badgeCount > 0 && (
                                    <span className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-white" />
                                  )}
                                </span>
                                {!isCompact && <span className="flex-1 truncate">{item.label}</span>}
                                {!isCompact && badgeCount > 0 && (
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                      isDark ? "bg-white/15 text-white" : "bg-[#147D78]/12 text-[#105F5B]"
                                    }`}
                                  >
                                    {badgeCount}
                                  </span>
                                )}
                              </Link>
                              {!isCompact && isCasesItem && (
                                <button
                                  type="button"
                                  aria-label="Toggle case filters"
                                  onClick={() => setCasesTreeOpen((v) => !v)}
                                  className={`mr-1 rounded-full p-1 transition-colors ${mutedCls} hover:text-current`}
                                >
                                  {casesTreeOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                                </button>
                              )}
                            </div>

                            {!isCompact && isCasesItem && casesTreeOpen && (
                              <ul
                                className={`ml-5 mt-1 pl-3 border-l space-y-0.5 ${
                                  isDark ? "border-white/15" : "border-[#E3ECE9]"
                                }`}
                              >
                                {[
                                  { label: "Blocked", href: "/app/cases?status=blocked", dot: "bg-red-500" },
                                  { label: "Ready for review", href: "/app/cases?status=ready_for_human_review", dot: "bg-emerald-500" },
                                ].map((sub) => (
                                  <li key={sub.href}>
                                    <Link
                                      href={sub.href}
                                      onClick={() => setMobileNavOpen(false)}
                                      className={`flex items-center gap-2 rounded-full px-2.5 py-1.5 text-xs transition-colors ${itemDefaultCls}`}
                                    >
                                      <span className={`h-1.5 w-1.5 rounded-full ${sub.dot}`} />
                                      <span>{sub.label}</span>
                                    </Link>
                                  </li>
                                ))}
                              </ul>
                            )}

                            {isCompact && (
                              <span
                                className={`pointer-events-none absolute left-[calc(100%+12px)] top-1/2 -translate-y-1/2 z-40 flex items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-1 text-[11px] font-medium shadow-md opacity-0 translate-x-1 group-hover/item:opacity-100 group-hover/item:translate-x-0 transition-all duration-150 ${
                                  isDark ? "bg-[#242C31] text-white border border-white/15" : "bg-white text-[#192F36] border border-[#E3ECE9]"
                                }`}
                              >
                                <span>{item.label}</span>
                                {badgeCount > 0 && (
                                  <span className="rounded-full bg-[#147D78] px-1.5 py-0.2 text-[10px] font-semibold text-white">
                                    {badgeCount}
                                  </span>
                                )}
                              </span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}

                {/* In-sidebar Alerts drill-down trigger */}
                <div className="pt-1">
                  <div className="group/item relative">
                    <button
                      type="button"
                      onClick={() => {
                        if (isCompact) setCollapsed(false);
                        setSidebarView("alerts");
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-full px-3 py-2 text-[13px] font-medium transition-all duration-150 min-h-[38px] ${
                        isCompact ? "justify-center px-0 w-10 h-10 mx-auto" : ""
                      } ${itemDefaultCls}`}
                    >
                      <span className="relative flex items-center justify-center shrink-0">
                        <Bell className="h-4 w-4" />
                        {isCompact && totalNotifs > 0 && (
                          <span className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-white" />
                        )}
                      </span>
                      {!isCompact && <span className="flex-1 text-left">Alerts</span>}
                      {!isCompact && totalNotifs > 0 && (
                        <span className="rounded-full bg-amber-400/90 px-2 py-0.5 text-[10px] font-bold text-[#192F36]">
                          {totalNotifs}
                        </span>
                      )}
                    </button>
                    {isCompact && (
                      <span
                        className={`pointer-events-none absolute left-[calc(100%+12px)] top-1/2 -translate-y-1/2 z-40 flex items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-1 text-[11px] font-medium shadow-md opacity-0 translate-x-1 group-hover/item:opacity-100 group-hover/item:translate-x-0 transition-all duration-150 ${
                          isDark ? "bg-[#242C31] text-white border border-white/15" : "bg-white text-[#192F36] border border-[#E3ECE9]"
                        }`}
                      >
                        <span>Alerts</span>
                        {totalNotifs > 0 && (
                          <span className="rounded-full bg-amber-400 px-1.5 text-[10px] font-bold text-[#192F36]">
                            {totalNotifs}
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                </div>
              </nav>
            </div>

            {/* Bottom Night Mode toggle & Profile pill */}
            <div className="p-2.5 space-y-2 border-t border-current/10">
              {isCompact ? (
                <div className="group/item relative flex justify-center">
                  <button
                    type="button"
                    onClick={() => setDarkGlass((v) => !v)}
                    aria-label="Toggle dark glass sidebar"
                    className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors ${itemDefaultCls}`}
                  >
                    {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                  </button>
                  <span
                    className={`pointer-events-none absolute left-[calc(100%+12px)] top-1/2 -translate-y-1/2 whitespace-nowrap rounded-xl px-2.5 py-1 text-[11px] font-medium shadow-md opacity-0 translate-x-1 group-hover/item:opacity-100 group-hover/item:translate-x-0 transition-all duration-150 ${
                      isDark ? "bg-[#242C31] text-white border border-white/15" : "bg-white text-[#192F36] border border-[#E3ECE9]"
                    }`}
                  >
                    {isDark ? "Light glass" : "Dark glass"}
                  </span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setDarkGlass((v) => !v)}
                  className={`flex w-full items-center justify-between rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${itemDefaultCls}`}
                >
                  <span className="flex items-center gap-2">
                    <Moon className="h-3.5 w-3.5" />
                    <span>Night mode</span>
                  </span>
                  <span
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                      isDark ? "bg-[#147D78]" : "bg-[#D5E2DE]"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                        isDark ? "translate-x-4.5" : "translate-x-1"
                      }`}
                    />
                  </span>
                </button>
              )}

              <Link
                href="/app/settings"
                title={isCompact ? `${user.name} (${ROLE_META[role]?.label})` : undefined}
                className={`flex items-center gap-2.5 rounded-full px-2 py-1.5 transition-colors ${
                  isCompact ? "justify-center" : ""
                } ${itemDefaultCls}`}
              >
                <div className="relative flex h-8 w-8 items-center justify-center rounded-full bg-[#E7F4F0] text-xs font-semibold text-[#105F5B] shrink-0">
                  {user.name.slice(0, 1).toUpperCase()}
                  <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
                </div>
                {!isCompact && (
                  <>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate">{user.name}</div>
                      <div className={`text-[11px] truncate ${mutedCls}`}>
                        {ROLE_META[role]?.label || role}
                      </div>
                    </div>
                    <ChevronDown className={`h-3.5 w-3.5 shrink-0 ${mutedCls}`} />
                  </>
                )}
              </Link>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen flex bg-[#F4F7F6] text-[#192F36]">
      <aside className="hidden lg:block shrink-0 sticky top-0 h-screen p-3 pr-1 z-30">
        {renderSidebar(false)}
      </aside>

      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden p-3">
          <div className="fixed inset-0 bg-black/30 backdrop-blur-xs" onClick={() => setMobileNavOpen(false)} />
          <div className="relative z-10 h-full">{renderSidebar(true)}</div>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0 pb-16 lg:pb-0">
        <header className="sticky top-0 z-20 border-b border-[#E3ECE9] bg-white/85 backdrop-blur-md px-4 sm:px-6 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 flex-1 max-w-md">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full border border-[#E3ECE9] bg-white text-[#192F36]"
                aria-label="Open navigation menu"
              >
                <Menu className="h-5 w-5" />
              </button>
              <form onSubmit={handleGlobalSearch} className="relative flex-1">
                <Search className="h-4 w-4 text-[#718389] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={topSearchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search cases, patient code, ward..."
                  className="w-full rounded-full border border-[#E3ECE9] bg-[#F4F7F6] pl-9 pr-4 py-2 text-sm text-[#192F36] placeholder:text-[#718389] focus:outline-none focus:ring-2 focus:ring-[#147D78]"
                />
              </form>
            </div>

            <div className="flex items-center gap-2">
              {isDemoSession && (
                <button
                  type="button"
                  onClick={() => setTourOpen(!tourOpen)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#CFE5DF] bg-[#F0F8F5] hover:bg-[#E7F4F0] px-3 py-2 text-xs font-semibold text-[#105F5B] min-h-[40px]"
                >
                  <Compass className="h-3.5 w-3.5 text-[#147D78]" />
                  <span className="hidden sm:inline">Guided Tour</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setCopilotOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#E7F4F0] hover:bg-[#d5ece5] px-3.5 py-2 text-xs font-semibold text-[#105F5B] transition-colors min-h-[40px]"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#147D78]" />
                <span>AI Copilot</span>
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen((v) => !v);
                    setProfileMenuOpen(false);
                  }}
                  aria-label="Notifications"
                  className="relative flex h-10 w-10 items-center justify-center rounded-full border border-[#E3ECE9] bg-white text-[#192F36] hover:bg-[#F0F8F5]"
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
                        Notifications ({totalNotifs})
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
                          className="block rounded-xl p-2.5 hover:bg-[#F0F8F5]"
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
                          className="block rounded-xl p-2.5 hover:bg-[#F0F8F5]"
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
                        <div className="py-5 text-center text-xs text-[#718389]">
                          You&apos;re all caught up.
                        </div>
                      )}
                    </div>
                    <div className="mt-2 border-t border-[#E3ECE9] pt-2">
                      <Link
                        href="/app/notifications"
                        onClick={() => setNotifOpen(false)}
                        className="block rounded-xl py-1.5 text-center text-xs font-medium text-[#147D78] hover:bg-[#F0F8F5]"
                      >
                        Open Notification Center →
                      </Link>
                    </div>
                  </div>
                )}
              </div>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen((v) => !v);
                    setNotifOpen(false);
                  }}
                  className="flex items-center gap-2 rounded-full border border-[#E3ECE9] bg-white px-2.5 py-1.5 text-xs font-medium text-[#192F36] hover:bg-[#F0F8F5] min-h-[40px]"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#147D78] text-white text-[11px] font-semibold">
                    {user.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="hidden sm:inline">{ROLE_META[role]?.label}</span>
                </button>

                {profileMenuOpen && (
                  <div className="absolute right-0 mt-2 w-64 rounded-2xl border border-[#E3ECE9] bg-white p-2 shadow-lg z-40">
                    <div className="px-3 py-2 border-b border-[#E3ECE9]">
                      <div className="text-xs font-semibold text-[#192F36]">{user.name}</div>
                      <div className="text-[11px] text-[#718389] truncate">{user.email}</div>
                      <div className="text-[11px] font-medium text-[#147D78] mt-0.5">
                        {ROLE_META[role]?.label} • {user.hospital_name}
                      </div>
                    </div>

                    {isDemoSession && (
                      <div className="py-1.5 border-b border-[#E3ECE9]">
                        <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#718389]">
                          Switch Demo Role
                        </div>
                        {(Object.keys(ROLE_META) as Role[]).map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={async () => {
                              setProfileMenuOpen(false);
                              await switchDemoRole(r);
                            }}
                            className={`w-full text-left rounded-xl px-3 py-1.5 text-xs flex items-center justify-between ${
                              role === r
                                ? "bg-[#E7F4F0] font-semibold text-[#105F5B]"
                                : "text-[#192F36] hover:bg-[#F4F7F6]"
                            }`}
                          >
                            <span>{ROLE_META[r].label}</span>
                            <span className="text-[10px] text-[#718389]">
                              {ROLE_META[r].department}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    <Link
                      href="/app/settings"
                      onClick={() => setProfileMenuOpen(false)}
                      className="mt-1 flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-[#192F36] hover:bg-[#F4F7F6]"
                    >
                      <Settings className="h-3.5 w-3.5 text-[#718389]" />
                      <span>Workspace & Profile Settings</span>
                    </Link>

                    {isDemoSession ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setProfileMenuOpen(false);
                            setResetConfirmOpen(true);
                          }}
                          className="w-full flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-[#192F36] hover:bg-[#F4F7F6]"
                        >
                          <RotateCcw className="h-3.5 w-3.5 text-[#147D78]" />
                          <span>Reset Demo</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setProfileMenuOpen(false);
                            exitDemoSession();
                          }}
                          className="w-full flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-red-700 hover:bg-red-50"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          <span>Exit Demo</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          signOut();
                        }}
                        className="w-full flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-red-700 hover:bg-red-50"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Sign out</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        {/* Persistent Judge Demo Banner OR Real Administrative Notice */}
        {isDemoSession ? (
          <div className="border-b border-amber-200 bg-amber-50/95 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
            <div className="flex items-center gap-2 font-medium">
              <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0" />
              <span>
                <strong>INTERACTIVE JUDGE DEMO — SYNTHETIC DATA — ISOLATED ENVIRONMENT</strong>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-amber-300 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                Role: {ROLE_META[role]?.label}
              </span>
              <button
                type="button"
                onClick={() => setResetConfirmOpen(true)}
                className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-white hover:bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset Demo</span>
              </button>
              <button
                type="button"
                onClick={exitDemoSession}
                className="rounded-full bg-amber-900 hover:bg-amber-950 px-2.5 py-0.5 text-[11px] font-semibold text-white"
              >
                Exit Demo
              </button>
            </div>
          </div>
        ) : (
          <div className="border-b border-[#E3ECE9] bg-[#F0F8F5]/70 px-4 sm:px-6 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#105F5B]">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span>
                Administrative discharge-readiness workflow. AI assists with metadata extraction only
                and never authorizes clinical discharge.
              </span>
            </div>
            <span className="font-semibold">{user.hospital_name}</span>
          </div>
        )}

        <main key={pathname} className="flex-1 p-4 sm:p-6 max-w-[1400px] w-full mx-auto animate-page-enter">
          {children}
        </main>
      </div>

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

      {copilotOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="fixed inset-0 bg-black/25" onClick={() => setCopilotOpen(false)} />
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
              {casesList.length === 0 ? (
                <span className="text-xs text-[#718389]">No cases yet</span>
              ) : (
                <select
                  id="copilot-case-select"
                  value={copilotCaseCode || ""}
                  onChange={(e) => setCopilotCaseCode(e.target.value)}
                  className="rounded-lg border border-[#E3ECE9] bg-white px-2.5 py-1.5 text-xs font-medium text-[#192F36]"
                >
                  {casesList.map((c) => (
                    <option key={c.id} value={c.case_code}>
                      {c.case_code} ({c.patient_display_name})
                    </option>
                  ))}
                </select>
              )}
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
                  <div>{m.text}</div>
                  {m.references && m.references.length > 0 && (
                    <div className="mt-2 pt-2 border-t border-[#E3ECE9] flex flex-wrap gap-1.5">
                      {m.references.map((ref) => (
                        <Link
                          key={`${ref.href}-${ref.label}`}
                          href={ref.href}
                          onClick={() => setCopilotOpen(false)}
                          className="rounded-md bg-white border border-[#E3ECE9] px-2 py-0.5 text-[10px] font-semibold text-[#147D78] hover:bg-[#E7F4F0]"
                        >
                          {ref.label}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {copilotLoading && (
                <div className="text-xs text-[#718389] italic">Checking administrative state...</div>
              )}
            </div>

            <div className="px-5 py-3 border-t border-[#E3ECE9] space-y-2.5 bg-white">
              <div className="flex flex-wrap gap-1.5">
                {[
                  "Why is this case blocked?",
                  "Which tasks are overdue?",
                  "What should the coordinator do next?",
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
      <GuidedTour />
      <ConfirmModal
        open={resetConfirmOpen}
        title="Reset your Judge Demo workspace?"
        description="This restores only your isolated demo session to its initial synthetic seed state and deletes any documents you uploaded. Other judges and real hospitals are unaffected."
        confirmLabel="Reset Demo"
        destructive
        onCancel={() => setResetConfirmOpen(false)}
        onConfirm={() => {
          setResetConfirmOpen(false);
          void resetDemoSession();
        }}
      />
    </div>
  );
}
