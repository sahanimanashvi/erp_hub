"use client";

import { useMemo, useState } from "react";
import Link from "@parent/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { CalendarDays, ChevronLeft, ChevronRight, GraduationCap, Loader2, Palmtree, PartyPopper, Users } from "lucide-react";
import { Card, LoadFailed, PageHeader } from "@parent/components/ui";
import { useChildren } from "@parent/lib/children";
import { useDates } from "@parent/lib/preferences";
import { calendarEntryKind, holidayDays } from "@parent/lib/calendar";

/**
 * The school calendar, built from what the school has actually scheduled.
 *
 * The grid used to be a hand-written month — 18 "Total Events", four holidays
 * and a fixed set of coloured dots on days that meant nothing. It now draws the
 * real month and marks it with three sources: published holidays, the child's
 * exam datesheet, and parent-teacher meetings. A month with nothing scheduled
 * renders empty rather than inventing something to show.
 */
type Kind = "holiday" | "event" | "exam" | "ptm";

const KIND = {
  holiday: { label: "Holiday", dot: "bg-emerald-500", chip: "bg-emerald-50 text-emerald-700", href: "/academic-calendar" },
  event: { label: "Event", dot: "bg-violet-500", chip: "bg-violet-50 text-violet-700", href: "/academic-calendar" },
  exam: { label: "Exam", dot: "bg-brand-600", chip: "bg-brand-50 text-brand-700", href: "/exams" },
  ptm: { label: "Meeting", dot: "bg-amber-500", chip: "bg-amber-50 text-amber-700", href: "/meetings" },
} as const;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * Where one item opens. A holiday or an event opens the academic calendar on
 * that day, with its details showing, not the calendar's first page (Parent
 * BUG-098); an exam opens Exams and a meeting Meetings.
 */
const hrefFor = (kind: Kind, day: string) =>
  kind === "holiday" || kind === "event" ? `${KIND[kind].href}?on=${day}` : KIND[kind].href;

/**
 * The grid's day key, in the *local* calendar.
 *
 * This was `d.toISOString().slice(0, 10)`, which converts to UTC first. East of
 * Greenwich a local midnight is the previous day in UTC, so in IST every cell
 * was keyed one day early: "today" highlighted tomorrow's box and every
 * holiday, exam and meeting was plotted a day late — while the "Coming up"
 * rail beside it, which formats differently, printed the right dates.
 */
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * The local day an API value falls on.
 *
 * Holidays and exam papers arrive as plain "YYYY-MM-DD" dates, which mean that
 * calendar day and must not be shifted. PTM meetings arrive as instants
 * ("2026-09-25T10:30:00Z"), which have to be converted to the reader's zone —
 * a 10:30Z meeting is the afternoon of the 25th in IST, not the 25th in UTC.
 */
function dayKey(value: string): string {
  const s = String(value);
  const hasTime = s.includes("T") || s.includes(" ");
  if (!hasTime) return s.slice(0, 10);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s.slice(0, 10) : iso(d);
}

