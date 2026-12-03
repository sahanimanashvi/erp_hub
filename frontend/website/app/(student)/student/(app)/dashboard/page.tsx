"use client";

import { useMemo } from "react";
import Link from "@student/link";
import { useRouter } from "@student/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Bell, BookOpen, CalendarClock, CalendarDays, CircleDashed, ClipboardList, CreditCard,
  FileText, GraduationCap, Megaphone, Trophy,
} from "lucide-react";
import { api } from "@skolar/api";
import { useAuth } from "@student/lib/auth";
import { useStudents } from "@student/lib/student";
import { DashCard as Card, DashHeading, DashWash, NoticeBody, StatTile, dashPanelTitle, dashPrimaryBtn } from "@skolar/ui";

const num = (s: string | number | null | undefined) => Number(s ?? 0);
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const todayIdx = (new Date().getDay() + 6) % 7; // 0 = Monday … 6 = Sunday

function gradeLetter(pct: number): string {
  if (pct >= 90) return "A+"; if (pct >= 80) return "A"; if (pct >= 70) return "B";
  if (pct >= 60) return "C"; if (pct >= 50) return "D"; return "F";
}
function fmtTime(t: string | null): string {
  if (!t) return "—";
  const [h, m] = t.split(":");
  const hh = Number(h); const ap = hh >= 12 ? "PM" : "AM"; const h12 = hh % 12 || 12;
  return `${h12}:${m ?? "00"} ${ap}`;
}
function fmtDay(iso: string): string {
  try { return new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }); } catch { return "—"; }
}
const DONE = new Set(["completed", "submitted", "done", "graded"]);
/** Label for a result whose subject is null — matches the report card's own
 *  fallback, so one mark is never called two different things. */
const subjectLabel = (s: string | null | undefined) => s ?? "General";
// How many rows a dashboard panel previews before the "More details" button
// takes over. Keeps every card the same short height instead of letting a busy
// timetable stretch the whole row.
const PREVIEW = 3;
// Compact twin of @skolar/ui's dashFootLink — same look, shorter pill.
const footBtn =
  "block rounded-xl bg-slate-50 py-1.5 text-center text-[13px] font-semibold text-brand-700 ring-1 ring-slate-100 transition hover:bg-brand-50 hover:ring-brand-200";

