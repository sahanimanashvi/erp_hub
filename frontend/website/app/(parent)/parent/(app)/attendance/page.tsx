"use client";

import { useMemo, useState } from "react";
import { CalendarCheck, CheckCircle2, ChevronLeft, ChevronRight, CircleDashed, Clock, Loader2, Rows3, XCircle } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api, type ChildAttendanceDay } from "@skolar/api";
import { Card } from "@parent/components/ui";
import { useDates } from "@parent/lib/preferences";
import { useChildren } from "@parent/lib/children";

const STATUS: Record<ChildAttendanceDay["status"], { label: string; badge: string; icon: React.ReactNode }> = {
  present: { label: "Present", badge: "bg-emerald-50 text-emerald-700", icon: <CheckCircle2 className="h-4 w-4 text-emerald-500" /> },
  late: { label: "Late", badge: "bg-amber-50 text-amber-700", icon: <Clock className="h-4 w-4 text-amber-500" /> },
  absent: { label: "Absent", badge: "bg-rose-50 text-rose-700", icon: <XCircle className="h-4 w-4 text-rose-500" /> },
  not_marked: { label: "Not marked", badge: "bg-slate-100 text-slate-500", icon: <CircleDashed className="h-4 w-4 text-slate-400" /> },
  holiday: { label: "Holiday", badge: "bg-blue-50 text-blue-700", icon: <CalendarCheck className="h-4 w-4 text-blue-500" /> },
};
const PERIOD_STYLE: Record<string, string> = {
  present: "bg-emerald-50 text-emerald-700",
  late: "bg-amber-50 text-amber-700",
  absent: "bg-rose-50 text-rose-700",
};

/** "2026-11" for a date; months are walked from the first of the month. */
const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const shiftMonth = (key: string, by: number) => {
  const [y, m] = key.split("-").map(Number);
  return monthKey(new Date(y!, (m! - 1) + by, 1));
};
const monthLabel = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(y!, m! - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
};

/**
 * A child's attendance as the school ran it (Parent BUG-014 to BUG-018).
 *
 * The page used to list only the days somebody marked and score them, so two
 * marked days in a month read as "100%": the unmarked school days were not
 * there, a period missed inside a "present" day was invisible, and the subjects
 * with no period marked yet vanished. It now shows days and periods side by
 * side, walks the month day by day (not marked and holidays included), lists
 * each day's periods, and names every subject on the timetable.
 */