export default function CalendarPage() {
  const dates = useDates();
  const { activeChild: child, isError: childError } = useChildren();
  const [cursor, setCursor] = useState(() => new Date());
  // The legend is the filter: click a kind to hide or show it (BUG-100).
  const [hidden, setHidden] = useState<Set<Kind>>(() => new Set());
  const toggle = (k: Kind) => setHidden((cur) => {
    const next = new Set(cur);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });

  // The academic calendar, not just holidays: a school event (sports day,
  // parents' evening) belongs on a parent's calendar as much as a closure
  // does, and those were on a list nothing here read.
  const holidaysQ = useQuery({ queryKey: ["academic-calendar"], queryFn: () => api.academicCalendar() });
  const examsQ = useQuery({
    queryKey: ["child-exams", child?.id],
    queryFn: () => api.childExams(child!.id),
    enabled: !!child,
  });
  const ptmQ = useQuery({ queryKey: ["my-ptm"], queryFn: () => api.myPtmMeetings() });

  const loading = holidaysQ.isLoading || examsQ.isLoading || ptmQ.isLoading;
  // All-zero KPI counts read as "nothing is scheduled", which is the wrong
  // story to tell when the calls simply failed.
  const failed = childError || holidaysQ.isError || examsQ.isError || ptmQ.isError;

  /** Every dated thing the school has scheduled, keyed by YYYY-MM-DD. */
  const byDay = useMemo(() => {
    const m = new Map<string, { kind: Kind; label: string }[]>();
    const push = (date: string | null | undefined, kind: Kind, label: string) => {
      if (!date || hidden.has(kind)) return;
      const key = dayKey(String(date));
      m.set(key, [...(m.get(key) ?? []), { kind, label }]);
    };
    // A holiday runs from `date` to `end_date`, both inclusive. Only the first
    // day used to be plotted, so a three-day break showed on its first day alone.
    // An event is kept apart from a holiday: the school is open on sports day.
    for (const h of holidaysQ.data ?? []) {
      const hd = h as { date?: string; holiday_date?: string; end_date?: string | null; title?: string; name?: string; source?: string };
      const kind = calendarEntryKind(hd);
      const label = hd.title ?? hd.name ?? KIND[kind].label;
      const start = hd.date ?? hd.holiday_date;
      for (const day of holidayDays(start, hd.end_date)) push(day, kind, label);
    }
    for (const e of examsQ.data ?? []) {
      const ex = e as { name?: string; start_date?: string; papers?: Array<{ subject?: string; paper_date?: string }> };
      if (ex.papers?.length) {
        for (const p of ex.papers) push(p.paper_date, "exam", `${p.subject ?? "Paper"} — ${ex.name ?? "Exam"}`);
      } else {
        push(ex.start_date, "exam", ex.name ?? "Exam");
      }
    }
    for (const p of ptmQ.data ?? []) {
      const m2 = p as { title?: string; scheduled_at?: string; student_id?: string | null };
      // The endpoint returns a meeting about any of this parent's children, so
      // one about a sibling stays off this child's calendar. A meeting about
      // no child in particular is still the parent's own.
      if (m2.student_id && m2.student_id !== child?.id) continue;
      push(m2.scheduled_at, "ptm", m2.title ?? "Parent-teacher meeting");
    }
    return m;
  }, [holidaysQ.data, examsQ.data, ptmQ.data, child?.id, hidden]);

  /** The visible month as a 6x7 grid, Sunday first. */
  const grid = useMemo(() => {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const start = new Date(first);
    start.setDate(1 - first.getDay());
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  }, [cursor]);

  const monthKeys = useMemo(
    () => new Set(grid.filter((d) => d.getMonth() === cursor.getMonth()).map(iso)),
    [grid, cursor],
  );

  const counts = useMemo(() => {
    let holiday = 0, event = 0, exam = 0, ptm = 0;
    for (const [day, items] of byDay) {
      if (!monthKeys.has(day)) continue;
      for (const it of items) {
        if (it.kind === "holiday") holiday++;
        else if (it.kind === "event") event++;
        else if (it.kind === "exam") exam++;
        else ptm++;
      }
    }
    return { holiday, event, exam, ptm, total: holiday + event + exam + ptm };
  }, [byDay, monthKeys]);

  const upcoming = useMemo(() => {
    const today = iso(new Date());
    return [...byDay.entries()]
      .filter(([d]) => d >= today)
      .sort(([a], [b]) => a.localeCompare(b))
      .flatMap(([d, items]) => items.map((it) => ({ date: d, ...it })))
      .slice(0, 8);
  }, [byDay]);

  const monthLabel = cursor.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const todayKey = iso(new Date());

  return (
    <>
      <PageHeader title="School Calendar" subtitle="Holidays, events, exam dates and meetings the school has scheduled." />

      {failed ? (
        <LoadFailed what="the school calendar" onRetry={() => window.location.reload()} />
      ) : (
      <>
      {/* Counts are for the month shown; days of the next and previous month
          in the grid are dimmed and not counted (BUG-099). */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[
          { label: `In ${cursor.toLocaleDateString(undefined, { month: "long" })}`, value: counts.total, icon: <CalendarDays className="h-5 w-5" />, tile: "bg-brand-50 text-brand-600" },
          { label: "Holidays", value: counts.holiday, icon: <Palmtree className="h-5 w-5" />, tile: "bg-emerald-50 text-emerald-600" },
          { label: "Events", value: counts.event, icon: <PartyPopper className="h-5 w-5" />, tile: "bg-violet-50 text-violet-600" },
          { label: "Exam days", value: counts.exam, icon: <GraduationCap className="h-5 w-5" />, tile: "bg-brand-50 text-brand-600" },
          { label: "Meetings", value: counts.ptm, icon: <Users className="h-5 w-5" />, tile: "bg-amber-50 text-amber-600" },
        ].map((k) => (
          <Card key={k.label} className="flex items-center gap-3">
            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${k.tile}`}>{k.icon}</span>
            <div>
              <p className="text-2xl font-bold text-ink-900">{loading ? "—" : k.value}</p>
              <p className="text-sm text-slate-500">{k.label}</p>
            </div>
          </Card>
        ))}
      </div>

      {/* `min-w-0` on the grid items: a grid item defaults to min-width:auto, so
          it refuses to shrink below its content's min-content width. Without it
          the month grid's own scroll container never engages — the card stretches
          instead, and the whole page scrolls sideways on a 375px phone. */}
      <div className="mt-6 grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <Card className="min-w-0">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-bold text-ink-900">{monthLabel}</h2>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}
                className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100"
                aria-label="Previous month"
              ><ChevronLeft className="h-4 w-4" /></button>
              <button
                onClick={() => setCursor(new Date())}
                className="rounded-lg px-3 py-1.5 text-xs font-semibold text-brand-600 transition hover:bg-brand-50"
              >Today</button>
              <button
                onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}
                className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100"
                aria-label="Next month"
              ><ChevronRight className="h-4 w-4" /></button>
            </div>
          </div>

          {/* A month grid cannot reflow below seven columns, so it scrolls inside
              its own box. Without this the whole page scrolled sideways on a
              375px phone. */}
          <div className="-mx-1 overflow-x-auto px-1">
          <div className="min-w-[19rem]">
          <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold uppercase tracking-wide text-slate-400">
            {WEEKDAYS.map((d) => <div key={d} className="py-1">{d}</div>)}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {grid.map((d) => {
              const key = iso(d);
              const items = byDay.get(key) ?? [];
              const outside = d.getMonth() !== cursor.getMonth();
              return (
                <div
                  key={key}
                  className={`min-h-[64px] min-w-0 rounded-xl border p-1.5 text-left ${
                    key === todayKey ? "border-brand-300 bg-brand-50/50" : "border-slate-100"
                  } ${outside ? "opacity-40" : ""}`}
                >
                  <span className={`text-xs font-semibold ${key === todayKey ? "text-brand-700" : "text-ink-800"}`}>
                    {d.getDate()}
                  </span>
                  <div className="mt-1 space-y-0.5">
                    {items.slice(0, 2).map((it, i) => (
                      <Link key={i} href={hrefFor(it.kind, key)} className="flex items-center gap-1 truncate text-[10px] text-slate-600 hover:text-brand-700 hover:underline" title={`${it.label}: open`}>
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${KIND[it.kind].dot}`} />
                        <span className="truncate">{it.label}</span>
                      </Link>
                    ))}
                    {items.length > 2 && <p className="text-[10px] text-slate-400">+{items.length - 2} more</p>}
                  </div>
                </div>
              );
            })}
          </div>
          </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-3 border-t border-slate-100 pt-3">
            {(Object.keys(KIND) as Kind[]).map((k) => (
              <button key={k} type="button" onClick={() => toggle(k)} aria-pressed={!hidden.has(k)} title={hidden.has(k) ? `Show ${KIND[k].label.toLowerCase()}s` : `Hide ${KIND[k].label.toLowerCase()}s`}
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition ${hidden.has(k) ? "bg-slate-50 text-slate-300 line-through" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
                <span className={`h-2 w-2 rounded-full ${KIND[k].dot}`} /> {KIND[k].label}
              </button>
            ))}
            <span className="self-center text-[11px] text-slate-400">Click a kind to show or hide it</span>
          </div>
        </Card>

        <Card className="min-w-0">
          <h2 className="mb-4 text-base font-bold text-ink-900">Coming up</h2>
          {loading ? (
            <p className="flex items-center justify-center gap-2 py-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
          ) : upcoming.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">Nothing scheduled yet.</p>
          ) : (
            <div className="space-y-3">
              {upcoming.map((u, i) => (
                <Link key={`${u.date}-${i}`} href={hrefFor(u.kind, u.date)} className="flex items-start gap-3 rounded-2xl border border-slate-100 bg-white p-3 transition hover:border-brand-200 hover:bg-brand-50/40">
                  <span className={`shrink-0 rounded-lg px-2 py-1 text-xs font-semibold ${KIND[u.kind].chip}`}>
                    {dates.day(u.date, { year: false })}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink-800">{u.label}</p>
                    <p className="text-xs text-slate-500">{KIND[u.kind].label}</p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Card>
      </div>
      </>
      )}
    </>
  );
}
