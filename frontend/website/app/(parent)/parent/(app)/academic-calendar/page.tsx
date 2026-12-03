"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import Link from "@parent/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { useChildren } from "@parent/lib/children";
import { HolidayCalendarGrid, holidayTone, isoDate, useModalA11y, type HolidayEntry } from "@skolar/ui";
import { Card, PageHeader, Spinner, EmptyState, ErrorState } from "@parent/components/ui";
import { useDates } from "@parent/lib/preferences";

/**
 * The academic calendar — every dated thing the whole school shares.
 *
 * Holidays and events were kept on two lists behind two forms, and nothing
 * showed them together: a principal scheduling sports day had to open the
 * holiday list in another tab to notice it fell inside the Diwali break. This
 * reads /api/erp/academic-calendar, which merges them and is readable by every
 * role — so a teacher, a student and a parent are looking at the same calendar
 * the office is looking at, not a copy of it.
 */

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

type Filter = "all" | "holiday" | "event" | "exam" | "ptm";

/**
 * Where an entry lives, as on the school calendar (/calendar): an exam paper
 * opens Exams and a meeting opens Meetings (Parent BUG-098). Holidays and
 * events have no page of their own, so they open their details here: clicking
 * one did nothing at all, which the re-test failed.
 */
const HREF: Partial<Record<string, string>> = { exam: "/exams", ptm: "/meetings" };

type Entry = HolidayEntry & { source?: string };

function EntryLink({ source, entry, onOpen, className, children }: {
  source?: string; entry: Entry; onOpen: (e: Entry) => void; className?: string; children: ReactNode;
}) {
  const href = source ? HREF[source] : undefined;
  const cls = `block w-full rounded-md text-left transition hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 ${className ?? ""}`;
  if (!href) {
    return <button type="button" onClick={() => onOpen(entry)} aria-label={`${entry.name}: details`} className={cls}>{children}</button>;
  }
  return <Link href={href} className={cls}>{children}</Link>;
}

/** A holiday's or an event's details: what, when, how long, and the note. */
function EntryDetails({ entry, onClose, day }: { entry: Entry; onClose: () => void; day: (iso: string) => string }) {
  const ref = useModalA11y<HTMLDivElement>(onClose);
  const multi = !!entry.end_date && entry.end_date !== entry.date;
  const days = multi ? Math.round((Date.parse(`${entry.end_date}T00:00:00Z`) - Date.parse(`${entry.date}T00:00:00Z`)) / 86_400_000) + 1 : 1;
  const tone = holidayTone(entry.type);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink-900/40 p-4" onClick={onClose}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="cal-entry-title" onClick={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {entry.type && <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone.chip}`}>{entry.type}</span>}
            <h2 id="cal-entry-title" className="mt-2 text-lg font-bold text-ink-900">{entry.name}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>
        <p className="mt-3 text-sm font-medium text-ink-800">
          {day(entry.date)}{multi ? ` – ${day(entry.end_date!)}` : ""}
          <span className="font-normal text-slate-500"> · {days} {days === 1 ? "day" : "days"}</span>
        </p>
        {entry.description && <p className="mt-2 text-sm text-slate-600">{entry.description}</p>}
      </div>
    </div>
  );
}

