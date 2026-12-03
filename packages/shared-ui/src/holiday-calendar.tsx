"use client";

import { Fragment, useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "./lib/cn";

/**
 * The school holiday calendar as a month grid.
 *
 * Lives here rather than in a portal because the principal maintains the
 * calendar and staff/students read it — the same grid, so the same component.
 * Kept structural (no @skolar/api import) like NotificationBell, so this package
 * stays dependency-free.
 */
export type HolidayEntry = {
  id: string;
  date: string; // YYYY-MM-DD — the first day
  /** The last day, inclusive. Absent or equal to `date` for a single day. */
  end_date?: string;
  name: string;
  type?: string;
  description?: string;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// The four types the principal's Add Event & Holiday form offers.
export const HOLIDAY_TONE: Record<string, { dot: string; chip: string }> = {
  "Public Holiday":  { dot: "bg-emerald-500", chip: "bg-emerald-50 text-emerald-700" },
  "Restricted":      { dot: "bg-amber-500",   chip: "bg-amber-50 text-amber-700" },
  "School Function": { dot: "bg-cyan-500",    chip: "bg-cyan-50 text-cyan-700" },
  "Vacation":        { dot: "bg-blue-500",    chip: "bg-blue-50 text-blue-700" },
  // Not a holiday type: what the academic calendar tags an event with, so a
  // sports day and a holiday are told apart on the same grid at a glance.
  "Event":           { dot: "bg-violet-500",  chip: "bg-violet-50 text-violet-700" },
  // The three types the Setup → Academic Year holiday form offers. Without
  // these they fell through to grey, which made the calendar look like it did
  // not recognise the school's own entries.
  "National Holiday": { dot: "bg-emerald-500", chip: "bg-emerald-50 text-emerald-700" },
  "School Holiday":   { dot: "bg-blue-500",    chip: "bg-blue-50 text-blue-700" },
  "Exam Break":       { dot: "bg-rose-500",    chip: "bg-rose-50 text-rose-700" },
};
const FALLBACK = { dot: "bg-slate-400", chip: "bg-slate-100 text-ink-700" };
/** Records carry free-form types, so an unknown one must still render. */
export const holidayTone = (t?: string) => (t && HOLIDAY_TONE[t]) || FALLBACK;

export const isoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function HolidayCalendarGrid<T extends HolidayEntry = HolidayEntry>({
  holidays,
  className,
  initialMonth,
  wrapEntry,
}: {
  holidays: T[];
  className?: string;
  /** Month to open on. Defaults to the current one. */
  initialMonth?: Date;
  /**
   * Wraps one entry's chip (or its dot on a phone), so a portal can make it a
   * link to where that entry lives (an exam to Exams) with its own Link, which
   * this package cannot import (Parent BUG-098).
   */
  wrapEntry?: (entry: T, node: ReactNode) => ReactNode;
}) {
  const wrap = (e: T, node: ReactNode) => <Fragment key={e.id}>{wrapEntry ? wrapEntry(e, node) : node}</Fragment>;
  const today = useMemo(() => new Date(), []);
  const [cursor, setCursor] = useState(() => {
    const base = initialMonth ?? today;
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const year = cursor.getFullYear();
  const month = cursor.getMonth();

  // date -> entries, so a day cell is a lookup rather than a scan of the year.
  // A vacation is one entry covering many days, so it is expanded here: every
  // day the school is shut has to look shut, not just the first one.
  const byDate = useMemo(() => {
    const m = new Map<string, T[]>();
    holidays.forEach((h) => {
      const start = new Date(`${h.date}T00:00:00`);
      const end = new Date(`${h.end_date && h.end_date > h.date ? h.end_date : h.date}T00:00:00`);
      if (Number.isNaN(start.getTime())) return;
      for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        const key = isoDate(d);
        m.set(key, [...(m.get(key) ?? []), h]);
      }
    });
    return m;
  }, [holidays]);

  // Leading blanks so the 1st sits under its real weekday, then the month's days.
  const cells = useMemo(() => {
    const lead = new Date(year, month, 1).getDay();
    const days = new Date(year, month + 1, 0).getDate();
    return [
      ...Array.from({ length: lead }, () => null),
      ...Array.from({ length: days }, (_, i) => new Date(year, month, i + 1)),
    ];
  }, [year, month]);

  const todayIso = isoDate(today);
  const step = (by: number) => setCursor(new Date(year, month + by, 1));

  return (
    <div className={cn("overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm", className)}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4 sm:px-6">
        <h2 className="text-lg font-bold text-ink-900">
          {MONTHS[month]} <span className="font-medium text-slate-400">{year}</span>
        </h2>
        <div className="flex items-center gap-2">
          <button
            type="button" onClick={() => step(-1)} aria-label="Previous month"
            className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-ink-700 transition hover:bg-slate-50"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button" onClick={() => setCursor(new Date(today.getFullYear(), today.getMonth(), 1))}
            className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-ink-700 transition hover:bg-slate-50"
          >
            Today
          </button>
          <button
            type="button" onClick={() => step(1)} aria-label="Next month"
            className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-ink-700 transition hover:bg-slate-50"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="p-3 sm:overflow-x-auto sm:p-6">
        <div className="sm:min-w-[640px]">
          <div className="grid grid-cols-7 gap-1 pb-2 sm:gap-1.5">
            {WEEKDAYS.map((d) => (
              // One letter on a phone: seven three-letter headings do not fit
              // in 390px, and "S M T W T F S" is how a phone calendar reads.
              <div key={d} className="text-center text-[10px] font-semibold uppercase tracking-wide text-slate-400 sm:px-1 sm:text-xs">
                <span className="sm:hidden">{d.slice(0, 1)}</span>
                <span className="hidden sm:inline">{d}</span>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
            {cells.map((d, i) => {
              if (!d) return <div key={`pad-${i}`} className="min-h-[46px] rounded-lg bg-slate-50/40 sm:min-h-[104px] sm:rounded-xl" />;
              const key = isoDate(d);
              const dayEntries = byDate.get(key) ?? [];
              const isToday = key === todayIso;
              return (
                <div
                  key={key}
                  className={cn(
                    "min-h-[46px] rounded-lg border bg-white p-1 transition sm:min-h-[104px] sm:rounded-xl sm:p-2",
                    isToday ? "border-brand-300 bg-brand-50/50" : dayEntries.length ? "border-slate-200" : "border-slate-100",
                  )}
                >
                  <div className="flex items-center justify-between sm:mb-1.5">
                    <span className={cn(
                      "grid h-5 w-5 place-items-center rounded-md text-[11px] font-bold sm:h-6 sm:w-6 sm:text-xs",
                      isToday ? "bg-brand-600 text-white" : d.getDay() === 0 ? "text-rose-500" : "text-ink-700",
                    )}>
                      {d.getDate()}
                    </span>
                    {dayEntries.length > 1 && <span className="hidden text-[10px] font-semibold text-slate-400 sm:inline">{dayEntries.length}</span>}
                  </div>
                  {/* On a phone a cell is about 43px wide, which fits no name at
                      all — so a marked day carries dots, and the lists beside
                      the calendar say what they are. The named chips are the
                      same entries, shown once there is room for them. */}
                  <div className="mt-0.5 flex flex-wrap justify-center gap-0.5 sm:hidden">
                    {dayEntries.slice(0, 3).map((e) => wrap(e,
                      <span title={e.name} className={cn("block h-1.5 w-1.5 rounded-full", holidayTone(e.type).dot)} />,
                    ))}
                  </div>
                  <div className="hidden space-y-1 sm:block">
                    {dayEntries.map((e) => wrap(e,
                      <div
                        data-holiday={e.name}
                        title={e.description ? `${e.name} — ${e.description}` : e.name}
                        className={cn("flex items-start gap-1.5 rounded-md px-1.5 py-1 text-[11px] font-medium leading-tight", holidayTone(e.type).chip)}
                      >
                        <span className={cn("mt-1 h-1.5 w-1.5 shrink-0 rounded-full", holidayTone(e.type).dot)} />
                        <span className="line-clamp-2">{e.name}</span>
                      </div>,
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 px-4 py-3 sm:px-6">
        {Object.entries(HOLIDAY_TONE).map(([label, t]) => (
          <span key={label} className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <span className={cn("h-2 w-2 rounded-full", t.dot)} /> {label}
          </span>
        ))}
      </div>
    </div>
  );
}