export default function AttendancePage() {
  const dates = useDates();
  const fmtDate = (d: string) => dates.day(d, { weekday: true }, d);
  const { activeChild, isLoading: childLoading } = useChildren();
  const thisMonth = monthKey(new Date());
  const [month, setMonth] = useState(thisMonth);
  const cid = activeChild?.id;

  const attQ = useQuery({
    queryKey: ["child-attendance", cid],
    queryFn: () => api.childAttendance(cid!),
    enabled: !!cid,
  });
  const daysQ = useQuery({
    queryKey: ["child-attendance-days", cid, month],
    queryFn: () => api.childAttendanceDays(cid!, month),
    enabled: !!cid,
  });
  const periodQ = useQuery({
    queryKey: ["child-subject-attendance", cid],
    queryFn: () => api.childSubjectAttendance(cid!),
    enabled: !!cid,
  });

  const records = attQ.data ?? [];
  const counts = useMemo(() => {
    const c = { present: 0, late: 0, absent: 0 };
    records.forEach((r) => { if (r.status in c) c[r.status] += 1; });
    return c;
  }, [records]);
  const total = records.length;
  const dayPct = total ? Math.round(((counts.present + counts.late) / total) * 100) : null;
  const periods = periodQ.data;

  const childName = activeChild
    ? `${activeChild.first_name}${activeChild.last_name ? ` ${activeChild.last_name}` : ""}`
    : "";
  const loading = childLoading || (!!activeChild && attQ.isLoading);
  const noChild = !childLoading && !activeChild;
  const m = daysQ.data;

  const tiles = [
    {
      icon: <CalendarCheck className="h-6 w-6" />, tile: "bg-brand-50 text-brand-600",
      value: dayPct == null ? "—" : `${dayPct}%`, label: "Days attended",
      sub: total ? `of ${total} day${total === 1 ? "" : "s"} marked` : "No days marked yet",
    },
    {
      icon: <Rows3 className="h-6 w-6" />, tile: "bg-violet-50 text-violet-600",
      value: periods?.percent == null ? "—" : `${Math.round(periods.percent)}%`, label: "Periods attended",
      sub: periods && periods.held ? `${periods.attended} of ${periods.held}, last 30 days` : "No periods marked, last 30 days",
    },
    { icon: <CheckCircle2 className="h-6 w-6" />, tile: "bg-emerald-50 text-emerald-600", value: String(counts.present), label: "Present", sub: "days" },
    { icon: <XCircle className="h-6 w-6" />, tile: "bg-rose-50 text-rose-600", value: String(counts.absent), label: "Absent", sub: "days" },
    { icon: <Clock className="h-6 w-6" />, tile: "bg-amber-50 text-amber-600", value: String(counts.late), label: "Late", sub: "days" },
  ];

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Attendance</h1>
        <p className="mt-1 text-sm text-slate-500">
          {childName ? `${childName}'s attendance record, as marked by their teachers.` : "Your child's attendance record, as marked by their teachers."}
        </p>
      </div>

      {noChild ? (
        <Card><p className="py-10 text-center text-sm text-slate-500">No child is linked to your account yet. Please contact the school office.</p></Card>
      ) : loading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading attendance…</p></Card>
      ) : (
        <>
          {/* Days and periods side by side: a child present all day can still have missed a period. */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {tiles.map((t) => (
              <Card key={t.label} className="flex items-center gap-4 p-5">
                <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${t.tile}`}>{t.icon}</span>
                <div className="min-w-0">
                  <p className="text-2xl font-bold text-ink-900">{t.value}</p>
                  <p className="text-sm text-slate-500">{t.label}</p>
                  <p className="truncate text-xs text-slate-400">{t.sub}</p>
                </div>
              </Card>
            ))}
          </div>

          {/* The month, day by day */}
          <Card className="mt-6 p-0">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
              <div>
                <h2 className="font-semibold text-ink-900">Day by day</h2>
                <p className="text-xs text-slate-400">Pick a day to see its periods, subject by subject.</p>
                {m && (
                  <p className="text-xs text-slate-500">
                    {m.school_days} school day{m.school_days === 1 ? "" : "s"} so far · {m.marked} marked
                    {m.not_marked > 0 && <> · <span className="font-semibold text-slate-600">{m.not_marked} not marked</span></>}
                    {m.days_with_missed_periods > 0 && <> · <span className="font-semibold text-rose-600">{m.days_with_missed_periods} with a missed period</span></>}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => setMonth((k) => shiftMonth(k, -1))} aria-label="Previous month" className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"><ChevronLeft className="h-4 w-4" /></button>
                <span className="min-w-[9rem] text-center text-sm font-semibold text-ink-800">{monthLabel(month)}</span>
                <button type="button" onClick={() => setMonth((k) => shiftMonth(k, 1))} disabled={month >= thisMonth} aria-label="Next month" className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
              </div>
            </div>
            {daysQ.isLoading ? (
              <p className="flex items-center justify-center gap-2 py-12 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
            ) : daysQ.isError ? (
              <p className="py-12 text-center text-sm text-slate-500">Couldn&apos;t load this month. Please try again later.</p>
            ) : !m || m.days.length === 0 ? (
              <p className="py-12 text-center text-sm text-slate-400">No school days in {monthLabel(month)} yet.</p>
            ) : (
              <AttendanceMonthGrid key={`${cid}-${month}`} month={month} days={m.days} fmtDate={fmtDate} />
            )}
          </Card>
          {activeChild && <SubjectAttendance childId={activeChild.id} />}
        </>
      )}
    </>
  );
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Each day's square on the month grid, coloured by how the day went. */
const CELL: Record<ChildAttendanceDay["status"], string> = {
  present: "border-emerald-200 bg-emerald-50 text-emerald-800",
  late: "border-amber-200 bg-amber-50 text-amber-800",
  absent: "border-rose-200 bg-rose-50 text-rose-800",
  holiday: "border-blue-200 bg-blue-50 text-blue-800",
  not_marked: "border-slate-200 bg-slate-50 text-slate-500",
};
const missedAPeriod = (d: ChildAttendanceDay) => d.periods.some((p) => p.status !== "present");

/**
 * The month as a calendar (Parent TEST 2 BUG-11): every day a square coloured
 * by its status, and a picked day's periods listed below it. It replaces a
 * list of dates a parent had to read down; the same facts are all here, the
 * holiday's name, an extra school day and each period's subject and status.
 * A day the endpoint does not return (a weekend, a day still to come) was no
 * school day, and stays a blank square.
 */
function AttendanceMonthGrid({ month, days, fmtDate }: { month: string; days: ChildAttendanceDay[]; fmtDate: (d: string) => string }) {
  const byDate = useMemo(() => new Map(days.map((d) => [d.date, d])), [days]);
  // Opens on the latest school day of the month: today's, in the current month.
  const [picked, setPicked] = useState<string | null>(() => days[days.length - 1]?.date ?? null);
  const [y, mo] = month.split("-").map(Number);
  const lead = new Date(y!, mo! - 1, 1).getDay();
  const count = new Date(y!, mo!, 0).getDate();
  const cells: Array<string | null> = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`),
  ];
  const day = picked ? byDate.get(picked) : undefined;
  const s = day ? STATUS[day.status] : null;
  return (
    <div className="p-4">
      <div className="grid grid-cols-7 gap-1 pb-1.5 sm:gap-1.5">
        {WEEKDAYS.map((w) => (
          <div key={w} className="text-center text-[10px] font-semibold uppercase tracking-wide text-slate-400 sm:text-xs">
            <span className="sm:hidden">{w.slice(0, 1)}</span>
            <span className="hidden sm:inline">{w}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {cells.map((iso, i) => {
          if (!iso) return <div key={`pad-${i}`} />;
          const d = byDate.get(iso);
          const n = Number(iso.slice(8, 10));
          if (!d) {
            return (
              <div key={iso} className="flex min-h-[44px] items-start rounded-lg border border-transparent p-1.5 text-xs font-medium text-slate-300 sm:min-h-[64px]" title="No school day">
                {n}
              </div>
            );
          }
          const label = d.status === "holiday" ? d.holiday ?? STATUS.holiday.label : STATUS[d.status].label;
          return (
            <button
              key={iso}
              type="button"
              onClick={() => setPicked(iso)}
              aria-pressed={picked === iso}
              aria-label={`${fmtDate(iso)}: ${label}${missedAPeriod(d) ? ", missed a period" : ""}`}
              title={label}
              className={`relative flex min-h-[44px] flex-col items-start justify-between rounded-lg border p-1.5 text-left text-xs font-semibold transition hover:brightness-95 sm:min-h-[64px] ${CELL[d.status]} ${picked === iso ? "ring-2 ring-brand-500 ring-offset-1" : ""}`}
            >
              <span>{n}</span>
              <span className="hidden truncate text-[10px] font-medium sm:block sm:max-w-full">{label}</span>
              {missedAPeriod(d) && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-rose-500" />}
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-500">
        {(["present", "late", "absent", "holiday", "not_marked"] as const).map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5"><span className={`h-3 w-3 rounded border ${CELL[k]}`} /> {STATUS[k].label}</span>
        ))}
        <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-rose-500" /> Missed a period</span>
      </div>

      {day && s && (
        <div className="mt-4 rounded-xl border border-slate-100 bg-slate-50/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {s.icon}
              <span className="text-sm font-semibold text-ink-800">{fmtDate(day.date)}</span>
              {day.extra && <span className="truncate text-xs text-blue-600">Extra school day ({day.extra})</span>}
            </div>
            <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.badge}`}>{day.status === "holiday" ? day.holiday ?? s.label : s.label}</span>
          </div>
          {day.periods.length > 0 ? (
            <ul className="mt-3 divide-y divide-slate-100 rounded-lg bg-white">
              {[...day.periods].sort((a, b) => a.period_no - b.period_no).map((p) => (
                <li key={p.period_no} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0 truncate text-ink-800"><span className="mr-2 text-xs font-semibold text-slate-400">P{p.period_no}</span>{p.subject ?? "Period"}</span>
                  <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold ${PERIOD_STYLE[p.status] ?? "bg-slate-100 text-slate-600"}`}>
                    {p.status === "present" ? "Present" : p.status === "absent" ? "Absent" : "Late"}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-slate-500">
              {day.status === "holiday" ? "The school was closed." : "No period attendance was marked for this day."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Attendance in each subject over the last 30 days, from the period register.
 *  Every subject on the class timetable is listed, so a subject with no period
 *  marked says so instead of vanishing (BUG-017). */
function SubjectAttendance({ childId }: { childId: string }) {
  const q = useQuery({ queryKey: ["child-subject-attendance", childId], queryFn: () => api.childSubjectAttendance(childId) });
  const tt = useQuery({ queryKey: ["child-timetable", childId], queryFn: () => api.childTimetable(childId) });
  const rows = useMemo(() => {
    const marked = q.data?.subjects ?? [];
    const names = new Set(marked.map((x) => x.subject));
    const timetabled = [...new Set(((tt.data ?? []) as Array<{ subject: string | null }>).map((s) => s.subject).filter((s): s is string => !!s))]
      .filter((s) => !names.has(s))
      .map((subject) => ({ subject, held: 0, attended: 0, percent: null as number | null }));
    return [...marked, ...timetabled].sort((a, b) => a.subject.localeCompare(b.subject));
  }, [q.data, tt.data]);
  return (
    <Card className="mt-6">
      <h2 className="font-semibold text-ink-900">By subject, last 30 days</h2>
      <p className="text-xs text-slate-500">Periods attended out of periods held</p>
      {q.isLoading ? (
        <p className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
      ) : q.isError ? (
        <p className="py-8 text-center text-sm text-slate-500">Couldn&apos;t load subject attendance. Please try again later.</p>
      ) : rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-400">No period attendance has been marked in the last 30 days.</p>
      ) : (
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((x) => (
            <li key={x.subject} className="rounded-xl bg-slate-50 p-3">
              <p className="text-sm font-medium text-ink-800">{x.subject}</p>
              {x.held === 0 ? (
                <p className="text-sm text-slate-400">No periods marked</p>
              ) : (
                <p className={`text-lg font-bold ${x.percent !== null && x.percent < 75 ? "text-rose-600" : "text-ink-900"}`}>
                  {x.percent == null ? "—" : `${Math.round(x.percent)}%`} <span className="text-xs font-normal text-slate-500">{x.attended} of {x.held}</span>
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
