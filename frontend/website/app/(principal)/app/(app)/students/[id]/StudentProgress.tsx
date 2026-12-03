"use client";

/**
 * How a student is doing, for their profile: attendance, results, and conduct
 * & health. The profile showed who the child is and what the family owes, but
 * none of this; a principal opening it to answer "how is this child doing?" had
 * to visit the attendance report, the Portfolio and six record pages.
 *
 * Everything here is read from records the school already keeps:
 *   attendance   the register (student-totals, one call per month of the session),
 *                the period register (subject-wise), and student leave requests
 *   results      every exam and gradebook mark (resultsByStudent, the same merged
 *                feed the Portfolio reads)
 *   conduct      the six student-record kinds the Students menu writes to
 *
 * The queries share their keys with the Overview's summary, so switching tabs
 * reads from the cache instead of asking again.
 *
 * Each part shows one session: the profile's Session picker passes its dates
 * (SessionRange), so a past session reads that year's attendance, marks and
 * records instead of always the current one.
 */

import { useMemo, useState, type ReactNode } from "react";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Award,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  CalendarX,
  ClipboardList,
  ExternalLink,
  GraduationCap,
  HeartPulse,
  Smile,
  Stethoscope,
  Trophy,
} from "lucide-react";
import { api, type GradeRow, type StudentRecordEntry } from "@skolar/api";
import { Badge, Spinner } from "@principal/components/ui";
import { KeyValue, Panel, PanelHead, StatTile } from "@/components/ProfileBlocks";

/* ── Dates ── */

const pad = (n: number) => String(n).padStart(2, "0");
/** A local calendar day as YYYY-MM-DD (toISOString would shift it to UTC). */
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmtDate = (s: string | null | undefined) => {
  if (!s) return "—";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};
const monthName = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "numeric" });

/** The days one session covers on this profile: `from` its first day, `to` its
 *  last day or today, whichever comes first. */
export type SessionRange = { name: string; from: string; to: string; current: boolean };

/** A session's dates: the school's own, else 1 April of the year its name starts
 *  with (or this academic year's, for the current session) to the next 31 March. */
export function sessionRange(
  year: { name?: string | null; start_date?: string | null; end_date?: string | null } | null | undefined,
  current: boolean,
): SessionRange {
  const t = new Date();
  const today = isoDay(t);
  const named = /^(\d{4})/.exec(year?.name ?? "")?.[1];
  const thisYear = t.getMonth() >= 3 ? t.getFullYear() : t.getFullYear() - 1;
  let from = year?.start_date?.slice(0, 10) || `${current || !named ? thisYear : named}-04-01`;
  // The current session has begun by definition; a start date still ahead is a typo.
  if (current && from > today) from = `${thisYear}-04-01`;
  const end = year?.end_date?.slice(0, 10) || `${Number(from.slice(0, 4)) + 1}-03-31`;
  return { name: year?.name ?? "", from, to: current || end > today ? today : end, current };
}

const inRange = (d: string | null | undefined, r: SessionRange) => !!d && d.slice(0, 10) >= r.from && d.slice(0, 10) <= r.to;

const pctOf = (attended: number, of: number) => (of > 0 ? Math.round((attended / of) * 100) : null);
const pctTone = (p: number | null) => (p == null ? "text-slate-400" : p < 75 ? "font-semibold text-rose-600" : "text-ink-900");

/* ── Data, shared by the tabs and the Overview ── */

type Totals = { working_days: number; present: number; late: number; absent: number };

function useAttendance(studentId: string, range: SessionRange) {
  const { from: start, to: today } = range;
  return useQuery({
    queryKey: ["student-attendance-months", studentId, start, today],
    queryFn: async () => {
      // One request per month of the session so far: the register is summed on
      // the server, so this stays small however long the session has run.
      const months: { ym: string; from: string; to: string }[] = [];
      const [sy, sm] = start.split("-").map(Number);
      for (let d = new Date(sy!, sm! - 1, 1); start <= today && isoDay(d) <= today; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
        const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
        const from = isoDay(d) < start ? start : isoDay(d);
        const to = isoDay(last) > today ? today : isoDay(last);
        months.push({ ym: isoDay(d).slice(0, 7), from, to });
      }
      const rows = await Promise.all(
        months.map(async (m) => ({ ...m, ...(await api.studentAttendanceTotals(studentId, m.from, m.to)) as Totals })),
      );
      const year = rows.reduce<Totals>(
        (t, r) => ({ working_days: t.working_days + r.working_days, present: t.present + r.present, late: t.late + r.late, absent: t.absent + r.absent }),
        { working_days: 0, present: 0, late: 0, absent: 0 },
      );
      return { start, months: rows.reverse(), year, thisMonth: rows[0] ?? null };
    },
    enabled: !!studentId,
  });
}

