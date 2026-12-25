"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BedDouble,
  Bell,
  Building2,
  Calendar,
  CheckSquare,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  FileText,
  FlaskConical,
  HeartPulse,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Package,
  Pill,
  Receipt,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  User,
  UserCog,
  Users,
  X,
} from "lucide-react";
import { getPortalHome, ROLE_META, useRole } from "@/components/providers/role-provider";
import { apiFetch } from "@/lib/api/client";
import type { Role } from "@/types/wardrelay";

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface PortalConfig {
  role: Role;
  title: string;
  loginPath: string;
  accentBg: string;
  accentText: string;
  accentPill: string;
  nav: NavItem[];
}

const PORTAL_CONFIGS: Record<Role, PortalConfig> = {
  administrator: {
    role: "administrator",
    title: "Administrator Portal",
    loginPath: "/admin/login",
    accentBg: "bg-[#147D78]",
    accentText: "text-[#105F5B]",
    accentPill: "bg-[#E7F4F0] text-[#105F5B]",
    nav: [
      { label: "Dashboard", href: "/admin/dashboard", icon: LayoutDashboard },
      { label: "Messages", href: "/admin/messages", icon: Mail },
      { label: "Patients", href: "/admin/patients", icon: Users },
      { label: "Appointments", href: "/admin/appointments", icon: Calendar },
      { label: "Admissions", href: "/admin/admissions", icon: ClipboardList },
      { label: "Beds & Wards", href: "/admin/beds", icon: BedDouble },
      { label: "Departments", href: "/admin/departments", icon: Building2 },
      { label: "Staff", href: "/admin/staff", icon: UserCog },
      { label: "Invitations", href: "/admin/invitations", icon: ShieldCheck },
      { label: "Finance", href: "/admin/finance", icon: BarChart3 },
      { label: "Invoices", href: "/admin/invoices", icon: Receipt },
      { label: "Pharmacy", href: "/admin/pharmacy-overview", icon: Pill },
      { label: "Inventory", href: "/admin/inventory", icon: Package },
      { label: "Analytics", href: "/admin/analytics", icon: BarChart3 },
      { label: "Alerts", href: "/admin/alerts", icon: AlertTriangle },
      { label: "Audit Log", href: "/admin/audit", icon: Activity },
      { label: "Maintenance", href: "/admin/system-maintenance", icon: RefreshCw },
      { label: "Settings", href: "/admin/settings", icon: Settings },
      { label: "Profile", href: "/admin/profile", icon: User },
    ],
  },
  ward_coordinator: {
    role: "ward_coordinator",
    title: "Ward Coordinator Portal",
    loginPath: "/ward-coordinator/login",
    accentBg: "bg-[#0F6E7A]",
    accentText: "text-[#0B525B]",
    accentPill: "bg-cyan-50 text-cyan-900",
    nav: [
      { label: "Dashboard", href: "/ward-coordinator/dashboard", icon: LayoutDashboard },
      { label: "Messages", href: "/ward-coordinator/messages", icon: Mail },
      { label: "Patients", href: "/ward-coordinator/patients", icon: Users },
      { label: "Admissions", href: "/ward-coordinator/admissions", icon: ClipboardList },
      { label: "Beds", href: "/ward-coordinator/beds", icon: BedDouble },
      { label: "Wards", href: "/ward-coordinator/wards", icon: Building2 },
      { label: "Staff Work", href: "/ward-coordinator/staff-work", icon: UserCog },
      { label: "Assignments", href: "/ward-coordinator/assignments", icon: CheckSquare },
      { label: "Tasks", href: "/ward-coordinator/tasks", icon: CheckSquare },
      { label: "Discharges", href: "/ward-coordinator/discharges", icon: ClipboardCheck },
      { label: "Bed Cleaning", href: "/ward-coordinator/bed-cleaning", icon: RefreshCw },
      { label: "Notifications", href: "/ward-coordinator/notifications", icon: Bell },
      { label: "Profile", href: "/ward-coordinator/profile", icon: User },
    ],
  },
  nurse: {
    role: "nurse",
    title: "Nurse Portal",
    loginPath: "/nurse/login",
    accentBg: "bg-emerald-700",
    accentText: "text-emerald-800",
    accentPill: "bg-emerald-50 text-emerald-800",
    nav: [
      { label: "Dashboard", href: "/nurse/dashboard", icon: LayoutDashboard },
      { label: "Messages", href: "/nurse/messages", icon: Mail },
      { label: "My Work", href: "/nurse/my-work", icon: CheckSquare },
      { label: "Ward Board", href: "/nurse/ward-board", icon: BedDouble },
      { label: "Patients", href: "/nurse/patients", icon: Users },
      { label: "Vitals", href: "/nurse/vitals", icon: HeartPulse },
      { label: "Care Plans", href: "/nurse/care-plans", icon: ClipboardList },
      { label: "Nursing Notes", href: "/nurse/nursing-notes", icon: FileText },
      { label: "MAR", href: "/nurse/medication-administration", icon: Pill },
      { label: "Tasks", href: "/nurse/tasks", icon: CheckSquare },
      { label: "Alerts", href: "/nurse/alerts", icon: AlertTriangle },
      { label: "Notifications", href: "/nurse/notifications", icon: Bell },
      { label: "Profile", href: "/nurse/profile", icon: User },
    ],
  },
  clinician: {
    role: "clinician",
    title: "Clinician Portal",
    loginPath: "/clinician/login",
    accentBg: "bg-indigo-700",
    accentText: "text-indigo-800",
    accentPill: "bg-indigo-50 text-indigo-800",
    nav: [
      { label: "Dashboard", href: "/clinician/dashboard", icon: LayoutDashboard },
      { label: "Messages", href: "/clinician/messages", icon: Mail },
      { label: "OPD Queue", href: "/clinician/opd-queue", icon: Calendar },
      { label: "Patients", href: "/clinician/patients", icon: Users },
      { label: "Encounters", href: "/clinician/encounters", icon: Stethoscope },
      { label: "Clinical Notes", href: "/clinician/clinical-notes", icon: FileText },
      { label: "Diagnosis", href: "/clinician/diagnosis", icon: ClipboardList },
      { label: "Prescriptions", href: "/clinician/prescriptions", icon: Pill },
      { label: "Lab Orders", href: "/clinician/lab-orders", icon: FlaskConical },
      { label: "Radiology", href: "/clinician/radiology-orders", icon: Activity },
      { label: "Discharges", href: "/clinician/discharges", icon: ClipboardCheck },
      { label: "Summaries", href: "/clinician/discharge-summary", icon: FileText },
      { label: "Notifications", href: "/clinician/notifications", icon: Bell },
      { label: "Profile", href: "/clinician/profile", icon: User },
    ],
  },
  pharmacy: {
    role: "pharmacy",
    title: "Pharmacy Portal",
    loginPath: "/pharmacy/login",
    accentBg: "bg-teal-700",
    accentText: "text-teal-800",
    accentPill: "bg-teal-50 text-teal-800",
    nav: [
      { label: "Dashboard", href: "/pharmacy/dashboard", icon: LayoutDashboard },
      { label: "Messages", href: "/pharmacy/messages", icon: Mail },
      { label: "Fulfillment", href: "/pharmacy/fulfillment", icon: ClipboardCheck },
      { label: "Prescriptions", href: "/pharmacy/prescriptions", icon: Pill },
      { label: "Inventory", href: "/pharmacy/inventory", icon: Package },
      { label: "Medicines", href: "/pharmacy/medicines", icon: Pill },
      { label: "Batches", href: "/pharmacy/batches", icon: Package },
      { label: "Expiry", href: "/pharmacy/expiry", icon: AlertTriangle },
      { label: "Movements", href: "/pharmacy/stock-movements", icon: RefreshCw },
      { label: "Returns", href: "/pharmacy/returns", icon: Activity },
      { label: "Alerts", href: "/pharmacy/alerts", icon: Bell },
      { label: "Profile", href: "/pharmacy/profile", icon: User },
    ],
  },
  billing: {
    role: "billing",
    title: "Billing Portal",
    loginPath: "/billing/login",
    accentBg: "bg-slate-700",
    accentText: "text-slate-800",
    accentPill: "bg-slate-100 text-slate-800",
    nav: [
      { label: "Dashboard", href: "/billing/dashboard", icon: LayoutDashboard },
      { label: "Messages", href: "/billing/messages", icon: Mail },
      { label: "Patients", href: "/billing/patients", icon: Users },
      { label: "Admissions", href: "/billing/admissions", icon: BedDouble },
      { label: "Invoices", href: "/billing/invoices", icon: Receipt },
      { label: "Room Charges", href: "/billing/room-charges", icon: BedDouble },
      { label: "Pharmacy Charges", href: "/billing/pharmacy-charges", icon: Pill },
      { label: "Insurance", href: "/billing/insurance", icon: ShieldCheck },
      { label: "Payments", href: "/billing/payments", icon: CreditCard },
      { label: "Receipts", href: "/billing/receipts", icon: FileText },
      { label: "Final Billing", href: "/billing/final-billing", icon: ClipboardCheck },
      { label: "Reconciliation", href: "/billing/reconciliation", icon: RefreshCw },
      { label: "Reports", href: "/billing/reports", icon: BarChart3 },
      { label: "Profile", href: "/billing/profile", icon: User },
    ],
  },
  patient: {
    role: "patient",
    title: "Patient Portal",
    loginPath: "/patient/login",
    accentBg: "bg-[#147D78]",
    accentText: "text-[#105F5B]",
    accentPill: "bg-[#E7F4F0] text-[#105F5B]",
    nav: [
      { label: "Dashboard", href: "/patient/dashboard", icon: LayoutDashboard },
      { label: "Appointments", href: "/patient/appointments", icon: Calendar },
      { label: "Book Visit", href: "/patient/book-appointment", icon: Calendar },
      { label: "Medical Records", href: "/patient/medical-records", icon: FileText },
      { label: "Vitals", href: "/patient/vitals", icon: HeartPulse },
      { label: "Prescriptions", href: "/patient/prescriptions", icon: Pill },
      { label: "Reports", href: "/patient/reports", icon: FlaskConical },
      { label: "Bills", href: "/patient/bills", icon: Receipt },
      { label: "Payments", href: "/patient/payments", icon: CreditCard },
      { label: "Discharge Summary", href: "/patient/discharge-summary", icon: ClipboardCheck },
      { label: "Documents", href: "/patient/documents", icon: FileText },
      { label: "Profile", href: "/patient/profile", icon: User },
    ],
  },
};

