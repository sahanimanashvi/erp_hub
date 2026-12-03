"use client";

import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import {
  Wallet, Megaphone, ArrowUpRight,
  ClipboardList, UserPlus, CreditCard, GraduationCap, BarChart3, LayoutGrid,
} from "lucide-react";
import { Card, StatCard, statGrid } from "@principal/components/ui";
import { useAuth } from "@principal/lib/auth";
import { useSchools } from "@principal/lib/schools";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { NoticeBody, noticeShowsToday } from "@skolar/ui";

const num = (x: unknown) => (typeof x === "number" ? x : Number(x) || 0);
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

export default function DashboardV2() {
  const { user } = useAuth();
  const { active } = useSchools();
  const name = user?.full_name ?? "Principal";

  const overviewQ = useQuery({ queryKey: ["dashboard", "overview"], queryFn: () => api.analyticsOverview() });
  const noticesQ = useQuery({ queryKey: ["dashboard", "announcements"], queryFn: () => api.announcements() });
  const o = overviewQ.data;
  // What families and staff see today: the API also returns the principal's own
  // disabled, ended and future notices (so Notices can list them), and a notice
  // disabled on Notices must leave this tile too (Principal BUG-358).
  const notices = (noticesQ.data?.items ?? []).filter((n) => noticeShowsToday(n.starts_on, n.ends_on));

  const collected = num(o?.fees.total_collected);
  const billed = num(o?.fees.total_billed);
  const outstanding = num(o?.fees.outstanding);
  const feePct = billed > 0 ? Math.round((collected / billed) * 1000) / 10 : 0;

  const kpis = [
    { label: "Students", value: o?.students ?? 0 },
    { label: "Staff", value: o?.staff ?? 0 },
    { label: "Classes", value: o?.classes ?? 0 },
    { label: "Courses", value: o?.courses ?? 0 },
    { label: "Exam Avg", value: `${o?.exam_avg_pct ?? 0}%` },
    { label: "Notices", value: o?.announcements ?? 0 },
  ];

  // No Quick Actions card: its links are beside Classic Dashboard at the top,
  // except Notices, which repeated View All Notices on the notices panel.
  const topLinks = [
    { href: "/admissions", label: "Admissions", icon: ClipboardList },
    { href: "/staff/add", label: "Add Staff", icon: UserPlus },
    { href: "/billing", label: "Fees", icon: CreditCard },
    { href: "/exam-management/manage-exam", label: "Exams", icon: GraduationCap },
    { href: "/analytics", label: "Reports", icon: BarChart3 },
  ];

  return (
    <div className="space-y-6">
      {/* Hero */}
      <PageTitle>{`Good day, ${name}`}</PageTitle>
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-brand-100 bg-gradient-to-br from-brand-50 to-white p-6">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white/70 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-brand-600"><LayoutGrid className="h-3.5 w-3.5" /> Dashboard v2</div>
          <p className="mt-2 text-sm text-slate-600">An at-a-glance view of {active.name}.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {topLinks.map((q) => (
            <Link key={q.href} href={q.href} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
              <q.icon className="h-4 w-4 text-brand-600" /> {q.label}
            </Link>
          ))}
          <Link href="/dashboard" className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Classic Dashboard <ArrowUpRight className="h-4 w-4" /></Link>
        </div>
      </div>

      {/* KPI band */}
      <div className={statGrid}>
        {kpis.map((k) => (
          <StatCard key={k.label} label={k.label} value={overviewQ.isLoading ? "…" : k.value} />
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Fee snapshot */}
        <Card className="lg:col-span-2">
          <h2 className="font-semibold text-ink-900">Fee Collection <span className="text-sm font-normal text-slate-400">(To date)</span></h2>
          <p className="mt-4 truncate text-2xl font-bold text-ink-900 sm:text-3xl" title={inr(collected)}>{inr(collected)}</p>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 text-sm text-slate-500">
            <span>of {inr(billed)} billed</span><span className="font-medium text-slate-700">{feePct}%</span>
          </div>
          <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.min(feePct, 100)}%` }} />
          </div>
          <div className="mt-5 grid grid-cols-3 gap-2 text-center sm:gap-3">
            {[{ label: "Collected", value: inr(collected), tone: "text-emerald-600" }, { label: "Outstanding", value: inr(outstanding), tone: "text-orange-500" }, { label: "Billed", value: inr(billed), tone: "text-ink-800" }].map((t) => (
              <div key={t.label} className="min-w-0 rounded-xl border border-slate-100 px-1 py-3">
                <p className={`truncate text-[13px] font-bold sm:text-sm ${t.tone}`} title={t.value}>{t.value}</p>
                <p className="truncate text-xs text-slate-500">{t.label}</p>
              </div>
            ))}
          </div>
        </Card>

        {/* Latest notices */}
        <Card>
          <h2 className="font-semibold text-ink-900">Latest Notices</h2>
          {noticesQ.isLoading ? (
            <p className="mt-4 text-sm text-slate-400">Loading notices…</p>
          ) : notices.length === 0 ? (
            <p className="mt-4 text-sm text-slate-400">No notices published yet.</p>
          ) : (
            <div className="mt-4 space-y-4">
              {notices.slice(0, 5).map((n) => (
                <div key={n.id} className="flex items-start gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600"><Megaphone className="h-4 w-4" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-x-2">
                      <p className="text-sm font-semibold text-ink-800">{n.title}</p>
                      <span className="whitespace-nowrap text-xs text-slate-400">{new Date(n.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}</span>
                    </div>
                    <NoticeBody body={n.body} inline className="line-clamp-1 block text-xs text-slate-500" />
                  </div>
                </div>
              ))}
            </div>
          )}
          <Link href="/communication/notice-board" className="mt-5 block rounded-xl border border-slate-200 py-2.5 text-center text-sm font-semibold text-brand-700 transition hover:bg-brand-50">View All Notices</Link>
        </Card>
      </div>
    </div>
  );
}