const RECORD_KINDS = [
  { kind: "achievement", label: "Achievements", href: "/achievements", icon: <Trophy className="h-5 w-5" />, empty: "No achievements recorded." },
  { kind: "activity", label: "Co-curricular Activities", href: "/activities/participation", icon: <Activity className="h-5 w-5" />, empty: "No activities recorded." },
  { kind: "behaviour", label: "Behaviour", href: "/behaviour", icon: <Smile className="h-5 w-5" />, empty: "No behaviour notes." },
  { kind: "discipline", label: "Discipline", href: "/discipline", icon: <AlertTriangle className="h-5 w-5" />, empty: "No discipline entries." },
  { kind: "healthcare", label: "Healthcare", href: "/healthcare", icon: <HeartPulse className="h-5 w-5" />, empty: "No health records." },
  { kind: "medical", label: "Medical Room Visits", href: "/medical-room", icon: <Stethoscope className="h-5 w-5" />, empty: "No medical room visits." },
] as const;

function useRecords(studentId: string, kind: string, range: SessionRange) {
  const q = useQuery({
    queryKey: ["student-records", kind, studentId],
    queryFn: () => api.studentRecords(kind, studentId),
    enabled: !!studentId,
  });
  const data = useMemo(() => q.data?.filter((r) => inRange(r.occurred_on, range)), [q.data, range]);
  return { ...q, data };
}

function useResults(studentId: string, range: SessionRange) {
  const q = useQuery({ queryKey: ["student-results", studentId], queryFn: () => api.resultsByStudent(studentId), enabled: !!studentId });
  // A mark with no exam date is counted in the current session only.
  const data = useMemo(() => q.data?.filter((r) => (r.exam_date ? inRange(r.exam_date, range) : range.current)), [q.data, range]);
  return { ...q, data };
}

/** One exam's papers, with its total. Marks of an absent paper count as zero of its maximum. */
type ExamGroup = { key: string; exam: string; type: string; date: string | null; papers: GradeRow[]; got: number; max: number; pct: number | null; held: boolean };

/** The session an exam date falls in, by its starting year (sessions run April to March). */
const sessionYearOf = (d: string | null | undefined) => {
  if (!d) return "";
  const y = Number(d.slice(0, 4));
  return String(Number(d.slice(5, 7)) >= 4 ? y : y - 1);
};

function groupExams(rows: GradeRow[]): ExamGroup[] {
  const by = new Map<string, ExamGroup>();
  for (const r of rows) {
    // The session is part of the key: every year has its own "Unit Test 1", and
    // keyed on name alone five years of them were summed into one card (392/500).
    const key = `${r.exam}|${r.exam_type}|${sessionYearOf(r.exam_date)}`;
    const g = by.get(key) ?? { key, exam: r.exam, type: r.exam_type, date: r.exam_date, papers: [], got: 0, max: 0, pct: null, held: false };
    g.papers.push(r);
    if (r.max_marks) { g.max += Number(r.max_marks); g.got += Number(r.marks_obtained ?? 0); }
    if (r.published === false) g.held = true;
    if (r.exam_date && (!g.date || r.exam_date > g.date)) g.date = r.exam_date;
    by.set(key, g);
  }
  return [...by.values()]
    .map((g) => ({ ...g, pct: g.max > 0 ? Math.round((g.got / g.max) * 100) : null }))
    .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
}

function averageOf(rows: GradeRow[]): number | null {
  const marked = rows.filter((r) => r.marks_obtained != null && Number(r.max_marks) > 0);
  if (!marked.length) return null;
  return Math.round((marked.reduce((s, r) => s + Number(r.marks_obtained) / Number(r.max_marks), 0) / marked.length) * 100);
}

