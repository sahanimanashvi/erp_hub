"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import Link from "@super-admin/link";
import { usePathname, useRouter } from "@super-admin/navigation";
import {
  BarChart3,
  Bell,
  Building2,
  ChevronDown,
  Cog,
  CreditCard,
  Cpu,
  GraduationCap,
  LayoutDashboard,
  LibraryBig,
  LifeBuoy,
  PackageCheck,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
  Megaphone,
} from "lucide-react";
import { cn, shellAside, shellNavActive, shellNavIdle } from "@skolar/ui";
import { SECTIONS, GROUP_ORDER } from "@/app/(super-admin)/super-admin/(app)/setup/config";
import { usePermissions } from "@super-admin/lib/permissions";

// Platform module keys that gate the Super Admin nav. A real Super Admin holds
// them all (implicit-all), so nothing is hidden for them; a delegated platform
// operator with a limited role only sees what their permissions allow. Unmapped
// items are always shown.
const MODULE_BY_HREF: Record<string, string> = {
  "/schools": "schools",
  "/subscriptions": "subscriptions",
  "/servers": "schools",
  "/billing": "subscriptions",
  "/modules": "subscriptions",
  "/reports": "reports",
  "/security": "audit",
};
const nav = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/schools", label: "Schools", icon: Building2 },
  { href: "/servers", label: "Servers", icon: Server },
  { href: "/subscriptions", label: "Subscriptions", icon: PackageCheck },
  { href: "/billing", label: "Billing", icon: CreditCard },
  { href: "/modules", label: "Modules", icon: GraduationCap },
  { href: "/support", label: "Support Tickets", icon: LifeBuoy },
  { href: "/communication", label: "Communication", icon: Bell },
  { href: "/security", label: "Security & Audit", icon: ShieldCheck },
  { href: "/ai/usage", label: "AI Usage", icon: Sparkles },
  { href: "/ai", label: "AI Models & Keys", icon: Cpu },
  // Platform content, not a school's: the syllabus and notes every school
  // on a board reads, so it sits with the platform pages, not the per-school ones.
  { href: "/content-library", label: "Content Library", icon: LibraryBig },
  // Lives on the website itself and opens with an access key rather than
  // this portal's login, so the marketing team can reach it without a
  // super-admin account.
  { href: "https://skolarbot.com/admin", label: "Marketing", icon: Megaphone },
];

// Reports module categories (platform) — navigable from the sidebar; each opens
// /reports/<key>, where that category's report types + generator live.
const reportCategories: { key: string; label: string }[] = [
  { key: "platform_overview", label: "Platform Overview" },
  { key: "tenants", label: "Schools" },
  { key: "subscription_revenue", label: "Subscription & Revenue" },
  { key: "module_usage", label: "Module Usage" },
  { key: "user_activity", label: "User Activity" },
  { key: "school_health", label: "School Health" },
  { key: "support_tickets", label: "Support Tickets" },
  { key: "comm_delivery", label: "Communication Delivery" },
  { key: "security_audit", label: "Security & Audit" },
  { key: "api_integration", label: "API / Integration" },
  { key: "service_health", label: "Service Health" },
  { key: "custom_platform", label: "Custom Reports" },
];

const navItem = (active: boolean) =>
  cn(
    "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition",
    active ? shellNavActive : shellNavIdle,
  );

