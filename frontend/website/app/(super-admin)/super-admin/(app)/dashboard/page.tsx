"use client";

import { useMemo, useState } from "react";
import Link from "@super-admin/link";
import { useRouter } from "@super-admin/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Building2,
  CalendarClock,
  CheckCircle2,
  Download,
  FileClock,
  IndianRupee,
  LifeBuoy,
  Loader2,
  Plus,
  SlidersHorizontal,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { api, cp } from "@skolar/api";
import { inPortal } from "@/lib/portal-nav";
import { Badge } from "@super-admin/components/ui";
import { DataUnavailable } from "@super-admin/components/actions";
import { DashCard as Card, DashHeading, DashWash, StatTile, dashGhostBtn, dashPanelTitle, dashPrimaryBtn } from "@skolar/ui";

/** Paise (how the control plane keeps money) to "₹1,23,456". */
function money(paise: number | null | undefined): string {
  return `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round((paise ?? 0) / 100))}`;
}

// The tiles are plain anchors (so middle-click works), which the portal's Link
// would otherwise prefix for us.
const BILLING = inPortal("/super-admin", "/billing");

// "Create School" used to sit here beside the header's "Add School", and both
// only opened the Schools list (BUG-002). Adding a school is the header button,
// which opens the Add School form itself.
const controlCenter = [
  { href: "/subscriptions", label: "Manage Plans", icon: SlidersHorizontal },
  { href: "/billing", label: "Review Dues", icon: Wallet },
  { href: "/support", label: "Support Desk", icon: LifeBuoy },
  { href: "/security", label: "Audit Logs", icon: FileClock },
];

// The services the health rail reports on, mapped to the names the backend uses
// in its /health payload. This panel used to be five hardcoded "Online" rows —
// it asserted the platform was up without ever asking it.
const HEALTH_SERVICES: { label: string; key: string }[] = [
  { label: "Auth", key: "auth-service" },
  { label: "Tenancy", key: "tenancy-service" },
  { label: "ERP", key: "erp-service" },
  { label: "Payments", key: "payment-service" },
  { label: "Communication", key: "comm-service" },
  { label: "Analytics", key: "analytics-service" },
  { label: "AI Engine", key: "ai-service" },
];

// The three plans every install starts with keep their colours; any plan the
// super admin adds takes the next from the rest.
const PLAN_BARS: Record<string, string> = {
  enterprise: "bg-brand-600", premium: "bg-cyan-500", basic: "bg-amber-500",
};
const MORE_BARS = ["bg-emerald-500", "bg-violet-500", "bg-rose-500", "bg-sky-500", "bg-lime-500"];

// /api/analytics/platform names the sources it could not read; the three
// cards it feeds come from tenancy's platform stats.
// The analytics sources these cards read: schools, active schools and users all
// come from tenancy's stats. Other sources (erp, lms, payments) feed nothing here,
// so their outage is not this page's to report.
const CARD_SOURCES = ["tenancy"];

function statusTone(status: string): "green" | "amber" | "brand" | "slate" {
  const s = status.toLowerCase();
  if (s === "active") return "green";
  if (s === "trial") return "brand";
  if (s === "suspended" || s === "due" || s === "past_due") return "amber";
  return "slate";
}
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "—");

