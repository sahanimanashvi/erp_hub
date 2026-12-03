"use client";

import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import {
  BookMarked,
  CalendarDays,
  FileText,
  Loader2,
  Megaphone,
  Bell,
  Users,
  UsersRound,
} from "lucide-react";
import { useAuth } from "@principal/lib/auth";
import { useDashboardConfig } from "@principal/lib/dashboard-config";
import { DashCard as Card, DashWash, NoticeBody, dashFootLink, dashPanelTitle, noticeShowsToday } from "@skolar/ui";
import { dashboardStatGrid } from "@principal/components/ui";
import { PageTitle } from "@principal/components/shell/PageTitle";

// ---- helpers -------------------------------------------------------------
const inr = (v: string | number) => {
  const n = typeof v === "string" ? parseFloat(v) : v;
  return "₹" + (Number.isFinite(n) ? n : 0).toLocaleString("en-IN");
};
const num = (v: string | number | null | undefined) => {
  const n = typeof v === "string" ? parseFloat(v) : v ?? 0;
  return Number.isFinite(n as number) ? (n as number) : 0;
};

// No Quick Actions card: Generate Report and Add Homework moved to the top; the
// rest repeated links already on the page (View Attendance, View All Notices,
// Open Calendar, the Students tile, View Fee Details, View All Communications).
const topActions = [
  { label: "Generate Report", href: "/analytics", icon: FileText },
  // Homework has its own create page.
  { label: "Add Homework", href: "/homework/create", icon: BookMarked },
];

const noticeAccents = ["bg-brand-50 text-brand-600", "bg-blue-50 text-blue-600", "bg-amber-50 text-amber-600"];

function EmptyState({ label }: { label: string }) {
  return <div className="grid place-items-center py-8 text-center text-sm text-slate-400">{label}</div>;
}

// A KPI value that shows a spinner while its query loads.
/** The greeting for the hour the reader is actually reading at. */
function greeting(hour: number): string {
  if (hour < 12) return "Good Morning";
  if (hour < 17) return "Good Afternoon";
  return "Good Evening";
}