export function Sidebar({
  open = false,
  onClose,
}: {
  /** Mobile drawer state. On lg+ the sidebar is always visible and these are unused. */
  open?: boolean;
  onClose?: () => void;
} = {}) {
  const pathname = usePathname();
  const router = useRouter();
  const { can } = usePermissions();
  const visible = (mod: string | undefined) => !mod || can(`${mod}.view`);
  // Each section declares the module it opens (see setup/config), so this gate
  // and the gate on its destination page agree.
  const setupSections = SECTIONS.filter((s) => visible(s.module));
  const onSetup = pathname === "/setup" || pathname.startsWith("/setup/");
  // At /setup (overview) nothing is highlighted; only a /setup/<key> route highlights its item.
  const activeKey = pathname.startsWith("/setup/") ? pathname.split("/")[2] : undefined;
  const [setupOpen, setSetupOpen] = useState(onSetup);
  // One item is lit: the one whose href is the longest prefix of the path. A
  // plain prefix test lit both "AI Models & Keys" (/ai) and "AI Usage"
  // (/ai/usage) on /ai/usage (BUG-004).
  const navItems = nav.filter((item) => visible(MODULE_BY_HREF[item.href]));
  const activeHref = navItems
    .filter((item) => pathname === item.href || pathname.startsWith(item.href + "/"))
    .reduce<string | undefined>((best, item) => (!best || item.href.length > best.length ? item.href : best), undefined);
  // Only the Reports categories that hold a built report, as on the principal's
  // sidebar: School Health, Support Tickets, Communication Delivery, API,
  // Service Health and Custom Reports each opened on tiles that said "not built
  // yet". Driven by the catalog's live flags, so a category comes back the day
  // a report in it is built. Same query key as the Reports page; until it
  // answers, every category is listed.
  const reportCatalog = useQuery({ queryKey: ["reports", "catalog"], queryFn: () => api.reportsCatalog(), enabled: can("reports.view") });
  const shownReportCategories = reportCatalog.data
    ? reportCategories.filter((c) => reportCatalog.data.categories.some((k) => k.key === c.key && k.reports.some((r) => r.live)))
    : reportCategories;
  const onReports = pathname === "/reports" || pathname.startsWith("/reports/");
  const [reportsOpen, setReportsOpen] = useState(onReports);

  return (
    <>
      {/* Backdrop — mobile only. Tapping it dismisses the drawer. */}
      <div
        onClick={onClose}
        aria-hidden
        className={cn(
          "fixed inset-0 z-40 bg-slate-900/40 transition-opacity lg:hidden",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      />
      <aside
        className={cn(
          // Below lg this is an off-canvas drawer; from lg it is the static rail
          // the layout already reserves space for with `lg:pl-64`.
          `fixed inset-y-0 left-0 z-50 flex w-64 flex-col ${shellAside}`,
          "transition-transform duration-200 lg:translate-x-0 lg:transition-none",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
      <div className="flex h-16 items-center gap-2.5 px-6">
        <img src="/skolarbot-mark-portal.png" alt="Skolar Bot" loading="eager" className="h-9 w-9 shrink-0 object-contain" />
        <div className="leading-tight">
          <span className="block text-lg font-bold text-ink-900">Skolar <span className="text-[#0c77f7]">Bot</span></span>
          <span className="block text-xs font-medium text-brand-500">Super Admin</span>
        </div>
      </div>
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {navItems.map((item) => {
          const active = item.href === activeHref;
          return (
            <Link key={item.href} href={item.href} className={navItem(active)}>
              <item.icon className="h-5 w-5" />
              {item.label}
            </Link>
          );
        })}

        {/* Reports — collapsible module; categories open /reports/<key> */}
        {can("reports.view") && (
          <div>
            <button type="button" onClick={() => { setReportsOpen(true); router.push("/reports"); }} className={cn(navItem(onReports), "w-full")}>
              <BarChart3 className="h-5 w-5" />
              <span className="flex-1 text-left">Reports</span>
              <ChevronDown onClick={(e) => { e.stopPropagation(); setReportsOpen((v) => !v); }} className={cn("h-4 w-4 shrink-0 text-slate-400 transition", reportsOpen && "rotate-180")} />
            </button>
            {reportsOpen && (
              <div className="mt-1 space-y-0.5 pb-1 pl-3">
                {shownReportCategories.map((cat) => {
                  const href = `/reports/${cat.key}`;
                  const active = pathname === href || (cat.key === "platform_overview" && pathname === "/reports");
                  return (
                    <Link key={cat.key} href={href}
                      className={cn("flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition",
                        active ? "bg-brand-50 font-semibold text-brand-700" : "text-slate-500 hover:bg-brand-50 hover:text-brand-700")}>
                      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", active ? "bg-brand-600" : "bg-slate-300")} />
                      {cat.label}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Platform Setup — collapsible group; sections expand right below the button.
            Hidden entirely when no section inside it is visible, so the group cannot
            lead to an overview with nothing on it. */}
        {setupSections.length > 0 && (
        <div>
          <button type="button" onClick={() => { setSetupOpen(true); router.push("/setup"); }} className={cn(navItem(pathname === "/setup"), "w-full")}>
            <Cog className="h-5 w-5" />
            <span className="flex-1 text-left">Platform Setup</span>
            <ChevronDown onClick={(e) => { e.stopPropagation(); setSetupOpen((v) => !v); }} className={cn("h-4 w-4 shrink-0 text-slate-400 transition", setupOpen && "rotate-180")} />
          </button>
          {setupOpen && (
            <div className="mt-1 space-y-3 pb-1 pl-3">
              {GROUP_ORDER.map((group) => {
                const items = setupSections.filter((s) => s.group === group);
                if (items.length === 0) return null;
                return (
                <div key={group}>
                  <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">{group}</p>
                  <div className="space-y-0.5">
                    {items.map((s) => {
                      const active = onSetup && activeKey === s.key;
                      return (
                        <Link
                          key={s.key}
                          href={`/setup/${s.key}`}
                          className={cn(
                            "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition",
                            active ? "bg-brand-50 font-semibold text-brand-700" : "text-slate-500 hover:bg-brand-50 hover:text-brand-700",
                          )}
                        >
                          <span className={active ? "text-brand-600" : "text-slate-400"}>{s.icon}</span>
                          {s.label}
                        </Link>
                      );
                    })}
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
        )}

        {/* Gated on the same module as its Setup counterpart (/setup/platform),
            which points here — one of the two being visible without the other
            would offer a way in that the other had already ruled out. */}
        {visible("platform") && (
          <Link href="/settings" className={navItem(pathname === "/settings")}>
            <Settings className="h-5 w-5" />
            System Settings
          </Link>
        )}
      </nav>
      </aside>
    </>
  );
}
