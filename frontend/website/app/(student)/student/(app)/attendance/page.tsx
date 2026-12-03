"use client";

import { useMemo, useState } from "react";
import { CalendarCheck, CheckCircle2, ChevronLeft, ChevronRight, Clock, Loader2, XCircle } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Card } from "@student/components/ui";
import { useStudent } from "@student/lib/hooks";

const STATUS: Record<string, { label: string; badge: string; icon: React.ReactNode }> = {
  present: { label: "Present", badge: "bg-emerald-50 text-emerald-700", icon: <CheckCircle2 className="h-4 w-4 text-emerald-500" /> },
  late: { label: "Late", badge: "bg-amber-50 text-amber-700", icon: <Clock className="h-4 w-4 text-amber-500" /> },
  absent: { label: "Absent", badge: "bg-rose-50 text-rose-700", icon: <XCircle className="h-4 w-4 text-rose-500" /> },
};

function fmtDate(d: string) {
  try { return new Date(d).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" }); }
  catch { return d; }
}

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------
// Dates are keyed by their raw "YYYY-MM-DD" text and never parsed into a Date.
// `new Date("2026-08-17")` is midnight UTC, which in any negative offset is
// still the 16th locally — a student west of GMT would have seen every mark
// land a day early. Comparing the strings sidesteps the timezone entirely.
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const pad = (n: number) => String(n).padStart(2, "0");
const dayKey = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

/** Cell styling per status. `null` = school day with no mark against it. */
const CELL: Record<string, string> = {
  present: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
  late: "bg-amber-50 text-amber-700 ring-1 ring-amber-200",
  absent: "bg-rose-50 text-rose-700 ring-1 ring-rose-200",
};

/** Monday-first, so the two weekend days sit together at the end. */
function monthGrid(year: number, month: number): (number | null)[] {
  const firstDow = (new Date(year, month, 1).getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = Array(firstDow).fill(null);
  for (let d = 1; d <= days; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export default function AttendancePage() {
  const studentQ = useStudent();
  const attQ = useQuery({ queryKey: ["my-attendance"], queryFn: () => api.myAttendance() });

  const records = attQ.data ?? [];
  const counts = useMemo(() => {
    const c = { present: 0, late: 0, absent: 0 };
    records.forEach((r) => { c[r.status] += 1; });
    return c;
  }, [records]);
  const total = records.length;
  const pct = total ? Math.round(((counts.present + counts.late) / total) * 100) : 0;

  /** date string -> status, for O(1) lookup while painting the grid. */
  const byDate = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of records) m.set(String(r.date).slice(0, 10), r.status);
    return m;
  }, [records]);

  // Open on the month of the most recent mark rather than today: a student
  // looking in a holiday month would otherwise be shown an empty grid and
  // conclude their attendance was missing.
  const latest = useMemo(
    () => records.map((r) => String(r.date).slice(0, 10)).sort().at(-1) ?? null,
    [records],
  );
  const [cursor, setCursor] = useState<{ y: number; m: number } | null>(null);
  const view = useMemo(() => {
    if (cursor) return cursor;
    if (latest) return { y: Number(latest.slice(0, 4)), m: Number(latest.slice(5, 7)) - 1 };
    const now = new Date();
    return { y: now.getFullYear(), m: now.getMonth() };
  }, [cursor, latest]);

  const cells = useMemo(() => monthGrid(view.y, view.m), [view]);
  const monthLabel = new Date(view.y, view.m, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const todayKey = (() => { const n = new Date(); return dayKey(n.getFullYear(), n.getMonth(), n.getDate()); })();

  /** Counts for the month on screen — the tiles above cover the whole record. */
  const monthCounts = useMemo(() => {
    const c = { present: 0, late: 0, absent: 0 };
    for (let d = 1; d <= new Date(view.y, view.m + 1, 0).getDate(); d++) {
      const st = byDate.get(dayKey(view.y, view.m, d));
      if (st && st in c) c[st as keyof typeof c] += 1;
    }
    return c;
  }, [byDate, view]);

  const step = (delta: number) => setCursor(() => {
    const d = new Date(view.y, view.m + delta, 1);
    return { y: d.getFullYear(), m: d.getMonth() };
  });

  const loading = studentQ.isLoading || attQ.isLoading;
  const notLinked = !studentQ.isLoading && !studentQ.data;

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">My Attendance</h1>
        <p className="mt-1 text-sm text-slate-500">Your attendance record, as marked by your teachers.</p>
      </div>

      {notLinked ? (
        <Card><p className="py-10 text-center text-sm text-slate-500">Your login isn&apos;t linked to a student record yet, so we can&apos;t load your attendance. Please ask the school office.</p></Card>
      ) : loading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading your attendance…</p></Card>
      ) : (
        <>
          {/* Summary */}
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="flex items-center gap-4"><span className="grid h-12 w-12 place-items-center rounded-xl bg-brand-50 text-brand-600"><CalendarCheck className="h-6 w-6" /></span><div><p className="text-2xl font-bold text-ink-900">{pct}%</p><p className="text-sm text-slate-500">Overall</p></div></Card>
            <Card className="flex items-center gap-4"><span className="grid h-12 w-12 place-items-center rounded-xl bg-emerald-50 text-emerald-600"><CheckCircle2 className="h-6 w-6" /></span><div><p className="text-2xl font-bold text-ink-900">{counts.present}</p><p className="text-sm text-slate-500">Present</p></div></Card>
            <Card className="flex items-center gap-4"><span className="grid h-12 w-12 place-items-center rounded-xl bg-amber-50 text-amber-600"><Clock className="h-6 w-6" /></span><div><p className="text-2xl font-bold text-ink-900">{counts.late}</p><p className="text-sm text-slate-500">Late</p></div></Card>
            <Card className="flex items-center gap-4"><span className="grid h-12 w-12 place-items-center rounded-xl bg-rose-50 text-rose-600"><XCircle className="h-6 w-6" /></span><div><p className="text-2xl font-bold text-ink-900">{counts.absent}</p><p className="text-sm text-slate-500">Absent</p></div></Card>
          </div>

          {/* Calendar — replaces the flat history list: a month grid answers
              "how have I been doing" at a glance, which a chronological list of
              identical green rows never did. Every marked day is still readable
              individually, on hover or by its colour. */}
          <Card className="mt-6 p-0">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
              <h2 className="font-semibold text-ink-900">Attendance Calendar</h2>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => step(-1)}
                  aria-label="Previous month"
                  className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-ink-800"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="min-w-[9.5rem] text-center text-sm font-semibold text-ink-800">{monthLabel}</span>
                <button
                  onClick={() => step(1)}
                  aria-label="Next month"
                  className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-ink-800"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            {records.length === 0 ? (
              <p className="py-14 text-center text-sm text-slate-400">No attendance has been marked for you yet.</p>
            ) : (
              <div className="p-4">
                <div className="mx-auto grid max-w-3xl grid-cols-7 gap-1.5">
                  {WEEKDAYS.map((w) => (
                    <div key={w} className="pb-1 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-400">{w}</div>
                  ))}
                  {cells.map((d, i) => {
                    if (d === null) return <div key={`pad-${i}`} />;
                    const key = dayKey(view.y, view.m, d);
                    const st = byDate.get(key);
                    const isToday = key === todayKey;
                    return (
                      <div
                        key={key}
                        title={st ? `${fmtDate(key)} — ${STATUS[st]?.label ?? st}` : `${fmtDate(key)} — not marked`}
                        aria-label={st ? `${fmtDate(key)}, ${STATUS[st]?.label ?? st}` : `${fmtDate(key)}, not marked`}
                        // Fixed height, not aspect-square: on a wide screen a
                        // square cell is ~150px tall and a month no longer fits
                        // on screen, which defeats the point of a calendar.
                        className={`grid h-12 place-items-center rounded-lg text-sm font-semibold transition sm:h-14
                          ${st ? CELL[st] : "text-slate-400"}
                          ${isToday ? "outline outline-2 outline-offset-1 outline-brand-400" : ""}`}
                      >
                        {d}
                      </div>
                    );
                  })}
                </div>

                {/* Legend + what this month actually contains. A day with no
                    mark is left plain rather than counted as anything: weekends,
                    holidays and days the teacher never marked are not absences. */}
                <div className="mx-auto mt-4 flex max-w-3xl flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-emerald-50 ring-1 ring-emerald-200" /> Present</span>
                    <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-amber-50 ring-1 ring-amber-200" /> Late</span>
                    <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-rose-50 ring-1 ring-rose-200" /> Absent</span>
                    <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded ring-1 ring-slate-200" /> Not marked</span>
                  </div>
                  <p className="text-xs font-medium text-slate-500">
                    {monthLabel}: <span className="text-emerald-700">{monthCounts.present} present</span>
                    {" · "}<span className="text-amber-700">{monthCounts.late} late</span>
                    {" · "}<span className="text-rose-700">{monthCounts.absent} absent</span>
                  </p>
                </div>
              </div>
            )}
          </Card>

        </>
      )}
    </>
  );
}