export function PortalShell({
  expectedRole,
  children,
}: {
  expectedRole: Role;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isDemoSession, authLoading, signOut } = useRole();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [unreadMessages, setUnreadMessages] = useState(0);

  const cfg = PORTAL_CONFIGS[expectedRole];
  const isAuthPage =
    pathname === cfg.loginPath ||
    pathname === "/patient/signup" ||
    pathname === "/patient/forgot-password" ||
    pathname === "/patient/activate" ||
    pathname === "/admin/setup";

  useEffect(() => {
    if (!user || expectedRole === "patient" || isAuthPage) return;
    let active = true;
    const fetchUnread = () => {
      apiFetch<{ unread_count: number }>("/api/v1/hms/department-orders/inbox")
        .then((res) => {
          if (active) setUnreadMessages(res.unread_count || 0);
        })
        .catch(() => {});
    };
    const t = setTimeout(fetchUnread, 0);
    window.addEventListener("wardrelay:orders-updated", fetchUnread);
    return () => {
      active = false;
      clearTimeout(t);
      window.removeEventListener("wardrelay:orders-updated", fetchUnread);
    };
  }, [user, expectedRole, isAuthPage, pathname]);

  if (isAuthPage) {
    return <>{children}</>;
  }

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F7F6] text-sm text-[#718389]">
        Loading {cfg.title}...
      </div>
    );
  }

  // Allow unlinked Google-authenticated patients to render /patient/* so they can link UHID + code
  const isUnlinkedPatient = expectedRole === "patient" && !user;
  const isWrongRole = Boolean(user) && user!.role !== expectedRole;

  if (isWrongRole) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F7F6] p-6">
        <div className="max-w-md w-full rounded-2xl border border-[#E3ECE9] bg-white p-7 text-center space-y-4 shadow-sm">
          <ShieldAlert className="h-9 w-9 text-amber-600 mx-auto" />
          <h1 className="text-xl font-semibold text-[#192F36]">Access restricted</h1>
          <p className="text-sm text-[#718389]">
            You are signed in as <strong>{ROLE_META[user!.role]?.label}</strong>. This area is
            restricted to <strong>{ROLE_META[expectedRole]?.label}</strong> accounts.
          </p>
          <div className="flex flex-col gap-2 pt-2">
            <button
              type="button"
              onClick={() => router.push(getPortalHome(user!.role))}
              className="min-h-[42px] rounded-xl bg-[#147D78] hover:bg-[#105F5B] text-white text-sm font-semibold"
            >
              Go to my {ROLE_META[user!.role]?.label} Portal
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="min-h-[42px] rounded-xl border border-[#E3ECE9] bg-white hover:bg-[#F4F7F6] text-sm font-medium text-[#192F36]"
            >
              Sign out &amp; switch account
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!user && !isUnlinkedPatient) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F7F6] p-6">
        <div className="max-w-md w-full rounded-2xl border border-[#E3ECE9] bg-white p-7 text-center space-y-4 shadow-sm">
          <h1 className="text-lg font-semibold text-[#192F36]">Sign in required</h1>
          <p className="text-sm text-[#718389]">Please sign in through the {cfg.title}.</p>
          <Link
            href={cfg.loginPath}
            className="inline-flex min-h-[42px] items-center justify-center rounded-xl bg-[#147D78] px-5 text-sm font-semibold text-white"
          >
            Go to {cfg.title} Sign In
          </Link>
        </div>
      </div>
    );
  }

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="p-4 border-b border-[#E3ECE9]">
        <Link href={cfg.nav[0].href} className="flex items-center gap-2.5">
          <span className={`flex h-9 w-9 items-center justify-center rounded-xl text-white font-bold ${cfg.accentBg}`}>
            W
          </span>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#192F36] truncate">WardRelay AI</div>
            <div className="text-[11px] text-[#718389] truncate">{cfg.title}</div>
          </div>
        </Link>
        {user && (
          <div className="mt-3 rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] px-3 py-2 text-[11px]">
            <div className="font-semibold text-[#192F36] truncate">{user.hospital_name}</div>
            <div className="text-[#718389] truncate">{ROLE_META[user.role]?.label} • {user.department}</div>
          </div>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto p-3 space-y-0.5" aria-label={`${cfg.title} navigation`}>
        {cfg.nav.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || (item.href !== cfg.nav[0].href && pathname.startsWith(item.href + "/"));
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium transition-colors ${
                active ? cfg.accentPill : "text-[#718389] hover:bg-[#F0F8F5] hover:text-[#192F36]"
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate flex-1">{item.label}</span>
              {item.label === "Messages" && unreadMessages > 0 && (
                <span className="rounded-full bg-[#147D78] text-white px-1.5 py-0.5 text-[10px] font-bold leading-none">
                  {unreadMessages}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="p-3 border-t border-[#E3ECE9] space-y-1.5">
        {expectedRole !== "patient" && (
          <Link
            href="/app/dashboard"
            className="flex items-center gap-2 rounded-xl border border-[#E3ECE9] bg-[#F4F7F6] hover:bg-[#E7F4F0] px-3 py-2 text-xs font-medium text-[#192F36]"
          >
            <ClipboardCheck className="h-3.5 w-3.5 text-[#147D78]" />
            <span>Discharge Readiness Hub</span>
          </Link>
        )}
        <button
          type="button"
          onClick={() => void signOut()}
          className="w-full flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-[#718389] hover:bg-red-50 hover:text-red-700"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F4F7F6] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col border-r border-[#E3ECE9] bg-white sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/30" onClick={() => setMobileOpen(false)} />
          <div className="relative w-72 max-w-[85vw] bg-white h-full shadow-xl">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-3 p-1.5 rounded-lg text-[#718389] hover:bg-[#F4F7F6]"
              aria-label="Close portal menu"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 border-b border-[#E3ECE9] bg-white/95 backdrop-blur px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-[#E3ECE9] text-[#192F36]"
              aria-label="Open portal menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <span className={`hidden sm:inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${cfg.accentPill}`}>
              {cfg.title}
            </span>
            {isDemoSession && (
              <span className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-0.5 truncate">
                INTERACTIVE JUDGE DEMO — SYNTHETIC DATA
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs">
            {user && (
              <span className="hidden sm:inline text-[#718389] truncate max-w-[200px]">
                {user.name}
              </span>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