export default function DashboardPage() {
  const { user, activeSchool } = useAuth();
  const name = user?.full_name ?? "Principal";
  const schoolName = activeSchool?.school_name ?? "your school";

  // Which widgets this school has switched on in Configuration > Dashboard
  // Configuration. Everything is on until a saved row says otherwise.
  const { show } = useDashboardConfig();

  // ---- real backend data (via the analytics aggregator + comm service) ----
  const overviewQ = useQuery({ queryKey: ["dashboard", "overview"], queryFn: () => api.analyticsOverview() });
  const academicQ = useQuery({ queryKey: ["dashboard", "academic"], queryFn: () => api.analyticsAcademic() });
  const riskQ = useQuery({ queryKey: ["dashboard", "early-warning"], queryFn: () => api.earlyWarning() });
  const noticesQ = useQuery({ queryKey: ["dashboard", "announcements"], queryFn: () => api.announcements() });
  // Events and holidays as one dated list, the same one every portal's Academic
  // Calendar reads. The panel used to say no events module was connected,
  // while Communication > Events entries sat on every calendar (XP-045).
  const calendarQ = useQuery({ queryKey: ["dashboard", "academic-calendar"], queryFn: () => api.academicCalendar() });
  const staffQ = useQuery({ queryKey: ["dashboard", "staff"], queryFn: () => api.staff() });

  // Attendance for the most recent marked day (students).
  const attDateQ = useQuery({ queryKey: ["dashboard", "attDate"], queryFn: () => api.attendanceLatestDate("student") });
  const attDate = attDateQ.data?.date ?? null;
  const attQ = useQuery({
    queryKey: ["dashboard", "attendance", attDate],
    queryFn: () => api.attendanceSummary(attDate as string, "student"),
    enabled: !!attDate,
  });
  const att = attQ.data;
  const attSegments = att && att.total > 0
    ? [
        { label: "Present", value: `${att.present} (${att.present_pct}%)`, color: "#10b981", pct: Math.round((att.present / att.total) * 100) },
        { label: "Absent", value: `${att.absent} (${Math.round((att.absent / att.total) * 100)}%)`, color: "#f97316", pct: Math.round((att.absent / att.total) * 100) },
        { label: "Late", value: `${att.late} (${Math.round((att.late / att.total) * 100)}%)`, color: "#0054F8", pct: Math.round((att.late / att.total) * 100) },
      ]
    : [];

  const o = overviewQ.data;

  // Teachers = staff whose designation names a teaching role; total staff from the aggregate.
  const teacherCount = staffQ.data
    ? staffQ.data.items.filter((s) => /teacher|faculty|hod|principal/i.test(s.designation)).length
    : null;

  // The heading said "Good Morning" at ten at night: the greeting was a
  // constant. It reads the browser's own hour, so it is the reader's evening
  // that decides it, not the server's.
  const hello = `${greeting(new Date().getHours())}, ${name}`;

  const today = new Date().toLocaleDateString("en-IN", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });

  // Fee collection (real).
  const collected = num(o?.fees.total_collected);
  const billed = num(o?.fees.total_billed);
  const outstanding = num(o?.fees.outstanding);
  const feePct = billed > 0 ? Math.round((collected / billed) * 1000) / 10 : 0;

  // Exam performance (real per-assessment averages). Only assessments with marks
  // in them are drawn: an unmarked one averaged "0%", so a school that had made
  // its exams but not marked them saw a flat line on the floor and unreadable
  // labels, which read as an empty card (sheet round 9, BUG-54).
  const exams = academicQ.data?.exam_performance ?? [];
  const graded = exams.filter((e) => e.results > 0);
  const examBars = graded.slice(0, 8);
  const examHigh = graded.length ? Math.max(...graded.map((e) => e.avg_pct)) : 0;
  const examLow = graded.length ? Math.min(...graded.map((e) => e.avg_pct)) : 0;
  const barTone = (v: number) => (v >= 75 ? "bg-emerald-500" : v >= 40 ? "bg-brand-600" : "bg-rose-500");

  // What families and staff see today: the API also returns the principal's own
  // disabled, ended and future notices (so Notices can list them), and a notice
  // disabled on Notices must leave this tile too (Principal BUG-358).
  const notices = (noticesQ.data?.items ?? []).filter((n) => noticeShowsToday(n.starts_on, n.ends_on));
  const todayKey = new Date().toLocaleDateString("en-CA");
  // Still running or yet to come, soonest first; a multi-day entry stays until its last day.
  const upcoming = (calendarQ.data ?? [])
    .filter((e) => (e.end_date || e.date) >= todayKey)
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))
    .slice(0, 3);
  const overallAvg = academicQ.data?.overall_avg_pct ?? 0;

  // Each figure opens the module it was counted from, so a number is a way in
  // rather than a dead end — the same six destinations the phone app uses
  // (mobile/skolar_app/lib/features/home/dashboard_screen.dart), because a
  // figure that means "tap for the list" on a phone and nothing in a browser is
  // two products. Teachers and Staff share /staff: "teacher" is a designation
  // on the employee roster, not a separate list. Exam Avg opens the exam
  // workspace rather than a report, because that is where the average is from.
  const kpis = [
    { label: "Students", value: o?.students ?? 0, loading: overviewQ.isLoading, delta: "Enrolled", href: "/students" },
    { label: "Teachers", value: teacherCount ?? 0, loading: staffQ.isLoading, delta: "Teaching staff", href: "/staff" },
    { label: "Classes", value: o?.classes ?? 0, loading: overviewQ.isLoading, delta: "Configured", href: "/academics/class" },
    { label: "Staff", value: o?.staff ?? 0, loading: overviewQ.isLoading, delta: "Total on roll", href: "/staff" },
    { label: "Exam Avg", value: `${o?.exam_avg_pct ?? 0}%`, loading: overviewQ.isLoading, delta: "Across assessments", href: "/exam-management/manage-exam" },
    { label: "Fee Collected", value: inr(collected), loading: overviewQ.isLoading, delta: "To date", href: "/billing" },
  ];

  const commSummary = [
    { value: o?.announcements ?? 0, label: "Notices Published", icon: Bell, loading: overviewQ.isLoading },
    // Head-counts, labelled as what they are: nothing here measures delivery.
    { value: o?.students ?? 0, label: "Students on roll", icon: Users, loading: overviewQ.isLoading },
    { value: exams.length, label: "Assessments", icon: FileText, loading: academicQ.isLoading },
    { value: o?.staff ?? 0, label: "Staff on roll", icon: UsersRound, loading: overviewQ.isLoading },
  ];

  return (
    <DashWash>
      {/* Greeting header. The heading itself is drawn by the top bar (see
          PageTitle); the line under it says which school the figures below are
          about, and went missing when the title moved up there. */}
      <PageTitle>{hello}</PageTitle>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 sm:mb-8">
        <p className="text-sm text-slate-500">{`Here's what's happening at ${schoolName} today.`}</p>
        <div className="flex flex-wrap items-center gap-2">
          {topActions.map((a) => (
            <Link key={a.label} href={a.href} className="inline-flex shrink-0 items-center gap-2 rounded-full bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200 transition hover:bg-brand-50 hover:text-brand-700 sm:text-sm">
              <a.icon className="h-4 w-4 shrink-0 text-brand-600" /> {a.label}
            </Link>
          ))}
          <span className="inline-flex shrink-0 items-center gap-2 rounded-full bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200 sm:text-sm">
            <CalendarDays className="h-4 w-4 shrink-0 text-brand-600" /> {today}
          </span>
        </div>
      </div>

      {overviewQ.isError && (
        <div className="mb-6 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">
          Couldn&apos;t load dashboard data from the server. Check that you&apos;re signed in and try again.
        </div>
      )}

      {/* KPI cards */}
      <div className={dashboardStatGrid}>
        {kpis.filter((s) => show(s.label)).map((s) => (
          <Link key={s.label} href={s.href} className="min-w-0 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-left">
            {s.loading ? (
              <p className="truncate text-xl font-bold leading-tight text-ink-900">
                <span className="inline-block h-[1em] w-16 animate-pulse rounded-lg bg-white/70 align-middle" />
              </p>
            ) : (
              <p title={typeof s.value === "string" ? s.value : undefined} className="truncate text-xl font-bold leading-tight text-ink-900">{s.value}</p>
            )}
            <p className="mt-0.5 truncate text-xs text-slate-500">{s.label}</p>
            <p className="mt-0.5 truncate text-[11px] text-slate-400">{s.delta}</p>
          </Link>
        ))}
      </div>

      {/* Attendance / Fee / Exam */}
      {/* grid-cols-1 is load-bearing: without an explicit column the implicit
          track is `auto`, so it sizes to max-content and the card grows wider
          than the page (the chart's axis labels alone forced it 120px over). */}
      <div className="mt-6 grid grid-cols-1 gap-4 sm:gap-6 md:grid-cols-2 xl:grid-cols-3">
        {/* Attendance Overview — real, from the attendance module (latest marked day). */}
        <Card className={show("Attendance Overview") ? undefined : "hidden"}>
          <h2 className={dashPanelTitle}>Attendance Overview <span className="text-sm font-normal text-slate-400">{attDate ? `(${new Date(attDate).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })})` : "(Today)"}</span></h2>
          {attQ.isLoading || attDateQ.isLoading ? (
            <EmptyState label="Loading attendance…" />
          ) : attSegments.length === 0 ? (
            <EmptyState label="No attendance marked yet." />
          ) : (
            <div className="mt-4 flex flex-wrap items-center gap-4 sm:gap-5">
              <div className="relative mx-auto grid h-28 w-28 shrink-0 place-items-center sm:mx-0 sm:h-36 sm:w-36">
                <svg viewBox="0 0 36 36" className="h-full w-full -rotate-90">
                  {(() => { let a = 0; return attSegments.map((s) => {
                    const seg = <circle key={s.label} cx="18" cy="18" r="15.9155" fill="none" stroke={s.color} strokeWidth="4" pathLength={100} strokeDasharray={`${s.pct} ${100 - s.pct}`} strokeDashoffset={-a} />;
                    a += s.pct; return seg;
                  }); })()}
                </svg>
                <div className="absolute text-center">
                  <p className="text-2xl font-bold text-ink-900">{att?.present_pct}%</p>
                  <p className="text-xs text-slate-500">Present</p>
                </div>
              </div>
              <div className="min-w-0 flex-1 space-y-2.5">
                {attSegments.map((s) => (
                  <div key={s.label} className="flex items-center justify-between gap-2 text-sm">
                    <span className="flex min-w-0 items-center gap-2 text-ink-700"><span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: s.color }} /> <span className="truncate">{s.label}</span></span>
                    <span className="shrink-0 whitespace-nowrap font-medium text-ink-800">{s.value}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <Link href="/attendance" className={`mt-5 ${dashFootLink}`}>
            View Attendance
          </Link>
        </Card>

        {/* Fee Collection — real from payment-service via analytics aggregator. */}
        <Card className={show("Fee Collection") ? undefined : "hidden"}>
          <h2 className={dashPanelTitle}>Fee Collection <span className="text-sm font-normal text-slate-400">(To date)</span></h2>
          {overviewQ.isLoading ? (
            <EmptyState label="Loading fee data…" />
          ) : billed === 0 && collected === 0 ? (
            <EmptyState label="No invoices raised yet." />
          ) : (
            <>
              <p className="mt-4 truncate text-2xl font-bold text-ink-900 sm:text-3xl" title={inr(collected)}>{inr(collected)}</p>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 text-sm text-slate-500">
                <span>of {inr(billed)} billed</span>
                <span className="font-medium text-slate-700">{feePct}%</span>
              </div>
              <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.min(feePct, 100)}%` }} />
              </div>
              {/* Amounts are unbounded (a large school bills in lakhs), so each
                  tile truncates its own value — with the full figure on hover —
                  rather than widening the card. */}
              <div className="mt-5 grid grid-cols-3 gap-2 text-center sm:gap-3">
                {[
                  { label: "Collected", value: inr(collected), tone: "text-emerald-600" },
                  { label: "Outstanding", value: inr(outstanding), tone: "text-orange-500" },
                  { label: "Billed", value: inr(billed), tone: "text-ink-800" },
                ].map((t) => (
                  <div key={t.label} className="min-w-0 rounded-xl border border-slate-100 px-1 py-3">
                    <p className={`truncate text-[13px] font-bold sm:text-sm ${t.tone}`} title={t.value}>{t.value}</p>
                    <p className="truncate text-xs text-slate-500">{t.label}</p>
                  </div>
                ))}
              </div>
            </>
          )}
          <Link href="/billing" className={`mt-5 ${dashFootLink}`}>
            View Fee Details
          </Link>
        </Card>

        {/* Exam Performance — real per-assessment averages from lms-service. */}
        <Card className={show("Exam Performance") ? undefined : "hidden"}>
          <div className="flex items-start justify-between gap-2">
            <h2 className={`min-w-0 ${dashPanelTitle}`}>Exam Performance <span className="text-sm font-normal text-slate-400">(Overview)</span></h2>
            {overallAvg > 0 && <span className="shrink-0 whitespace-nowrap rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-ink-700">Avg {overallAvg}%</span>}
          </div>
          {academicQ.isLoading ? (
            <EmptyState label="Loading exam data…" />
          ) : graded.length === 0 ? (
            <EmptyState label={exams.length ? `${exams.length} assessment${exams.length === 1 ? "" : "s"} set, none marked yet.` : "No graded assessments yet."} />
          ) : (
            <div className="mt-4">
              <div className="grid grid-cols-3 gap-2 text-center" data-testid="exam-perf-numbers">
                <div className="rounded-xl bg-slate-50 px-2 py-2"><p className="text-lg font-bold text-ink-900">{graded.length}</p><p className="text-[11px] text-slate-500">Marked</p></div>
                <div className="rounded-xl bg-emerald-50 px-2 py-2"><p className="text-lg font-bold text-emerald-700">{Math.round(examHigh)}%</p><p className="text-[11px] text-slate-500">Highest avg</p></div>
                <div className="rounded-xl bg-rose-50 px-2 py-2"><p className="text-lg font-bold text-rose-700">{Math.round(examLow)}%</p><p className="text-[11px] text-slate-500">Lowest avg</p></div>
              </div>
              {/* One bar per marked assessment, its average written on it. */}
              <div className="mt-4 flex h-32 items-end gap-1.5" data-testid="exam-perf-bars">
                {examBars.map((t, i) => (
                  <div key={i} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end" title={`${t.title}: ${t.avg_pct}% (${t.results} marked)`}>
                    <span className="mb-1 text-[10px] font-semibold text-ink-700">{Math.round(t.avg_pct)}%</span>
                    <div className={`w-full max-w-[28px] rounded-t-md ${barTone(t.avg_pct)}`} style={{ height: `${Math.max(3, Math.min(100, t.avg_pct) * 0.85)}%` }} />
                  </div>
                ))}
              </div>
              <div className="mt-1 flex gap-1.5 text-[10px] text-slate-400">
                {examBars.map((t, i) => (
                  <span key={i} title={t.title} className="min-w-0 flex-1 truncate text-center">{t.title}</span>
                ))}
              </div>
              {graded.length > examBars.length && (
                <p className="mt-2 text-[11px] text-slate-400">Showing {examBars.length} of {graded.length} marked assessments.</p>
              )}
            </div>
          )}
          <Link href="/exam-management/manage-exam" className={`mt-4 ${dashFootLink}`}>
            View Exam Reports
          </Link>
        </Card>
      </div>

      {/* At-Risk Students — unified data layer (attendance + grades + fees → risk). */}
      <Card className={show("At-Risk Students") ? "mt-6" : "hidden"}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={dashPanelTitle}>
            At-Risk Students
          </h2>
          <div className="flex items-center gap-2 text-xs font-semibold">
            {/* Nobody flagged: the message below says so, and "0 high, 0 watch" adds nothing. */}
            {riskQ.data?.at_risk?.length ? (
              <>
                <span className="rounded-full bg-red-50 px-2.5 py-1 text-red-600">{riskQ.data.counts.high} high</span>
                <span className="rounded-full bg-amber-50 px-2.5 py-1 text-amber-600">{riskQ.data.counts.watch} watch</span>
              </>
            ) : null}
          </div>
        </div>
        {riskQ.isLoading ? (
          <div className="grid place-items-center py-8"><Loader2 className="h-5 w-5 animate-spin text-slate-300" /></div>
        ) : !riskQ.data?.at_risk?.length ? (
          <EmptyState label="No students flagged — everyone's on track" />
        ) : (
          <ul className="mt-4 divide-y divide-slate-100">
            {riskQ.data.at_risk.slice(0, 6).map((s) => (
              <li key={s.student_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${s.risk === "high" ? "bg-red-500" : "bg-amber-400"}`} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink-900">{s.name || s.student_id}</p>
                  <p className="text-xs text-slate-500 line-clamp-2 sm:truncate">{s.why?.reason || s.flags.join("; ")}</p>
                </div>
                {/* On phones the metrics drop to their own line rather than
                    squeezing the student's name down to a few characters. */}
                <div className="flex w-full shrink-0 items-center gap-3 pl-[22px] text-xs text-slate-500 sm:w-auto sm:pl-0">
                  {s.attendance_pct != null && <span title="Attendance">🗓 {Math.round(s.attendance_pct)}%</span>}
                  {s.avg_score != null && <span title="Avg score">📊 {Math.round(s.avg_score)}%</span>}
                  <span className={`rounded-full px-2 py-0.5 font-semibold ${s.risk === "high" ? "bg-red-50 text-red-600" : "bg-amber-50 text-amber-600"}`}>{s.risk}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Notices / Events. Two panels since the Quick Actions card went (its
          links are at the top or already on the page), so two columns from md:
          up rather than three with the last one empty. */}
      {/* grid-cols-1 is load-bearing: without an explicit column the implicit
          track is `auto`, so it sizes to max-content and the card grows wider
          than the page (the chart's axis labels alone forced it 120px over). */}
      <div className="mt-6 grid grid-cols-1 gap-4 sm:gap-6 md:grid-cols-2">
        {/* Recent Notices — real announcements from comm-service. */}
        <Card className={show("Recent Notices") ? undefined : "hidden"}>
          <h2 className={dashPanelTitle}>Recent Notices</h2>
          {noticesQ.isLoading ? (
            <EmptyState label="Loading notices…" />
          ) : notices.length === 0 ? (
            <EmptyState label="No notices published yet." />
          ) : (
            <div className="mt-4 space-y-4">
              {notices.slice(0, 3).map((n, i) => (
                <div key={n.id} className="flex items-start gap-3">
                  <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${noticeAccents[i % noticeAccents.length]}`}>
                    <Megaphone className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-x-2">
                      <p className="text-sm font-semibold text-ink-800">{n.title}</p>
                      <span className="whitespace-nowrap text-xs text-slate-400">
                        {new Date(n.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                      </span>
                    </div>
                    <NoticeBody body={n.body} inline className="line-clamp-1 block text-xs text-slate-500" />
                  </div>
                </div>
              ))}
            </div>
          )}
          <Link href="/communication/notice-board" className={`mt-5 ${dashFootLink}`}>
            View All Notices
          </Link>
        </Card>

        {/* Upcoming Events — events and holidays from the academic calendar. */}
        <Card className={show("Upcoming Events") ? undefined : "hidden"}>
          <h2 className={dashPanelTitle}>Upcoming Events</h2>
          {calendarQ.isLoading ? (
            <EmptyState label="Loading events…" />
          ) : calendarQ.isError ? (
            <EmptyState label="Couldn't load the calendar." />
          ) : upcoming.length === 0 ? (
            <EmptyState label="Nothing scheduled yet." />
          ) : (
            <div className="mt-4 space-y-4">
              {upcoming.map((e) => (
                <div key={`${e.source}-${e.id}`} className="flex items-start gap-3">
                  <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${e.source === "event" ? "bg-brand-50 text-brand-600" : "bg-emerald-50 text-emerald-600"}`}>
                    <CalendarDays className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-x-2">
                      <p className="text-sm font-semibold text-ink-800">{e.name}</p>
                      <span className="whitespace-nowrap text-xs text-slate-400">
                        {new Date(`${e.date}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                        {e.end_date && e.end_date !== e.date
                          ? ` – ${new Date(`${e.end_date}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}`
                          : ""}
                      </span>
                    </div>
                    <p className="line-clamp-1 text-xs text-slate-500">{[e.type, e.description].filter(Boolean).join(" · ")}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
          <Link href="/events" className="mt-2 block rounded-xl border border-slate-200 py-2.5 text-center text-sm font-semibold text-brand-700 transition hover:bg-brand-50">
            Open Calendar
          </Link>
        </Card>
      </div>

      {/* Assessments / Enrollment / Communication */}
      {/* grid-cols-1 is load-bearing: without an explicit column the implicit
          track is `auto`, so it sizes to max-content and the card grows wider
          than the page (the chart's axis labels alone forced it 120px over). */}
      <div className="mt-6 grid grid-cols-1 gap-4 sm:gap-6 md:grid-cols-2 xl:grid-cols-3">
        {/* Assessment Performance — real per-exam averages. */}
        <Card>
          <div className="flex items-center justify-between gap-2">
            <h2 className="min-w-0 truncate font-semibold text-ink-900">Assessment Performance</h2>
            <Link href="/exam-management/manage-exam" className="shrink-0 text-xs font-semibold text-brand-600">View All</Link>
          </div>
          {academicQ.isLoading ? (
            <EmptyState label="Loading…" />
          ) : exams.length === 0 ? (
            <EmptyState label="No graded assessments yet." />
          ) : (
            <div className="mt-5 space-y-3.5">
              {[...exams].sort((a, b) => b.avg_pct - a.avg_pct).slice(0, 5).map((c, i) => (
                <div key={i} className="flex items-center gap-2 sm:gap-3">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-bold text-ink-700">{i + 1}</span>
                  <span className="w-16 shrink-0 truncate text-sm text-slate-700 sm:w-24" title={c.title}>{c.title}</span>
                  <div className="h-2.5 min-w-[2rem] flex-1 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-emerald-500" style={{ width: `${c.avg_pct}%` }} />
                  </div>
                  {/* "Average:" is redundant once the row is narrow — drop the word,
                      keep the number, so the bar keeps its width. */}
                  <span className="shrink-0 text-right text-xs text-slate-500">
                    <span className="hidden sm:inline">Average: </span>{c.avg_pct}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Enrollment snapshot — real totals. */}
        <Card className={show("Enrollment") ? undefined : "hidden"}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className={dashPanelTitle}>Enrollment</h2>
            <Link href="/students" className="text-xs font-semibold text-brand-600">View All</Link>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-3 text-center">
            {[
              { label: "Students", value: o?.students ?? 0, accent: "text-brand-600" },
              { label: "Teachers", value: teacherCount ?? 0, accent: "text-blue-600" },
              { label: "Classes", value: o?.classes ?? 0, accent: "text-emerald-600" },
              { label: "Courses", value: o?.courses ?? 0, accent: "text-amber-600" },
            ].map((c) => (
              <div key={c.label} className="rounded-xl border border-slate-100 py-4">
                <p className={`text-2xl font-bold ${c.accent}`}>{overviewQ.isLoading ? "…" : c.value}</p>
                <p className="text-xs text-slate-500">{c.label}</p>
              </div>
            ))}
          </div>
        </Card>

        {/* Communication Summary — real where the backend exposes it. */}
        <Card className={show("Communication Summary") ? undefined : "hidden"}>
          <h2 className={dashPanelTitle}>Communication Summary</h2>
          {/* Back to 2-up at xl: the three-column row leaves ~62px a tile there,
              which breaks "Notices Published" mid-word. */}
          <div className="mt-5 grid grid-cols-2 gap-3 text-center sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4">
            {commSummary.map((c) => (
              <div key={c.label}>
                <span className="mx-auto grid h-10 w-10 place-items-center rounded-lg bg-brand-50 text-brand-600">
                  <c.icon className="h-5 w-5" />
                </span>
                <p className="mt-2 text-lg font-bold text-ink-900">{c.loading ? "…" : c.value}</p>
                <p className="text-[11px] leading-tight text-slate-500">{c.label}</p>
              </div>
            ))}
          </div>
          <Link href="/communication/student" className={`mt-5 ${dashFootLink}`}>
            View All Communications
          </Link>
        </Card>
      </div>

      {/* Footer */}
      <div className="mt-8 flex flex-wrap items-center justify-center gap-2 border-t border-slate-200 pt-6 text-xs text-slate-400">
        <span>© {new Date().getFullYear()} Skolar Bot. All rights reserved.</span>
        <span className="hidden sm:inline">·</span>
        <span>Version 1.0.0</span>
      </div>
    </DashWash>
  );
}