export default function DashboardPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { selected } = useStudents();
  const firstName = (user?.full_name ?? "Student").split(" ")[0];

  const attendanceQ = useQuery({ queryKey: ["dash-attendance"], queryFn: () => api.myAttendance() });
  const timetableQ = useQuery({ queryKey: ["dash-timetable"], queryFn: () => api.myTimetable() });
  const homeworkQ = useQuery({ queryKey: ["dash-homework"], queryFn: () => api.myHomework() });
  const examsQ = useQuery({ queryKey: ["dash-exams"], queryFn: () => api.myFormalExams() });
  const gradesQ = useQuery({ queryKey: ["dash-grades"], queryFn: () => api.myGrades() });
  const annQ = useQuery({ queryKey: ["dash-announcements"], queryFn: () => api.announcements() });
  const coursesQ = useQuery({
    queryKey: ["dash-courses", selected?.section_id],
    queryFn: () => api.courses({ section_id: selected!.section_id! }),
    enabled: !!selected?.section_id,
  });
  const feesQ = useQuery({
    queryKey: ["dash-fees", selected?.id],
    queryFn: () => api.invoicesForStudent(selected!.id),
    enabled: !!selected?.id,
  });

  const attendancePct = useMemo(() => {
    const rows = attendanceQ.data ?? [];
    if (rows.length === 0) return null;
    const present = rows.filter((r) => r.status === "present" || r.status === "late").length;
    return Math.round((present / rows.length) * 100);
  }, [attendanceQ.data]);

  const todayClasses = useMemo(() => {
    return (timetableQ.data ?? [])
      .filter((s) => s.day_of_week === todayIdx && !s.is_break)
      .sort((a, b) => a.period_no - b.period_no);
  }, [timetableQ.data]);

  const pending = useMemo(
    () => (homeworkQ.data ?? []).filter((h) => !DONE.has((h.status ?? "").toLowerCase())),
    [homeworkQ.data],
  );

  // Exams still ahead — the schedule the school (or a teacher) has just set.
  const upcomingExams = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return (examsQ.data ?? [])
      .filter((e) => {
        const end = e.end_date ?? e.start_date;
        return !end || new Date(end) >= today;
      })
      .slice(0, PREVIEW);
  }, [examsQ.data]);
  const dueSoon = useMemo(
    () => [...pending].sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999")).slice(0, PREVIEW),
    [pending],
  );

  const perf = useMemo(() => {
    const g = gradesQ.data ?? [];
    if (g.length === 0) return null;
    // marks_obtained is null for an absentee — treat it as nothing earned
    // rather than letting it poison the average with NaN.
    const pct = (x: { marks_obtained: number | null; max_marks: number | null }) =>
      x.max_marks ? ((x.marks_obtained ?? 0) / x.max_marks) * 100 : 0;
    // Total marks over total maximum, as Grades and the parent's dashboard do:
    // averaging per-paper percentages quoted a different figure for the same child.
    const totalObtained = g.reduce((s, x) => s + (x.marks_obtained ?? 0), 0);
    const totalMax = g.reduce((s, x) => s + (x.max_marks ?? 0), 0);
    const overall = totalMax > 0 ? Math.round((totalObtained / totalMax) * 100) : 0;

    // Newest first. "Last Exam Score" and "Latest Results" both used to read the
    // API array in whatever order it arrived — index 0 was a July result while
    // two August ones sat below it, so the card headed "Latest" was showing the
    // oldest mark. Undated results sort last rather than jumping to the top.
    const byDate = [...g].sort((a, b) =>
      (b.exam_date ?? "").localeCompare(a.exam_date ?? ""),
    );
    const last = Math.round(pct(byDate[0]!));

    // A result with no subject is grouped under the same label the report card
    // already uses. It used to fall into a null bucket whose average could win
    // "Best Subject" and then render as a bare dash, naming no subject at all.
    const bySub = new Map<string, { sum: number; n: number }>();
    for (const x of g) { const k = subjectLabel(x.subject); const e = bySub.get(k) ?? { sum: 0, n: 0 }; e.sum += pct(x); e.n++; bySub.set(k, e); }
    let best = "—"; let bestPct = -1;
    for (const [k, v] of bySub) { const avg = v.sum / v.n; if (avg > bestPct) { bestPct = avg; best = k; } }
    return { overall, last, best, bestPct: Math.round(Math.max(0, bestPct)), letter: gradeLetter(overall), recent: byDate.slice(0, 4) };
  }, [gradesQ.data]);

  const fees = useMemo(() => {
    const items = feesQ.data?.items ?? [];
    if (items.length === 0) return null;
    // A cancelled invoice is not owed, and is not one of "your invoices"
    // either - the same rule the Fees page and the principal's register keep.
    // Counting them here told the child two different amounts on two screens,
    // the Dashboard's larger by every invoice the school had voided (SP-118).
    const live = items.filter((i) => i.status !== "cancelled");
    const billed = live.reduce((s, i) => s + num(i.amount), 0);
    const paid = live.reduce((s, i) => s + num(i.amount_paid), 0);
    const outstanding = Math.max(0, billed - paid);
    const status = outstanding <= 0 ? "Fully Paid" : paid > 0 ? "Partially Paid" : "Payment Due";
    const nextDue = live.filter((i) => i.status !== "paid").map((i) => i.due_date).filter(Boolean).sort()[0] ?? null;
    return { billed, paid, outstanding, status, nextDue, count: live.length };
  }, [feesQ.data]);

  // The API lists pinned notices first, which suits the board. This panel is
  // "Recent": newest first, so a new notice is never behind two older ones.
  const announcements = useMemo(
    () => [...(annQ.data?.items ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    [annQ.data],
  );

  const kpis = [
    { label: "Enrolled Subjects", value: coursesQ.data ? String(coursesQ.data.items.length) : "—", icon: <BookOpen className="h-6 w-6" />, tone: "violet" as const, delta: "This session", href: "/courses" },
    { label: "Classes Today", value: String(todayClasses.length), icon: <CalendarDays className="h-6 w-6" />, tone: "sky" as const, delta: "On your timetable", href: "/timetable" },
    { label: "Pending Assignments", value: String(pending.length), icon: <ClipboardList className="h-6 w-6" />, tone: "amber" as const, delta: pending.length ? "Due soon" : "All caught up", href: "/assignments" },
    { label: "Avg Score", value: perf ? `${perf.overall}%` : "—", icon: <Trophy className="h-6 w-6" />, tone: "emerald" as const, delta: "Across graded work", href: "/grades" },
    { label: "Attendance", value: attendancePct != null ? `${attendancePct}%` : "—", icon: <CircleDashed className="h-6 w-6" />, tone: "rose" as const, delta: "Marked to date", href: "/attendance" },
  ];

  return (
    <DashWash>
      <DashHeading title={`Hi, ${firstName}`} subtitle="Here's what's happening in your classes today." />

      {/* KPI cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {kpis.map((k) => (
          <StatTile key={k.label} label={k.label} value={k.value} icon={k.icon} tone={k.tone} delta={k.delta} href={k.href} onNavigate={router.push} />
        ))}
      </div>

      {/* One grid, not two, so every gutter matches and the rows pack. items-start
          keeps a long panel from stretching its neighbours into columns of empty
          white. Announcements spans the full width — as the 4th of 7 panels it
          would otherwise sit alone in a row with two empty cells beside it. */}
      <div className="mt-5 grid items-start gap-4 lg:grid-cols-3">
        {/* Today's Schedule */}
        <Card className="p-4 sm:p-4">
          <h2 className={`${dashPanelTitle} mb-2.5`}>Today&apos;s Schedule</h2>
          {timetableQ.isLoading ? (
            <p className="py-4 text-center text-sm text-slate-400">Loading…</p>
          ) : todayClasses.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-400">No classes scheduled today. Enjoy the break.</p>
          ) : (
            <div className="space-y-1.5">
              {todayClasses.slice(0, PREVIEW).map((s, i) => (
                <div key={i} className="flex items-center gap-2.5 rounded-lg border border-slate-100 px-2.5 py-1.5">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-brand-50 text-brand-600"><BookOpen className="h-3.5 w-3.5" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-ink-800">{s.subject ?? s.label ?? "Class"}</p>
                    <p className="truncate text-[11px] text-slate-400">{s.teacher ?? "—"}</p>
                  </div>
                  <span className="shrink-0 text-xs font-medium text-slate-500">{fmtTime(s.start_time)}</span>
                </div>
              ))}
            </div>
          )}
          <Link href="/timetable" className={`${footBtn} mt-2.5`}>
            More details{todayClasses.length > PREVIEW ? ` · ${todayClasses.length - PREVIEW} more` : ""}
          </Link>
        </Card>

        {/* Assignments Due */}
        <Card className="p-4 sm:p-4">
          <h2 className={`${dashPanelTitle} mb-2.5`}>Assignments Due</h2>
          {homeworkQ.isLoading ? (
            <p className="py-4 text-center text-sm text-slate-400">Loading…</p>
          ) : dueSoon.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-400">Nothing pending — you're all caught up.</p>
          ) : (
            <div className="space-y-1.5">
              {dueSoon.map((a) => (
                <div key={a.id} className="flex items-center gap-2.5 rounded-lg border border-slate-100 px-2.5 py-1.5">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-amber-50 text-amber-600"><FileText className="h-3.5 w-3.5" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-ink-800">{a.title}</p>
                    <p className="truncate text-[11px] text-slate-400">{a.subject ?? a.task_type}</p>
                  </div>
                  <p className="shrink-0 text-xs text-slate-500">{a.due_date ? `Due ${fmtDay(a.due_date)}` : "—"}</p>
                </div>
              ))}
            </div>
          )}
          <Link href="/assignments" className={`${footBtn} mt-2.5`}>
            More details{pending.length > dueSoon.length ? ` · ${pending.length - dueSoon.length} more` : ""}
          </Link>
        </Card>

        {/* Upcoming Exams */}
        <Card className="p-4 sm:p-4">
          <h2 className={`${dashPanelTitle} mb-2.5`}>Upcoming Exams</h2>
          {examsQ.isLoading ? (
            <p className="py-4 text-center text-sm text-slate-400">Loading…</p>
          ) : upcomingExams.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-400">No exams scheduled right now.</p>
          ) : (
            <div className="space-y-1.5">
              {upcomingExams.map((e) => (
                <Link key={e.id} href="/exams" className="flex items-center gap-2.5 rounded-lg border border-slate-100 bg-white px-2.5 py-1.5 transition hover:border-brand-200 hover:bg-brand-50/50">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-brand-50 text-brand-600"><CalendarClock className="h-3.5 w-3.5" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-ink-800">{e.name}</p>
                    <p className="truncate text-xs capitalize text-slate-400">
                      {e.exam_type.replace(/_/g, " ")}
                      {e.papers.length > 0 && ` · ${e.papers.length} paper${e.papers.length === 1 ? "" : "s"}`}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-xs text-slate-500">{e.start_date ? fmtDay(e.start_date) : "TBA"}</p>
                    {e.results_published && <p className="text-[11px] font-semibold text-emerald-600">Results out</p>}
                  </div>
                </Link>
              ))}
            </div>
          )}
          <Link href="/exams" className={`${footBtn} mt-2.5`}>More details</Link>
        </Card>

        {/* Recent Announcements */}
        <Card className="p-4 sm:p-4 lg:col-span-3">
          <h2 className={`${dashPanelTitle} mb-2.5`}>Recent Announcements</h2>
          {annQ.isLoading ? (
            <p className="py-4 text-center text-sm text-slate-400">Loading…</p>
          ) : announcements.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-400">No announcements yet.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {announcements.slice(0, PREVIEW).map((a) => (
                <div key={a.id} className="flex gap-2.5 rounded-lg border border-slate-100 px-2.5 py-2">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-brand-50 text-brand-600"><Megaphone className="h-3.5 w-3.5" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="truncate text-[13px] font-medium text-ink-800">{a.title}</p>
                      <span className="shrink-0 text-xs text-slate-400">{fmtDay(a.created_at)}</span>
                    </div>
                    {a.body && <NoticeBody body={a.body} inline className="mt-0.5 line-clamp-1 block text-xs text-slate-500" />}
                  </div>
                </div>
              ))}
            </div>
          )}
          <Link href="/announcements" className={`${footBtn} mt-2.5`}>More details</Link>
        </Card>
        {/* Performance Snapshot */}
        <Card className="p-4 sm:p-4">
          <h2 className={`${dashPanelTitle} mb-2.5`}>Performance Snapshot</h2>
          {!perf ? (
            <p className="py-4 text-center text-sm text-slate-400">No results published yet.</p>
          ) : (
            <div className="flex items-center gap-5">
              <div className="relative grid place-items-center">
                <svg viewBox="0 0 36 36" className="h-20 w-20 -rotate-90">
                  <circle cx="18" cy="18" r="15.9155" fill="none" stroke="#ede9fe" strokeWidth="3.5" />
                  <circle cx="18" cy="18" r="15.9155" fill="none" stroke="#0054F8" strokeWidth="3.5" strokeDasharray={`${perf.overall} 100`} strokeLinecap="round" />
                </svg>
                <div className="absolute text-center"><p className="text-lg font-bold text-ink-900">{perf.letter}</p></div>
              </div>
              <div className="flex-1 space-y-3">
                <div>
                  <div className="flex items-baseline justify-between">
                    <span className="text-base font-bold text-ink-900">{perf.last}%</span>
                    <span className="text-xs text-slate-500">Last Exam Score</span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full bg-brand-500" style={{ width: `${perf.last}%` }} /></div>
                </div>
                <div>
                  <div className="flex items-baseline justify-between">
                    <span className="truncate text-sm font-bold text-ink-900">{perf.best}</span>
                    <span className="shrink-0 text-xs text-slate-500">Best Subject</span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full bg-emerald-500" style={{ width: `${perf.bestPct}%` }} /></div>
                </div>
              </div>
            </div>
          )}
          <Link href="/grades" className={`${footBtn} mt-2.5`}>More details</Link>
        </Card>

        {/* Fee Status */}
        <Card className="p-4 sm:p-4">
          <h2 className={`${dashPanelTitle} mb-2.5`}>Fee Status</h2>
          {!fees ? (
            <p className="py-4 text-center text-sm text-slate-400">No invoices yet.</p>
          ) : (
            <>
              <div className={`flex items-center gap-2.5 rounded-xl px-2.5 py-2 ${fees.outstanding <= 0 ? "bg-emerald-50" : "bg-amber-50"}`}>
                <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md ${fees.outstanding <= 0 ? "bg-emerald-100 text-emerald-600" : "bg-amber-100 text-amber-600"}`}><CreditCard className="h-3.5 w-3.5" /></span>
                <div className="min-w-0">
                  <p className={`text-sm font-semibold ${fees.outstanding <= 0 ? "text-emerald-700" : "text-amber-700"}`}>{fees.status}</p>
                  <p className="truncate text-xs text-slate-500">Across {fees.count} invoice(s)</p>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div><p className="text-base font-bold text-emerald-600">{inr(fees.paid)}</p><p className="text-xs text-slate-500">Paid</p></div>
                <div><p className="text-base font-bold text-rose-600">{inr(fees.outstanding)}</p><p className="text-xs text-slate-500">Outstanding</p></div>
                <div><p className="text-sm font-bold text-ink-900">{fees.nextDue ? fmtDay(fees.nextDue) : "—"}</p><p className="text-xs text-slate-500">Next due</p></div>
              </div>
            </>
          )}
          <Link href="/fees" className={`${footBtn} mt-2.5`}>More details</Link>
        </Card>

        {/* Latest Results */}
        <Card className="p-4 sm:p-4">
          <h2 className={`${dashPanelTitle} mb-2.5`}>Latest Results</h2>
          {!perf ? (
            <p className="py-4 text-center text-sm text-slate-400">No results yet.</p>
          ) : (
            <div className="space-y-1.5">
              {perf.recent.slice(0, PREVIEW).map((g, i) => {
                const pct = g.max_marks ? Math.round(((g.marks_obtained ?? 0) / g.max_marks) * 100) : 0;
                return (
                  <div key={i} className="flex items-center gap-2.5">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-brand-50 text-brand-600"><GraduationCap className="h-3.5 w-3.5" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-ink-800">{g.exam}</p>
                      <p className="truncate text-[11px] text-slate-400">{subjectLabel(g.subject)}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-bold text-ink-900">{g.marks_obtained}/{g.max_marks}</p>
                      <p className="text-[11px] font-semibold text-brand-600">{g.grade_letter ?? gradeLetter(pct)} · {pct}%</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <Link href="/grades" className={`${footBtn} mt-2.5`}>More details</Link>
        </Card>
      </div>

      {/* Bottom banner */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-brand-100 bg-brand-50/60 p-5">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-100 text-brand-600"><Bell className="h-5 w-5" /></span>
          <div>
            <p className="text-sm font-semibold text-ink-900">
              You have {pending.length} pending assignment{pending.length === 1 ? "" : "s"}
              {fees && fees.outstanding > 0 ? ` and ${inr(fees.outstanding)} in fees due` : ""}.
            </p>
            <p className="text-xs text-slate-500">Stay on track with your timetable and assignments.</p>
          </div>
        </div>
        <Link href="/assignments" className={dashPrimaryBtn}>View My Tasks</Link>
      </div>
    </DashWash>
  );
}