/* ── Overview: four tiles on how the child is doing ── */

export function StudentProgressTiles({ studentId, range }: { studentId: string; range: SessionRange }) {
  const att = useAttendance(studentId, range);
  const res = useResults(studentId, range);
  const ach = useRecords(studentId, "achievement", range);
  const dis = useRecords(studentId, "discipline", range);
  const y = att.data?.year;
  const yearPct = y ? pctOf(y.present + y.late, y.working_days) : null;
  const avg = averageOf(res.data ?? []);
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatTile
        label={range.current ? "Attendance This Session" : `Attendance ${range.name}`}
        value={att.isLoading ? "…" : yearPct == null ? "—" : `${yearPct}%`}
        hint={y && y.working_days ? `${y.present + y.late} of ${y.working_days} days · ${y.absent} absent` : "Nothing marked yet"}
        hintTone={yearPct != null && yearPct < 75 ? "font-medium text-rose-600" : undefined}
        icon={<CalendarCheck className="h-5 w-5" />}
        tint="bg-gradient-to-br from-sky-500 to-sky-600"
      />
      <StatTile
        label="Average Score"
        value={res.isLoading ? "…" : avg == null ? "—" : `${avg}%`}
        hint={(res.data ?? []).length ? `Across ${groupExams(res.data ?? []).length} exam${groupExams(res.data ?? []).length === 1 ? "" : "s"}` : "No marks yet"}
        icon={<GraduationCap className="h-5 w-5" />}
        tint="bg-gradient-to-br from-emerald-500 to-emerald-600"
      />
      <StatTile label="Achievements" value={ach.isLoading ? "…" : (ach.data ?? []).length} icon={<Trophy className="h-5 w-5" />} tint="bg-gradient-to-br from-amber-400 to-amber-500" />
      <StatTile
        label="Discipline Entries"
        value={dis.isLoading ? "…" : (dis.data ?? []).length}
        hintTone="font-medium text-rose-600"
        hint={(dis.data ?? []).length ? `Latest ${fmtDate(latest(dis.data ?? [])?.occurred_on)}` : undefined}
        icon={<AlertTriangle className="h-5 w-5" />}
        tint="bg-gradient-to-br from-rose-400 to-rose-500"
      />
    </div>
  );
}

const latest = (xs: StudentRecordEntry[]) => [...xs].sort((a, b) => b.occurred_on.localeCompare(a.occurred_on))[0];

/* ── Attendance tab ── */