export default function AcademicCalendarPage() {
  const dates = useDates();
  const listQ = useQuery({ queryKey: ["academic-calendar"], queryFn: () => api.academicCalendar() });
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<Entry | null>(null);
  // Opened from the school calendar with ?on=YYYY-MM-DD: show that month and
  // that day's holiday or event (Parent BUG-098). Read once, after mount.
  const [onDay, setOnDay] = useState<string | null>(null);
  useEffect(() => {
    const d = new URLSearchParams(window.location.search).get("on");
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) setOnDay(d);
  }, []);
  // The child's exam papers and meetings belong on the same calendar, so a
  // holiday that clashes with a paper shows on one page (BUG-102).
  const { activeChild } = useChildren();
  const examsQ = useQuery({ queryKey: ["child-exams", activeChild?.id], queryFn: () => api.childExams(activeChild!.id), enabled: !!activeChild });
  const ptmQ = useQuery({ queryKey: ["my-ptm"], queryFn: () => api.myPtmMeetings() });

  const school = useMemo(() => listQ.data ?? [], [listQ.data]);
  const all = useMemo(() => {
    const extra: typeof school = [];
    for (const e of examsQ.data ?? []) {
      for (const p of e.papers) {
        const d = p.paper_date?.slice(0, 10);
        if (d) extra.push({ id: `exam-${e.id}-${p.subject}-${d}`, date: d, end_date: d, name: `${p.subject}: ${e.name}`, type: "Exam", description: "", source: "exam" } as (typeof school)[number]);
      }
    }
    for (const m of ptmQ.data ?? []) {
      if (m.status === "cancelled" || (m.student_id && activeChild && m.student_id !== activeChild.id)) continue;
      const d = m.scheduled_at.slice(0, 10);
      extra.push({ id: `ptm-${m.id}`, date: d, end_date: d, name: m.title, type: "Meeting", description: "", source: "ptm" } as (typeof school)[number]);
    }
    return [...school, ...extra].sort((a, b) => a.date.localeCompare(b.date));
  }, [school, examsQ.data, ptmQ.data, activeChild]);
  const entries = useMemo(
    () => (filter === "all" ? all : all.filter((e) => e.source === filter)),
    [all, filter],
  );
  useEffect(() => {
    if (!onDay || !listQ.data) return;
    const hit = school.find((e) => e.date <= onDay && (e.end_date || e.date) >= onDay && !HREF[e.source]);
    if (hit) setOpen(hit);
  }, [onDay, listQ.data, school]);

  const today = useMemo(() => new Date(), []);
  const month = today.getMonth();
  const year = today.getFullYear();

  const monthEntries = useMemo(
    () => entries.filter((e) => e.date.startsWith(`${year}-${String(month + 1).padStart(2, "0")}`)),
    [entries, year, month],
  );
  const upcoming = useMemo(
    () => entries.filter((e) => (e.end_date ?? e.date) >= isoDate(today)).slice(0, 6),
    [entries, today],
  );

  const counts = useMemo(
    () => ({
      all: all.length,
      holiday: all.filter((e) => e.source === "holiday").length,
      event: all.filter((e) => e.source === "event").length,
      exam: all.filter((e) => e.source === "exam").length,
      ptm: all.filter((e) => e.source === "ptm").length,
    }),
    [all],
  );

  if (listQ.isLoading) return <Spinner />;
  if (listQ.isError) return <ErrorState message="Couldn't load the academic calendar." />;

  const tab = (f: Filter, label: string) => (
    <button
      key={f}
      type="button"
      onClick={() => setFilter(f)}
      aria-pressed={filter === f}
      className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
        filter === f ? "bg-white text-ink-900 shadow-sm" : "text-slate-500 hover:text-ink-900"
      }`}
    >
      {label} <span className="text-xs font-normal text-slate-400">{counts[f]}</span>
    </button>
  );

  return (
    <div className="w-full">
      <PageHeader
        title="Academic Calendar"
        subtitle="Holidays and school events for the year, on one calendar."
      />

      {all.length === 0 ? (
        <EmptyState
          title="Nothing on the calendar yet"
          hint="Holidays and events added by the school office appear here."
        />
      ) : (
        <>
          {/* Holidays and events are different kinds of day, and a reader
              usually wants one or the other. */}
          <div className="mb-5 inline-flex gap-1 rounded-xl bg-slate-100 p-1">
            {tab("all", "All")}
            {tab("holiday", "Holidays")}
            {tab("event", "Events")}
            {tab("exam", "Exams")}
            {tab("ptm", "Meetings")}
          </div>

          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
            <HolidayCalendarGrid key={onDay ?? "today"} holidays={entries} initialMonth={onDay ? new Date(`${onDay}T00:00:00`) : undefined} wrapEntry={(e, node) => <EntryLink source={e.source} entry={e} onOpen={setOpen}>{node}</EntryLink>} />

            <div className="space-y-6">
              <Card>
                <h3 className="mb-3 text-sm font-bold text-ink-900">In {MONTHS[month]}</h3>
                {monthEntries.length === 0 ? (
                  <p className="text-sm text-slate-400">Nothing scheduled this month.</p>
                ) : (
                  <ul className="space-y-2.5">
                    {monthEntries.map((e) => (
                      <li key={e.id}>
                        <EntryLink source={e.source} entry={e} onOpen={setOpen} className="-mx-1.5 px-1.5 py-1 hover:bg-slate-50">
                          <span className="flex items-start gap-3">
                            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-50 text-xs font-bold text-ink-700">
                              {Number(e.date.slice(8, 10))}
                            </span>
                            <span className="block min-w-0">
                              <span className={`block truncate text-sm font-medium ${HREF[e.source] ? "text-brand-700" : "text-ink-800"}`}>{e.name}</span>
                              {e.description && (
                                <span className="block truncate text-xs text-slate-500">{e.description}</span>
                              )}
                              {e.type && (
                                <span className={`mt-0.5 inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${holidayTone(e.type).chip}`}>
                                  {e.type}
                                </span>
                              )}
                            </span>
                          </span>
                        </EntryLink>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card>
                <h3 className="mb-3 text-sm font-bold text-ink-900">Coming up</h3>
                {upcoming.length === 0 ? (
                  <p className="text-sm text-slate-400">Nothing coming up.</p>
                ) : (
                  <ul className="space-y-2.5">
                    {upcoming.map((e) => (
                      <li key={e.id}>
                        <EntryLink source={e.source} entry={e} onOpen={setOpen} className="-mx-1.5 px-1.5 py-1 hover:bg-slate-50">
                          <span className="flex items-center justify-between gap-3">
                            <span className="flex min-w-0 items-center gap-2">
                              <span className={`h-2 w-2 shrink-0 rounded-full ${holidayTone(e.type).dot}`} />
                              <span className={`min-w-0 truncate text-sm font-medium ${HREF[e.source] ? "text-brand-700" : "text-ink-800"}`}>{e.name}</span>
                            </span>
                            {/* The whole span, not only the first day (BUG-103) */}
                            <span className="shrink-0 text-xs text-slate-400">
                              {dates.day(e.date, { year: false })}{e.end_date && e.end_date !== e.date ? ` – ${dates.day(e.end_date, { year: false })}` : ""}
                            </span>
                          </span>
                        </EntryLink>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </div>
        </>
      )}
      {open && <EntryDetails entry={open} onClose={() => setOpen(null)} day={(d) => dates.day(d)} />}
    </div>
  );
}
