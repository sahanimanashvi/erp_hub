"use client";

/**
 * Attendance Calendar: the month at a glance. Each school day is coloured by
 * how much of the school attended it (present or late out of those marked),
 * and holidays and events from the Academic Calendar are named on their day
 * (Principal BUG-67). A day opens its register, as before; what the calendar
 * adds over the Daily page's date picker is the whole month's pattern at once
 * (BUG-77).
 */

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "@principal/link";
import { ChevronLeft, ChevronRight, CalendarDays, Loader2 } from "lucide-react";
import { api } from "@skolar/api";
import { Card, PageHeader } from "@principal/components/ui";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Good, watch, low: the bands a principal reads a month by. */
function band(pct: number): { cell: string; text: string } {
  if (pct >= 90) return { cell: "bg-emerald-50", text: "text-emerald-700" };
  if (pct >= 75) return { cell: "bg-amber-50", text: "text-amber-700" };
  return { cell: "bg-rose-50", text: "text-rose-700" };
}

export default function AttendanceCalendarPage() {
  const today = new Date();
  const todayIso = today.toLocaleDateString("en-CA");
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth());

  const daysIn = new Date(year, month + 1, 0).getDate();
  const start = `${year}-${pad(month + 1)}-01`;
  const end = `${year}-${pad(month + 1)}-${pad(daysIn)}`;

  const attQ = useQuery({
    queryKey: ["attendance-range", "student", start, end],
    queryFn: () => api.attendanceRange(start, end, "student"),
    enabled: start <= todayIso,
  });
  const calQ = useQuery({ queryKey: ["academic-calendar"], queryFn: () => api.academicCalendar() });

  // Per day: how many were marked and how many of them attended (late counts).
  const byDay = useMemo(() => {
    const m = new Map<string, { marked: number; attended: number }>();
    for (const r of attQ.data ?? []) {
      const d = m.get(r.date) ?? { marked: 0, attended: 0 };
      d.marked += 1;
      if (r.status !== "absent") d.attended += 1;
      m.set(r.date, d);
    }
    return m;
  }, [attQ.data]);

  // Holidays and events on each day they cover.
  const marksOn = useMemo(() => {
    const m = new Map<string, { name: string; holiday: boolean }[]>();
    for (const e of calQ.data ?? []) {
      const last = e.end_date && e.end_date > e.date ? e.end_date : e.date;
      for (let d = new Date(`${e.date}T00:00:00`); d.toLocaleDateString("en-CA") <= last; d.setDate(d.getDate() + 1)) {
        const iso = d.toLocaleDateString("en-CA");
        if (iso < start || iso > end) continue;
        m.set(iso, [...(m.get(iso) ?? []), { name: e.name, holiday: e.source === "holiday" }]);
      }
    }
    return m;
  }, [calQ.data, start, end]);

  const cells = useMemo(() => {
    const first = new Date(year, month, 1).getDay();
    const arr: (number | null)[] = Array.from({ length: first }, () => null);
    for (let d = 1; d <= daysIn; d++) arr.push(d);
    while (arr.length % 7 !== 0) arr.push(null);
    return arr;
  }, [year, month, daysIn]);

  const monthPct = useMemo(() => {
    let marked = 0, attended = 0;
    for (const v of byDay.values()) { marked += v.marked; attended += v.attended; }
    return marked ? Math.round((attended / marked) * 1000) / 10 : null;
  }, [byDay]);

  function shift(delta: number) {
    const m = month + delta;
    if (m < 0) { setMonth(11); setYear((y) => y - 1); }
    else if (m > 11) { setMonth(0); setYear((y) => y + 1); }
    else setMonth(m);
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Attendance Calendar" subtitle="Each school day coloured by how much of the school attended, with holidays and events on their day." />

      <Card className="p-0">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <button onClick={() => shift(-1)} aria-label="Previous month" className="grid h-9 w-9 place-items-center rounded-xl border border-slate-200 text-slate-500 transition hover:bg-slate-50"><ChevronLeft className="h-4 w-4" /></button>
          <div className="text-center">
            <h2 className="flex items-center justify-center gap-2 text-base font-bold text-ink-900"><CalendarDays className="h-4 w-4 text-brand-600" /> {MONTHS[month]} {year}</h2>
            <p className="text-xs text-slate-500">
              {attQ.isFetching ? <span className="inline-flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" /> Reading the registers…</span>
                : monthPct == null ? "Nothing marked this month" : `${monthPct}% attended over the days marked`}
            </p>
          </div>
          <button onClick={() => shift(1)} aria-label="Next month" className="grid h-9 w-9 place-items-center rounded-xl border border-slate-200 text-slate-500 transition hover:bg-slate-50"><ChevronRight className="h-4 w-4" /></button>
        </div>

        <div className="grid grid-cols-7 border-b border-slate-100 text-center text-xs font-semibold uppercase tracking-wide text-slate-400">
          {WEEK.map((w) => <div key={w} className="py-2.5">{w}</div>)}
        </div>

        <div className="grid grid-cols-7">
          {cells.map((d, i) => {
            if (!d) return <div key={i} className="min-h-[92px] border-b border-r border-slate-50" />;
            const iso = `${year}-${pad(month + 1)}-${pad(d)}`;
            const stats = byDay.get(iso);
            const pct = stats && stats.marked ? Math.round((stats.attended / stats.marked) * 100) : null;
            const marks = marksOn.get(iso) ?? [];
            const holiday = marks.some((x) => x.holiday);
            const sunday = i % 7 === 0;
            const future = iso > todayIso;
            const tone = pct != null ? band(pct) : null;
            const bg = tone ? tone.cell : holiday || sunday ? "bg-sky-50/60" : future ? "bg-slate-50/40" : "";
            return (
              <div key={i} className={`min-h-[92px] border-b border-r border-slate-50 ${bg}`}>
                <Link
                  href={`/attendance/student-daily?date=${iso}`}
                  title={pct != null ? `${stats!.attended} of ${stats!.marked} attended` : marks.map((x) => x.name).join(", ") || undefined}
                  className={`group block h-full p-2 ${future ? "pointer-events-none" : ""}`}
                  aria-disabled={future || undefined}
                >
                  <span className={`inline-grid h-7 w-7 place-items-center rounded-full text-sm font-semibold transition ${iso === todayIso ? "bg-gradient-to-r from-accent-400 to-accent-500 text-white" : future ? "text-slate-300" : "text-slate-700 group-hover:bg-brand-50 group-hover:text-brand-700"}`}>{d}</span>
                  {pct != null && <span className={`mt-1 block text-xs font-bold ${tone!.text}`}>{pct}%</span>}
                  {marks.slice(0, 2).map((x, k) => (
                    <span key={k} className={`mt-1 block truncate rounded px-1 py-0.5 text-[10px] font-semibold ${x.holiday ? "bg-sky-100 text-sky-700" : "bg-brand-50 text-brand-700"}`}>{x.name}</span>
                  ))}
                </Link>
              </div>
            );
          })}
        </div>
      </Card>

      <p className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm bg-emerald-100" /> 90% or more attended</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm bg-amber-100" /> 75-89%</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm bg-rose-100" /> Under 75%</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm bg-sky-100" /> Holiday / Sunday</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm bg-brand-50" /> Event</span>
        <span>A past day opens that day&apos;s register.</span>
      </p>
    </div>
  );
}