export function StudentAttendanceTab({ studentId, range }: { studentId: string; range: SessionRange }) {
  const att = useAttendance(studentId, range);
  const { from: start, to: today } = range;
  const subjQ = useQuery({ queryKey: ["student-subject-attendance", studentId, start, today], queryFn: () => api.studentSubjectAttendance(studentId, start, today), enabled: !!studentId && start <= today });
  const leaveQ = useQuery({ queryKey: ["student-leave-requests"], queryFn: () => api.studentLeaveRequests() });
  const leaves = useMemo(
    () => (leaveQ.data ?? []).filter((l) => l.student_id === studentId && inRange(l.from_date, range)).sort((a, b) => b.from_date.localeCompare(a.from_date)),
    [leaveQ.data, studentId, range],
  );

  if (att.isLoading) return <Panel><div className="p-5"><Spinner /></div></Panel>;
  if (att.isError || !att.data) return <Panel><p className="p-5 text-sm text-slate-500">Couldn&apos;t load attendance just now.</p></Panel>;
  const { year, months, thisMonth } = att.data;
  const yearPct = pctOf(year.present + year.late, year.working_days);
  const monthPct = thisMonth ? pctOf(thisMonth.present + thisMonth.late, thisMonth.working_days) : null;
  const subjects = subjQ.data?.subjects ?? [];

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label={range.current ? "This Session" : `Session ${range.name}`} value={yearPct == null ? "—" : `${yearPct}%`} hint={`Since ${fmtDate(att.data.start)}`} hintTone={yearPct != null && yearPct < 75 ? "font-medium text-rose-600" : undefined} icon={<CalendarCheck className="h-5 w-5" />} tint="bg-gradient-to-br from-sky-500 to-sky-600" />
        <StatTile label={range.current ? "This Month" : "Last Month"} value={monthPct == null ? "—" : `${monthPct}%`} hint={thisMonth && thisMonth.working_days ? `${thisMonth.present + thisMonth.late} of ${thisMonth.working_days} days` : "Nothing marked yet"} icon={<CalendarDays className="h-5 w-5" />} tint="bg-gradient-to-br from-brand-500 to-brand-700" />
        <StatTile label="Days Absent" value={year.absent} hint={range.current ? "This session" : `Session ${range.name}`} icon={<CalendarX className="h-5 w-5" />} tint="bg-gradient-to-br from-rose-400 to-rose-500" />
        <StatTile label="Days Late" value={year.late} hint="Counted as present" icon={<ClipboardList className="h-5 w-5" />} tint="bg-gradient-to-br from-amber-400 to-amber-500" />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel>
          <PanelHead icon={<CalendarDays className="h-5 w-5" />} title="Month by Month" />
          {year.working_days === 0 ? (
            <p className="p-5 text-sm text-slate-500">No attendance has been marked for this student {range.current ? "this session" : `in ${range.name}`}.</p>
          ) : (
            <div className="overflow-x-auto p-5">
              <table className="w-full min-w-[480px] text-sm">
                <thead>
                  <tr className="text-left"><th>Month</th><th className="text-right">Days</th><th className="text-right">Present</th><th className="text-right">Late</th><th className="text-right">Absent</th><th className="text-right">%</th></tr>
                </thead>
                <tbody>
                  {months.filter((m) => m.working_days > 0).map((m) => {
                    const p = pctOf(m.present + m.late, m.working_days);
                    return (
                      <tr key={m.ym}>
                        <td className="font-medium text-ink-900">{monthName(m.ym)}</td>
                        <td className="text-right">{m.working_days || "—"}</td>
                        <td className="text-right text-emerald-700">{m.working_days ? m.present : "—"}</td>
                        <td className="text-right text-amber-700">{m.working_days ? m.late : "—"}</td>
                        <td className="text-right text-rose-700">{m.working_days ? m.absent : "—"}</td>
                        <td className={`text-right ${pctTone(p)}`}>{p == null ? "—" : `${p}%`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="mt-3 text-xs text-slate-400">Only months with attendance marked are listed.</p>
            </div>
          )}
        </Panel>

        <Panel>
          <PanelHead icon={<BookOpen className="h-5 w-5" />} title="Subject-wise" />
          {subjQ.isLoading ? (
            <p className="p-5 text-sm text-slate-400">Loading…</p>
          ) : subjects.length === 0 ? (
            <p className="p-5 text-sm text-slate-500">Period-wise attendance hasn&apos;t been taken for this student&apos;s class, so there is no split by subject.</p>
          ) : (
            <div className="overflow-x-auto p-5">
              <table className="w-full min-w-[420px] text-sm">
                <thead>
                  <tr className="text-left"><th>Subject</th><th className="text-right">Periods</th><th className="text-right">Attended</th><th className="text-right">%</th></tr>
                </thead>
                <tbody>
                  {subjects.map((s) => (
                    <tr key={s.subject}>
                      <td className="font-medium text-ink-900">{s.subject}</td>
                      <td className="text-right">{s.held}</td>
                      <td className="text-right">{s.attended}</td>
                      <td className={`text-right ${pctTone(s.percent == null ? null : Math.round(s.percent))}`}>{s.percent == null ? "—" : `${Math.round(s.percent)}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>

      <Panel>
        <PanelHead icon={<CalendarX className="h-5 w-5" />} title="Leave Requests" />
        {leaveQ.isLoading ? (
          <p className="p-5 text-sm text-slate-400">Loading…</p>
        ) : leaves.length === 0 ? (
          <p className="p-5 text-sm text-slate-500">No leave requests from this student&apos;s family {range.current ? "this session" : `in ${range.name}`}.</p>
        ) : (
          <div className="overflow-x-auto p-5">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left"><th>Type</th><th>From</th><th>To</th><th className="text-right">Days</th><th>Reason</th><th>Status</th></tr>
              </thead>
              <tbody>
                {leaves.map((l) => (
                  <tr key={l.id}>
                    <td className="font-medium capitalize text-ink-900">{l.leave_type}</td>
                    <td className="text-slate-600">{fmtDate(l.from_date)}</td>
                    <td className="text-slate-600">{fmtDate(l.to_date)}</td>
                    <td className="text-right">{l.days}</td>
                    <td className="text-slate-600">{l.reason || "—"}</td>
                    <td><Badge tone={l.status === "approved" ? "green" : l.status === "pending" ? "amber" : "slate"}>{l.status.charAt(0).toUpperCase() + l.status.slice(1)}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}

/* ── Results tab ── */

export function StudentResultsTab({ studentId, range }: { studentId: string; range: SessionRange }) {
  const res = useResults(studentId, range);
  const rows = useMemo(() => res.data ?? [], [res.data]);
  const exams = useMemo(() => groupExams(rows), [rows]);
  // One exam at a time: a tab per exam, oldest first left to right, so a pupil
  // with years of exams is not one long scroll of mark tables. Opens on the latest.
  const ordered = useMemo(() => [...exams].reverse(), [exams]);
  const [picked, setPicked] = useState<string | null>(null);
  const shown = exams.find((g) => g.key === picked) ?? exams[0];
  const bySubject = useMemo(() => {
    const m = new Map<string, { got: number; max: number }>();
    for (const r of rows) {
      if (!r.subject || r.marks_obtained == null || !Number(r.max_marks)) continue;
      const t = m.get(r.subject) ?? { got: 0, max: 0 };
      t.got += Number(r.marks_obtained); t.max += Number(r.max_marks);
      m.set(r.subject, t);
    }
    return [...m.entries()].map(([subject, t]) => ({ subject, pct: Math.round((t.got / t.max) * 100) })).sort((a, b) => b.pct - a.pct);
  }, [rows]);

  if (res.isLoading) return <Panel><div className="p-5"><Spinner /></div></Panel>;
  if (res.isError) return <Panel><p className="p-5 text-sm text-slate-500">Couldn&apos;t load results just now.</p></Panel>;

  const avg = averageOf(rows);
  const absent = rows.filter((r) => r.is_absent).length;
  const best = bySubject[0];
  const weakest = bySubject.length > 1 ? bySubject[bySubject.length - 1] : undefined;

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Average Score" value={avg == null ? "—" : `${avg}%`} hint={`${rows.length} paper${rows.length === 1 ? "" : "s"} marked`} icon={<GraduationCap className="h-5 w-5" />} tint="bg-gradient-to-br from-emerald-500 to-emerald-600" />
        <StatTile label="Exams" value={exams.length} hint={exams[0] ? `Latest: ${exams[0].exam}` : "None yet"} icon={<ClipboardList className="h-5 w-5" />} tint="bg-gradient-to-br from-brand-500 to-brand-700" />
        <StatTile label="Strongest Subject" value={best ? best.subject : "—"} hint={best ? `${best.pct}% overall` : undefined} icon={<Award className="h-5 w-5" />} tint="bg-gradient-to-br from-amber-400 to-amber-500" />
        <StatTile label="Needs Attention" value={weakest ? weakest.subject : "—"} hint={weakest ? `${weakest.pct}% overall${absent ? ` · ${absent} paper${absent === 1 ? "" : "s"} missed` : ""}` : absent ? `${absent} paper${absent === 1 ? "" : "s"} missed` : undefined} hintTone="font-medium text-rose-600" icon={<AlertTriangle className="h-5 w-5" />} tint="bg-gradient-to-br from-rose-400 to-rose-500" />
      </div>

      {exams.length === 0 ? (
        <Panel><p className="p-5 text-sm text-slate-500">No marks have been recorded for this student {range.current ? "yet" : `in ${range.name}`}.</p></Panel>
      ) : (
        <>
        <Panel>
          <div role="tablist" aria-label="Exams" className="flex gap-1 overflow-x-auto border-b border-slate-100 px-3">
            {ordered.map((g) => {
              const on = g.key === shown?.key;
              const multiYear = new Set(exams.map((e) => sessionYearOf(e.date))).size > 1;
              const yr = sessionYearOf(g.date);
              return (
                <button
                  key={g.key}
                  role="tab"
                  aria-selected={on}
                  onClick={() => setPicked(g.key)}
                  className={`relative -mb-px inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3.5 py-3 text-sm font-medium transition ${on ? "border-brand-600 text-brand-700" : "border-transparent text-slate-600 hover:text-ink-900"}`}
                >
                  {g.exam}
                  {multiYear && yr && <span className="text-xs text-slate-400">{yr}-{String(Number(yr) + 1).slice(-2)}</span>}
                  {g.pct != null && (
                    <span className={`rounded-full px-1.5 text-[11px] font-semibold ${on ? "bg-brand-50 text-brand-700" : "bg-slate-100 text-slate-500"}`}>{g.pct}%</span>
                  )}
                </button>
              );
            })}
          </div>
        </Panel>
        {shown && [shown].map((g) => (
          <Panel key={g.key}>
            <PanelHead
              icon={<GraduationCap className="h-5 w-5" />}
              title={g.exam}
              action={
                <span className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
                  {g.held && <Badge tone="amber">Not released to family</Badge>}
                  <span className="capitalize">{g.type.replace(/_/g, " ")}</span>
                  {g.date && <span>· {fmtDate(g.date)}</span>}
                  {g.pct != null && <span className={`font-semibold ${pctTone(g.pct)}`}>· {g.got}/{g.max} ({g.pct}%)</span>}
                </span>
              }
            />
            <div className="overflow-x-auto p-5">
              <table className="w-full min-w-[520px] text-sm">
                <thead>
                  <tr className="text-left"><th>Subject</th><th className="text-right">Marks</th><th className="text-right">%</th><th className="text-right">Grade</th><th>Remarks</th></tr>
                </thead>
                <tbody>
                  {g.papers.map((r, i) => {
                    const p = r.marks_obtained != null && Number(r.max_marks) > 0 ? Math.round((Number(r.marks_obtained) / Number(r.max_marks)) * 100) : null;
                    return (
                      <tr key={`${r.subject}-${i}`}>
                        <td className="font-medium text-ink-900">{r.subject ?? "—"}</td>
                        <td className="text-right tabular-nums">{r.is_absent ? <span className="font-medium text-rose-600">Absent</span> : r.marks_obtained == null ? "—" : `${r.marks_obtained}/${r.max_marks}`}</td>
                        <td className={`text-right ${pctTone(p)}`}>{p == null ? "—" : `${p}%`}</td>
                        <td className="text-right">{r.grade_letter ?? "—"}</td>
                        <td className="text-slate-600">{r.remarks || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        ))}
        </>
      )}
    </>
  );
}

/* ── Conduct & Health tab ── */

function RecordPanel({ studentId, range, kind, label, href, icon, empty }: (typeof RECORD_KINDS)[number] & { studentId: string; range: SessionRange }) {
  const q = useRecords(studentId, kind, range);
  const items = [...(q.data ?? [])].sort((a, b) => b.occurred_on.localeCompare(a.occurred_on));
  return (
    <Panel>
      <PanelHead
        icon={icon}
        title={`${label}${items.length ? ` (${items.length})` : ""}`}
        action={
          <Link href={href} className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:text-brand-800">
            Open <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        }
      />
      {q.isLoading ? (
        <p className="p-5 text-sm text-slate-400">Loading…</p>
      ) : q.isError ? (
        <p className="p-5 text-sm text-slate-500">Couldn&apos;t load these just now.</p>
      ) : items.length === 0 ? (
        <p className="p-5 text-sm text-slate-500">{empty}</p>
      ) : (
        <dl className="px-5 py-3">
          {items.slice(0, 8).map((r) => (
            <KeyValue
              key={r.id}
              label={fmtDate(r.occurred_on)}
              value={
                <span>
                  {r.title}
                  {(r.category || r.note || r.points != null) && (
                    <span className="block text-xs font-normal text-slate-500">
                      {[r.category, r.points != null ? `${r.points} points` : null, r.note].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </span>
              }
            />
          ))}
          {items.length > 8 && <p className="pt-2 text-xs text-slate-500">and {items.length - 8} more on the {label} page.</p>}
        </dl>
      )}
    </Panel>
  );
}

export function StudentConductTab({ studentId, range }: { studentId: string; range: SessionRange }): ReactNode {
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {RECORD_KINDS.map((k) => <RecordPanel key={k.kind} studentId={studentId} range={range} {...k} />)}
    </div>
  );
}
