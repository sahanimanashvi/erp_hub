"use client";

import { useMemo } from "react";
import Link from "@parent/link";
import { useDates } from "@parent/lib/preferences";
import { useRouter } from "@parent/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Bell, BookOpen, CalendarClock, CalendarDays, CircleDashed, ClipboardList, CreditCard,
  FileText, GraduationCap, Megaphone, Trophy, MessageSquare, TrendingUp,
} from "lucide-react";
import { api } from "@skolar/api";
import { useAuth } from "@parent/lib/auth";
import { givenName, useChildren } from "@parent/lib/children";
import { LoadFailed, Spinner } from "@parent/components/ui";
import { PHASE_STYLE, examPhase, examSpan, isAhead, nextPaperDate, todayIso } from "@parent/lib/exams";
import { DashCard as Card, DashHeading, DashWash, NoticeBody, StatTile, dashPanelTitle, dashPrimaryBtn } from "@skolar/ui";

type ChildExam = {
  id: string; name: string; exam_type: string;
  start_date: string | null; end_date: string | null;
  results_published: boolean; papers: Array<{ paper_date?: string | null }>;
};

const inr = (n: number | string | null | undefined) => "₹" + Math.round(Number(n ?? 0)).toLocaleString("en-IN");
const todayIdx = (new Date().getDay() + 6) % 7; // 0 = Monday … 6 = Sunday
/** Work still to hand in: to do or overdue. Closed work cannot be handed in, so
 *  it is not pending; the Assignments page counts the same two (BUG-021). */
const PENDING = new Set(["active", "overdue"]);

function gradeLetter(pct: number): string {
  if (pct >= 90) return "A+"; if (pct >= 80) return "A"; if (pct >= 70) return "B";
  if (pct >= 60) return "C"; if (pct >= 50) return "D"; return "F";
}
/** "1 to do · 1 overdue", in the Assignments page's own words. */
function pendingDelta(rows: { status: string }[]): string {
  const todo = rows.filter((r) => r.status === "active").length;
  const late = rows.length - todo;
  return [todo ? `${todo} to do` : "", late ? `${late} overdue` : ""].filter(Boolean).join(" · ");
}
function fmtTime(t: string | null): string {
  if (!t) return "—";
  const [h, m] = t.split(":");
  const hh = Number(h); const ap = hh >= 12 ? "PM" : "AM"; const h12 = hh % 12 || 12;
  return `${h12}:${m ?? "00"} ${ap}`;
}