export default function DashboardPage() {
  const router = useRouter();
  // The Dashboard is always platform-wide. A school picked in the Topbar
  // re-scopes the token, so these read sources no school narrows: analytics
  // drops the school before its fan-out (BUG-008), and the control plane's
  // tables carry no school scope at all.
  const analyticsQ = useQuery({ queryKey: ["platform-analytics"], queryFn: () => api.platformAnalytics() });
  // What schools pay the platform, and the directory behind Plan Mix and the
  // schools list. That list used to be tenancy's first 100 schools, which both
  // capped the counts and shrank to one school once one was picked.
  const revQ = useQuery({ queryKey: ["cp-revenue"], queryFn: cp.revenue });
  // Re-probe every 30s so the rail reflects a service that falls over while the
  // dashboard is open, rather than only at page load.
  const healthQ = useQuery({ queryKey: ["platform-health"], queryFn: () => api.platformHealth(), refetchInterval: 30_000 });
  const [planFilter, setPlanFilter] = useState("");

  const o = analyticsQ.data;
  const rev = revQ.data;
  const t = rev?.totals;
  // Archived tenants are soft-deleted; /schools leaves them out, so this does too.
  const schools = useMemo(() => (rev?.schools ?? []).filter((s) => s.status !== "archived"), [rev]);

  // When analytics is unreachable every figure below is unknown, not zero. This
  // page used to render 0 schools / ₹0 revenue on a total outage, which is
  // visually identical to a platform that has no tenants and no money — the
  // operator would conclude the business had collapsed rather than that a
  // service was down. A partial outage is named the same way: the response
  // lists the sources it could not read (absent on an older backend).
  const unavailable: string[] = ((o as { unavailable?: string[] } | undefined)?.unavailable ?? []).filter((u) => CARD_SOURCES.includes(u));
  const analyticsDown = analyticsQ.isError;
  const statsDown = analyticsDown || unavailable.length > 0;
  const revDown = revQ.isError;
  const NA = "—";
  const stats = [
    { label: "Total Schools", value: statsDown ? NA : (o?.schools ?? 0), icon: <Building2 className="h-6 w-6" />, tone: "violet" as const, delta: "Live on the platform", loading: analyticsQ.isLoading },
    { label: "Active Schools", value: statsDown ? NA : (o?.active_schools ?? 0), icon: <CheckCircle2 className="h-6 w-6" />, tone: "emerald" as const, delta: "Currently live", loading: analyticsQ.isLoading },
    { label: "Platform Users", value: statsDown ? NA : (o?.users ?? 0), icon: <Users className="h-6 w-6" />, tone: "sky" as const, delta: "People across all tenants", loading: analyticsQ.isLoading },
    // What schools have paid the platform — no longer the schools' own student fees.
    { label: "Collected", value: revDown ? NA : money(t?.collected_this_month), icon: <IndianRupee className="h-6 w-6" />, tone: "emerald" as const, delta: t ? `This month · ${money(t.collected_total)} to date` : "This month", loading: revQ.isLoading, href: BILLING },
    { label: "Overdue", value: revDown ? NA : money(t?.overdue_amount), icon: <Wallet className="h-6 w-6" />, tone: "amber" as const, delta: t ? `${t.overdue_schools} school${t.overdue_schools === 1 ? "" : "s"} past their paid-until date` : "Schools past due", loading: revQ.isLoading, href: BILLING },
    // BUG-003: plans running out, and already run out.
    { label: "Plans Expiring", value: revDown ? NA : (t?.expiring_schools ?? 0), icon: <CalendarClock className="h-6 w-6" />, tone: "rose" as const, delta: t ? `Within ${rev?.expiring_days ?? 30} days · ${t.expired_schools} already expired` : "Within 30 days", loading: revQ.isLoading, href: BILLING },
  ];

  // Loaded services report Online; a service the backend recorded as failed
  // reports Down with its reason; if the probe itself fails, nothing is claimed.
  const healthRows = useMemo(() => {
    const loaded = new Set(healthQ.data?.loaded ?? []);
    const failed = healthQ.data?.failed ?? {};
    return HEALTH_SERVICES.map((s) => {
      if (healthQ.isLoading) return { ...s, value: "…", tone: "slate" as const, title: "" };
      if (healthQ.isError) return { ...s, value: "Unknown", tone: "slate" as const, title: "The backend health probe could not be reached." };
      if (failed[s.key]) return { ...s, value: "Down", tone: "amber" as const, title: String(failed[s.key]) };
      return loaded.has(s.key)
        ? { ...s, value: "Online", tone: "green" as const, title: "" }
        : { ...s, value: "Not loaded", tone: "slate" as const, title: "This service is not mounted on the backend." };
    });
  }, [healthQ.data, healthQ.isLoading, healthQ.isError]);

  // Every plan, including ones no school is on yet (BUG-009..013): count and
  // share, paying vs trial, and what the plan brings in a month.
  const planMix = useMemo(() => {
    let extra = 0;
    return (rev?.plans ?? []).map((p) => ({
      ...p,
      pct: schools.length ? Math.round((p.schools / schools.length) * 100) : 0,
      bar: PLAN_BARS[p.code] ?? MORE_BARS[extra++ % MORE_BARS.length],
    }));
  }, [rev, schools.length]);
  const filterPlan = planMix.find((p) => p.code === planFilter);
  const listed = planFilter ? schools.filter((s) => s.plan_code === planFilter) : schools;

  return (
    <DashWash>
      <DashHeading
        title="Super Admin Dashboard"
        subtitle="Manage multiple school ERP tenants, subscriptions, access, billing, support, and security."
        action={
          <div className="flex flex-wrap items-center gap-3">
            <Link href="/schools?new=1" className={dashPrimaryBtn}>
              <Plus className="h-4 w-4" /> Add School
            </Link>
            <Link href="/reports" className={dashGhostBtn}>
              <Download className="h-4 w-4" /> Export Report
            </Link>
          </div>
        }
      />

      {/* KPI row + System Health rail */}
      <div className="grid gap-6 xl:grid-cols-[1fr_260px]">
        <div className="space-y-6">
          {(analyticsDown || unavailable.length > 0) && (
            <DataUnavailable
              title="Platform analytics are unavailable"
              detail={analyticsDown
                ? "The school and user figures could not be read, so none is shown. This is a service problem — it does not mean the platform has no schools or users."
                : `Could not read: ${unavailable.join(", ")}. Figures that depend on it show a dash rather than a zero that would look real.`}
              onRetry={() => analyticsQ.refetch()}
              retrying={analyticsQ.isFetching}
            />
          )}
          {revDown && (
            <DataUnavailable
              title="Platform billing is unavailable"
              detail="Plan prices, payments and the school directory could not be read, so the money, expiry and plan figures are not shown. They are not zero."
              onRetry={() => revQ.refetch()}
              retrying={revQ.isFetching}
            />
          )}
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {stats.map((s) => (
              <StatTile key={s.label} label={s.label} value={s.value} icon={s.icon} tone={s.tone} delta={s.delta} loading={s.loading} href={s.href} onNavigate={router.push} />
            ))}
          </div>

          {/* Control Center */}
          <Card>
            <div className="mb-5">
              <h2 className={dashPanelTitle}>Control Center</h2>
              <p className="mt-1 text-sm text-slate-500">Fast actions for platform operations.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {controlCenter.map((item) => (
                <Link key={item.label} href={item.href} className="group flex flex-col items-center justify-center gap-3 rounded-2xl border border-slate-100 bg-white p-5 text-center transition hover:-translate-y-0.5 hover:border-brand-200 hover:bg-brand-50 hover:shadow-soft">
                  <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-brand-100 to-brand-50 text-brand-600 shadow-sm transition group-hover:bg-white">
                    <item.icon className="h-5 w-5" />
                  </span>
                  <span className="text-sm font-semibold text-ink-800">{item.label}</span>
                </Link>
              ))}
            </div>
          </Card>
        </div>

        {/* System Health */}
        <Card>
          <div className="flex items-baseline justify-between">
            <h2 className={dashPanelTitle}>System Health</h2>
            <button
              onClick={() => healthQ.refetch()}
              disabled={healthQ.isFetching}
              className="text-xs font-semibold text-brand-600 transition hover:text-brand-700 disabled:opacity-50"
            >
              {healthQ.isFetching ? "Checking…" : "Re-check"}
            </button>
          </div>
          <div className="mt-5 space-y-3">
            {healthRows.map((item) => (
              <div key={item.label} className="flex items-center justify-between" title={item.title}>
                <span className="text-sm font-medium text-slate-700">{item.label}</span>
                <Badge tone={item.tone}>{item.value}</Badge>
              </div>
            ))}
          </div>
          {healthQ.isError && (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-700">
              The health probe itself could not be reached, so no service state below is known.
            </p>
          )}
          <p className="mt-4 text-xs text-slate-400">
            Read from the backend&apos;s own health probe. Backup state is not shown — nothing schedules or records backups.
          </p>
        </Card>
      </div>

      {/* Schools Overview + Plan Mix */}
      <div className="mt-6 grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className={dashPanelTitle}>Schools Overview</h2>
              {filterPlan && (
                <button
                  onClick={() => setPlanFilter("")}
                  title="Show every plan"
                  className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-100"
                >
                  Plan: {filterPlan.name} <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <Link href="/schools" className="text-xs font-semibold text-brand-600 transition hover:text-brand-700">View all →</Link>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[420px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="rounded-l-xl bg-slate-50/80 px-3 py-2.5 font-semibold">School</th>
                  <th className="bg-slate-50/80 px-3 py-2.5 font-semibold">Slug</th>
                  <th className="bg-slate-50/80 px-3 py-2.5 font-semibold">Plan</th>
                  <th className="rounded-r-xl bg-slate-50/80 px-3 py-2.5 text-right font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {revQ.isLoading ? (
                  <tr><td colSpan={4} className="py-8 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
                ) : revDown ? (
                  <tr><td colSpan={4} className="px-3 py-6 text-sm text-rose-600">
                    Couldn&apos;t load the school directory — this is not the same as having no schools.{" "}
                    <button onClick={() => revQ.refetch()} className="font-semibold underline">Retry</button>
                  </td></tr>
                ) : listed.length === 0 ? (
                  <tr><td colSpan={4} className="py-8 text-center text-sm text-slate-400">
                    {filterPlan ? `No school is on ${filterPlan.name}.` : "No schools yet — add one to get started."}
                  </td></tr>
                ) : listed.slice(0, 8).map((s) => (
                  <tr key={s.school_id} className="border-t border-slate-100/80 transition hover:bg-brand-50/40">
                    <td className="px-3 py-3 font-medium text-ink-800">
                      <Link href={`/schools?tenant=${encodeURIComponent(s.slug)}`} className="hover:text-brand-700 hover:underline">{s.name}</Link>
                    </td>
                    <td className="px-3 py-3 font-mono text-xs text-slate-500">{s.slug}</td>
                    <td className="px-3 py-3 text-ink-700">{s.plan_name}{s.subscription_status === "trialing" ? " (trial)" : ""}</td>
                    <td className="px-3 py-3 text-right"><Badge tone={statusTone(s.status)}>{cap(s.status)}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {listed.length > 8 && (
              <p className="mt-3 text-xs text-slate-400">
                Showing 8 of {listed.length}. <Link href="/schools" className="font-semibold text-brand-600 hover:text-brand-700">View all</Link>
              </p>
            )}
          </div>
        </Card>

        <Card>
          <h2 className={dashPanelTitle}>Plan Mix</h2>
          <p className="mt-1 text-xs text-slate-400">
            Across the {schools.length} live school{schools.length === 1 ? "" : "s"} — archived excluded. Click a plan to list its schools.
          </p>
          {revQ.isLoading ? (
            <p className="mt-4 flex justify-center text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /></p>
          ) : revDown ? (
            <p className="mt-4 text-sm text-slate-400">Plans could not be read.</p>
          ) : planMix.length === 0 ? (
            <p className="mt-4 text-sm text-slate-400">No plans yet. Create one under Subscriptions.</p>
          ) : (
            <div className="mt-4 space-y-2">
              {planMix.map((p) => {
                const on = p.code === planFilter;
                return (
                  <button
                    key={p.code}
                    onClick={() => setPlanFilter(on ? "" : p.code)}
                    aria-pressed={on}
                    title={on ? "Show every plan" : `List the schools on ${p.name}`}
                    className={`block w-full rounded-xl px-2.5 py-2 text-left transition ${on ? "bg-brand-50 ring-1 ring-brand-200" : "hover:bg-slate-50"}`}
                  >
                    <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
                      <span className="font-medium text-slate-700">
                        {p.name} · {p.schools} school{p.schools === 1 ? "" : "s"}{!p.active ? " · retired" : ""}
                      </span>
                      <span className="tabular-nums text-slate-500">{p.pct}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                      <div className={`h-full rounded-full ${p.bar}`} style={{ width: `${p.pct}%` }} />
                    </div>
                    <div className="mt-1 flex justify-between gap-2 text-xs text-slate-400">
                      <span>{p.paid} paid + {p.trial} trial</span>
                      <span className="tabular-nums">{money(p.mrr)}/month</span>
                    </div>
                  </button>
                );
              })}
              {t && (
                <p className="px-2.5 pt-1 text-xs text-slate-500">
                  MRR {money(t.mrr)} from {t.paying_schools} paying school{t.paying_schools === 1 ? "" : "s"}; trials are not counted.
                </p>
              )}
            </div>
          )}
        </Card>
      </div>
    </DashWash>
  );
}