export default function DashboardPage() {
  const dates = useDates();
  const fmtDay = (iso: string) => dates.day(iso, { year: false });
  const router = useRouter();
  const { user } = useAuth();
  const { activeChild, isLoading: childLoading, isError: childError } = useChildren();
  const parentName = (user?.full_name ?? "there").split(" ")[0];
  const childName = activeChild ? `${activeChild.first_name} ${activeChild.last_name ?? ""}`.trim() : "";
  // The name to speak, which is not always the first word of the record.
  const childFirst = givenName(activeChild);
  const cid = activeChild?.id;

  const opts = (key: string, fn: () => Promise<unknown>) => ({
    queryKey: ["pdash", key, cid], queryFn: fn, enabled: !!cid,
  });
  const attendanceQ = useQuery(opts("att", () => api.childAttendance(cid!)));
  const timetableQ = useQuery(opts("tt", () => api.childTimetable(cid!)));
  const homeworkQ = useQuery(opts("hw", () => api.childHomework(cid!)));
  const examsQ = useQuery(opts("ex", () => api.childExams(cid!)));
  const gradesQ = useQuery(opts("gr", () => api.childGrades(cid!)));
  const feesQ = useQuery(opts("fee", () => api.childFees(cid!)));
  const annQ = useQuery({ queryKey: ["pdash-ann"], queryFn: () => api.announcements() });
  // Periods beside days: "100%" of days hid a subject missed every time (BUG-003).
  const periodQ = useQuery({ queryKey: ["child-subject-attendance", cid], queryFn: () => api.childSubjectAttendance(cid!), enabled: !!cid });

  const attendancePct = useMemo(() => {
    const rows = (attendanceQ.data as { status: string }[] | undefined) ?? [];
    if (rows.length === 0) return null;
    const present = rows.filter((r) => r.status === "present" || r.status === "late").length;
    return Math.round((present / rows.length) * 100);
  }, [attendanceQ.data]);

  const todayClasses = useMemo(() => {
    const rows = (timetableQ.data as { day_of_week: number; period_no: number; start_time: string | null; subject: string | null }[] | undefined) ?? [];
    return rows.filter((s) => s.day_of_week === todayIdx).sort((a, b) => a.period_no - b.period_no);
  }, [timetableQ.data]);

  const pending = useMemo(() => {
    const rows = (homeworkQ.data as { id: string; title: string; subject: string | null; task_type: string; due_date: string | null; status: string }[] | undefined) ?? [];
    return rows.filter((h) => PENDING.has((h.status ?? "").toLowerCase()));
  }, [homeworkQ.data]);

  // Exams under way or still ahead, soonest first, each saying which (the same
  // rule as the Exams page: BUG-002, BUG-006). `opts` widens the query type to
  // unknown, so the row shape is restated here as the other cards do.
  const upcomingExams = useMemo(() => {
    const rows = (examsQ.data as ChildExam[] | undefined) ?? [];
    return rows
      .filter((e) => isAhead(e))
      .sort((a, b) => (examSpan(a).first ?? "9999").localeCompare(examSpan(b).first ?? "9999"))
      .slice(0, 4);
  }, [examsQ.data]);
  const dueSoon = useMemo(() => [...pending].sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999")).slice(0, 3), [pending]);

  /**
   * The Performance card and the Latest Results list.
   *
   * Three defects lived in the old version of this block:
   *  - "Overall" averaged the per-paper percentages while the Grades page
   *    divided total marks by total maximum, so the two screens quoted
   *    different averages for the same child (74% vs 70%). Grades' aggregate
   *    is the correct one — a 5-mark quiz should not weigh as much as a
   *    100-mark paper — so it is used on both.
   *  - "Best Subject" grouped on `subject ?? "—"`, which collected every
   *    result whose subject is null into one bucket that then won the
   *    comparison and printed a dash. Results without a subject are labelled
   *    by their exam, exactly as the Grades page labels them.
   *  - "Last Exam" and the four "Latest Results" took the array in server
   *    order rather than by date, so the card led with the oldest result and
   *    dropped a newer one. Both now sort on exam_date, newest first.
   */
  const perf = useMemo(() => {
    const g = (gradesQ.data as { exam: string; subject: string | null; exam_date: string | null; marks_obtained: number | null; max_marks: number | null; grade_letter: string | null }[] | undefined) ?? [];
    if (g.length === 0) return null;
    const pct = (x: { marks_obtained: number | null; max_marks: number | null }) =>
      x.max_marks ? ((x.marks_obtained ?? 0) / x.max_marks) * 100 : 0;

    // Newest first; results with no date sort last rather than jumping to the top.
    const byDate = [...g].sort((a, b) => (b.exam_date ?? "").localeCompare(a.exam_date ?? ""));

    const totalObtained = g.reduce((s, x) => s + (x.marks_obtained ?? 0), 0);
    const totalMax = g.reduce((s, x) => s + (x.max_marks ?? 0), 0);
    const overall = totalMax > 0 ? Math.round((totalObtained / totalMax) * 100) : 0;

    const last = Math.round(pct(byDate[0]!));

    const bySub = new Map<string, { sum: number; n: number }>();
    for (const x of g) {
      if (!x.max_marks) continue;
      const k = x.subject ?? x.exam;
      const e = bySub.get(k) ?? { sum: 0, n: 0 };
      e.sum += pct(x); e.n++; bySub.set(k, e);
    }
    let best = "—", bestPct = -1;
    for (const [k, v] of bySub) { const avg = v.sum / v.n; if (avg > bestPct) { bestPct = avg; best = k; } }

    return { overall, last, best, bestPct: Math.round(Math.max(0, bestPct)), letter: gradeLetter(overall), recent: byDate.slice(0, 4) };
  }, [gradesQ.data]);

  const fees = feesQ.data as { billed: number; paid: number; outstanding: number; invoices: { due_date: string | null; status: string; amount: number; amount_paid: number }[] } | undefined;
  // A bill past its due date and not paid in full is overdue, and says so (BUG-004).
  const overdue = (() => {
    if (!fees) return null;
    const today = todayIso();
    const late = fees.invoices.filter((i) => i.due_date && i.due_date.slice(0, 10) < today
      && i.status !== "paid" && i.status !== "cancelled" && Number(i.amount) - Number(i.amount_paid) > 0);
    if (late.length === 0) return null;
    const since = late.map((i) => i.due_date!.slice(0, 10)).sort()[0]!;
    return { since, amount: late.reduce((s, i) => s + Number(i.amount) - Number(i.amount_paid), 0) };
  })();
  const periods = periodQ.data;
  const announcements = annQ.data?.items ?? [];

  if (childLoading) return <Spinner />;

  // An outage is not an empty family. Without this branch a parent of two
  // children was told "No child is linked to your account yet" whenever the
  // API was unreachable.
  if (childError) {
    return (
      <DashWash>
        <DashHeading title={`Hi, ${parentName}`} subtitle="We couldn't reach the school's servers." />
        <LoadFailed what="your dashboard" onRetry={() => window.location.reload()} />
      </DashWash>
    );
  }

  if (!activeChild) {
    return (
      <DashWash>
        <DashHeading title={`Hi, ${parentName}`} subtitle="Your child's overview will appear here." />
        <Card><p className="py-10 text-center text-sm text-slate-500">No child is linked to your account yet. Once linked, their dashboard appears here.</p></Card>
      </DashWash>
    );
  }

  const kpis = [
    { label: "Attendance", value: attendancePct != null ? `${attendancePct}%` : "—", icon: <CircleDashed className="h-6 w-6" />, tone: "sky" as const, delta: periods?.percent != null && periods.held > 0 ? `Days · periods ${Math.round(periods.percent)}% (30 days)` : "Days marked to date", href: "/attendance" },
    { label: "Classes Today", value: String(todayClasses.length), icon: <CalendarDays className="h-6 w-6" />, tone: "violet" as const, delta: "On the timetable", href: "/timetable" },
    { label: "Pending Work", value: String(pending.length), icon: <ClipboardList className="h-6 w-6" />, tone: "amber" as const, delta: pending.length ? pendingDelta(pending) : "All caught up", href: "/assignments" },
    // Exam marks only: assignment grades are listed on Grades, not averaged (BUG-005).
    { label: "Exam Average", value: perf ? `${perf.overall}%` : "—", icon: <Trophy className="h-6 w-6" />, tone: "emerald" as const, delta: perf ? "Across published exam marks" : "No exam marked yet", href: "/grades" },
    { label: "Fees Due", value: fees ? inr(fees.outstanding) : "—", icon: <CreditCard className="h-6 w-6" />, tone: fees && fees.outstanding > 0 ? ("rose" as const) : ("emerald" as const), delta: overdue ? `Overdue since ${fmtDay(overdue.since)}` : fees && fees.outstanding > 0 ? "Payment outstanding" : "Nothing outstanding", href: "/fees" },
  ];

  return (
    <DashWash>
      <DashHeading title={`Hi, ${parentName}`} subtitle={`Here's how ${childFirst} is doing.`} />

      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {kpis.map((k) => (
          <StatTile key={k.label} label={k.label} value={k.value} icon={k.icon} tone={k.tone} delta={k.delta} href={k.href} onNavigate={router.push} />
        ))}
      </div>

      {/* Row 1: four panels, two by two, or four across on a wide screen; in
          three columns the fourth sat alone under a gap (BUG-007). */}
      <div className="mt-6 grid gap-6 lg:grid-cols-2 2xl:grid-cols-4">
        <Card>
          <div className="mb-4 flex items-center justify-between">
            <h2 className={dashPanelTitle}>{childFirst}&apos;s Schedule Today</h2>
            <Link href="/timetable" className="text-sm font-semibold text-brand-600 transition hover:text-brand-700">Timetable →</Link>
          </div>
          {timetableQ.isLoading ? <p className="py-8 text-center text-sm text-slate-400">Loading…</p>
            : todayClasses.length === 0 ? <p className="py-8 text-center text-sm text-slate-400">No classes today.</p>
            : <div className="space-y-2.5">
                {todayClasses.map((s, i) => (
                  <div key={i} className="flex items-center gap-3 rounded-xl border border-slate-100 p-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600"><BookOpen className="h-4 w-4" /></span>
                    <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink-800">{s.subject ?? "Class"}</p>
                    <span className="shrink-0 text-xs font-medium text-slate-500">{fmtTime(s.start_time)}</span>
                  </div>
                ))}
              </div>}
        </Card>

        <Card>
          <div className="mb-4 flex items-center justify-between">
            <h2 className={dashPanelTitle}>Assignments Due</h2>
            <Link href="/assignments" className="text-sm font-semibold text-brand-600 transition hover:text-brand-700">View all →</Link>
          </div>
          {homeworkQ.isLoading ? <p className="py-8 text-center text-sm text-slate-400">Loading…</p>
            : dueSoon.length === 0 ? <p className="py-8 text-center text-sm text-slate-400">Nothing pending</p>
            : <div className="space-y-3">
                {dueSoon.map((a) => (
                  <div key={a.id} className="flex items-center gap-3 rounded-xl border border-slate-100 p-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-amber-50 text-amber-600"><FileText className="h-4 w-4" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-800">{a.title}</p>
                      <p className="text-xs text-slate-400">{a.subject ?? a.task_type}</p>
                    </div>
                    <span className="shrink-0 text-xs text-slate-500">{a.due_date ? `Due ${fmtDay(a.due_date)}` : "—"}</span>
                  </div>
                ))}
              </div>}
        </Card>

        <Card>
          <div className="mb-4 flex items-center justify-between">
            <h2 className={dashPanelTitle}>Current &amp; Upcoming Exams</h2>
            <Link href="/exams" className="text-sm font-semibold text-brand-600 transition hover:text-brand-700">View all →</Link>
          </div>
          {examsQ.isLoading ? <p className="py-8 text-center text-sm text-slate-400">Loading…</p>
            : upcomingExams.length === 0 ? <p className="py-8 text-center text-sm text-slate-400">No exams scheduled right now.</p>
            : <div className="space-y-3">
                {upcomingExams.map((e) => (
                  <Link key={e.id} href="/exams" className="flex items-center gap-3 rounded-2xl border border-slate-100 bg-white p-3 transition hover:-translate-y-0.5 hover:border-brand-200 hover:bg-brand-50/50">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600"><CalendarClock className="h-4 w-4" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-800">{e.name}</p>
                      <p className="text-xs capitalize text-slate-400">
                        {e.exam_type.replace(/_/g, " ")}
                        {e.papers.length > 0 && ` · ${e.papers.length} paper${e.papers.length === 1 ? "" : "s"}`}
                      </p>
                    </div>
                    <span className="shrink-0 text-right text-xs text-slate-500">
                      {(() => {
                        const ph = examPhase(e);
                        const next = nextPaperDate(e);
                        const first = examSpan(e).first;
                        return (
                          <>
                            <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${PHASE_STYLE[ph].badge}`}>{PHASE_STYLE[ph].label}</span>
                            <span className="mt-0.5 block">{ph === "ongoing" ? (next ? `Next paper ${fmtDay(next)}` : "Papers under way") : first ? fmtDay(first) : "Dates to come"}</span>
                          </>
                        );
                      })()}
                      {e.results_published && <span className="block font-semibold text-emerald-600">Results out</span>}
                    </span>
                  </Link>
                ))}
              </div>}
        </Card>

        <Card>
          <div className="mb-4 flex items-center justify-between">
            <h2 className={dashPanelTitle}>Announcements</h2>
            <Link href="/announcements" className="text-sm font-semibold text-brand-600 transition hover:text-brand-700">View all →</Link>
          </div>
          {annQ.isLoading ? <p className="py-8 text-center text-sm text-slate-400">Loading…</p>
            : announcements.length === 0 ? <p className="py-8 text-center text-sm text-slate-400">No announcements yet.</p>
            : <div className="space-y-4">
                {announcements.slice(0, 3).map((a) => (
                  <div key={a.id} className="flex gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600"><Megaphone className="h-4 w-4" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-medium text-ink-800">{a.title}</p>
                        <span className="shrink-0 text-xs text-slate-400">{fmtDay(a.created_at)}</span>
                      </div>
                      {a.body && <NoticeBody body={a.body} inline className="mt-0.5 line-clamp-2 block text-xs text-slate-500" />}
                    </div>
                  </div>
                ))}
              </div>}
        </Card>
      </div>

      {/* Row 2 */}
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card>
          <div className="flex items-center gap-2 text-ink-900">
            <span className="text-brand-600"><TrendingUp className="h-5 w-5" /></span>
            <div><h2 className="font-semibold">Performance</h2><p className="text-xs text-slate-500">{childFirst}&apos;s academic overview</p></div>
          </div>
          {!perf ? <p className="py-10 text-center text-sm text-slate-400">No results published yet.</p>
            : <div className="mt-5 flex items-center gap-6">
                <div className="relative grid place-items-center">
                  <svg viewBox="0 0 36 36" className="h-24 w-24 -rotate-90">
                    <circle cx="18" cy="18" r="15.9155" fill="none" stroke="#ede9fe" strokeWidth="3.5" />
                    <circle cx="18" cy="18" r="15.9155" fill="none" stroke="#0054F8" strokeWidth="3.5" strokeDasharray={`${perf.overall} 100`} strokeLinecap="round" />
                  </svg>
                  <div className="absolute text-center"><p className="text-xl font-bold text-ink-900">{perf.letter}</p></div>
                </div>
                <div className="flex-1 space-y-4">
                  <div>
                    <div className="flex items-baseline justify-between"><span className="text-lg font-bold text-ink-900">{perf.last}%</span><span className="text-xs text-slate-500">Last Exam</span></div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full bg-brand-500" style={{ width: `${perf.last}%` }} /></div>
                  </div>
                  <div>
                    <div className="flex items-baseline justify-between"><span className="text-sm font-bold text-ink-900">{perf.best}</span><span className="text-xs text-slate-500">Best Subject</span></div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full bg-emerald-500" style={{ width: `${perf.bestPct}%` }} /></div>
                  </div>
                </div>
              </div>}
        </Card>

        <Card>
          <div className="mb-4 flex items-center justify-between">
            <h2 className={dashPanelTitle}>Fee Status</h2>
            <Link href="/fees" className="text-sm font-semibold text-brand-600 transition hover:text-brand-700">Pay / details →</Link>
          </div>
          {!fees ? <p className="py-10 text-center text-sm text-slate-400">No invoices yet.</p>
            : <>
                <div className={`flex items-center gap-3 rounded-xl p-3 ${fees.outstanding <= 0 ? "bg-emerald-50" : "bg-amber-50"}`}>
                  <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${fees.outstanding <= 0 ? "bg-emerald-100 text-emerald-600" : "bg-amber-100 text-amber-600"}`}><CreditCard className="h-4 w-4" /></span>
                  <div>
                    <p className={`text-sm font-semibold ${fees.outstanding <= 0 ? "text-emerald-700" : overdue ? "text-rose-700" : "text-amber-700"}`}>{fees.outstanding <= 0 ? "Fully Paid" : overdue ? "Overdue" : fees.paid > 0 ? "Partially Paid" : "Payment Due"}</p>
                    <p className="text-xs text-slate-500">{overdue ? `${inr(overdue.amount)} was due ${fmtDay(overdue.since)}` : childName}</p>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                  <div><p className="text-lg font-bold text-emerald-600">{inr(fees.paid)}</p><p className="text-xs text-slate-500">Paid</p></div>
                  <div><p className="text-lg font-bold text-rose-600">{inr(fees.outstanding)}</p><p className="text-xs text-slate-500">Outstanding</p></div>
                  <div><p className="text-lg font-bold text-ink-900">{inr(fees.billed)}</p><p className="text-xs text-slate-500">Billed</p></div>
                </div>
              </>}
        </Card>

        <Card>
          <div className="mb-4 flex items-center justify-between">
            <h2 className={dashPanelTitle}>Latest Results</h2>
            <Link href="/grades" className="text-sm font-semibold text-brand-600 transition hover:text-brand-700">View all →</Link>
          </div>
          {!perf ? <p className="py-10 text-center text-sm text-slate-400">No results yet.</p>
            : <div className="space-y-3">
                {perf.recent.map((g, i) => {
                  const p = g.max_marks ? Math.round(((g.marks_obtained ?? 0) / g.max_marks) * 100) : 0;
                  return (
                    <div key={i} className="flex items-center gap-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600"><GraduationCap className="h-4 w-4" /></span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-ink-800">{g.exam}</p>
                        <p className="text-xs text-slate-400">{g.subject ?? "—"}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-bold text-ink-900">{g.marks_obtained ?? "—"}/{g.max_marks ?? "—"}</p>
                        <p className="text-[11px] font-semibold text-brand-600">{g.grade_letter ?? gradeLetter(p)} · {p}%</p>
                      </div>
                    </div>
                  );
                })}
              </div>}
        </Card>
      </div>

      {/* Bottom banner */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-brand-100 bg-brand-50/60 p-5">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-100 text-brand-600"><Bell className="h-5 w-5" /></span>
          <div>
            <p className="text-sm font-semibold text-ink-900">
              {childFirst} has {pending.length} pending assignment{pending.length === 1 ? "" : "s"}
              {fees && fees.outstanding > 0 ? ` and ${inr(fees.outstanding)} in fees due` : ""}.
            </p>
            <p className="text-xs text-slate-500">Message a teacher any time from the Messages tab.</p>
          </div>
        </div>
        <Link href="/messages" className={dashPrimaryBtn}><MessageSquare className="h-4 w-4" /> Messages</Link>
      </div>
    </DashWash>
  );
}
