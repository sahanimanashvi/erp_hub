"use client";

import { useEffect, useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { api, type CalendarEntry, type ExamRecord } from "@skolar/api";
import { HolidayCalendarGrid, holidayTone, isoDate } from "@skolar/ui";
import { Card, PageHeader, Spinner, EmptyState, ErrorState } from "@staff/components/ui";
import { useMyClasses } from "@staff/lib/my-classes";

/**
 * The academic calendar — every dated thing the whole school shares, plus the
 * teacher's own exam papers and meetings.
 *
 * Holidays and events were kept on two lists behind two forms, and nothing
 * showed them together: a principal scheduling sports day had to open the
 * holiday list in another tab to notice it fell inside the Diwali break. This
 * reads /api/erp/academic-calendar, which merges them and is readable by every
 * role — so a teacher, a student and a parent are looking at the same calendar
 * the office is looking at, not a copy of it.
 *
 * It is also the teacher's only calendar (Teacher TEST 2 BUG-018). The Holiday
 * Calendar was a second nav item showing a subset of this page; it is now the
 * Holidays filter here (/holidays redirects to `?show=holiday`). And, as on the
 * parent portal, the papers on the datesheets of the teacher's classes and the
 * teacher's parent-teacher meetings are on the same grid, so a holiday that
 * lands on an exam day or a meeting shows on one page.
 */

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

type Filter = "all" | "holiday" | "event" | "exam" | "ptm";
const FILTERS: Filter[] = ["all", "holiday", "event", "exam", "ptm"];

/** The local calendar day of an API value: a plain date as written, an instant in the reader's zone. */
function dayKey(value: string): string {
  const s = String(value);
  if (!s.includes("T") && !s.includes(" ")) return s.slice(0, 10);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s.slice(0, 10) : isoDate(d);
}

/** 1 April of the current academic year — exams that ended before it are last year's. */
function yearStart(today: Date): string {
  return `${today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1}-04-01`;
}

export default function AcademicCalendarPage() {
  const listQ = useQuery({ queryKey: ["academic-calendar"], queryFn: () => api.academicCalendar() });
  const [filter, setFilter] = useState<Filter>("all");

  // `?show=holiday` opens one filter: where the old Holiday Calendar sends you.
  // Read once on mount rather than through useSearchParams, which would make
  // this page wait on a Suspense boundary to prerender.
  useEffect(() => {
    const show = new URLSearchParams(window.location.search).get("show") as Filter | null;
    if (show && FILTERS.includes(show)) setFilter(show);
  }, []);

  const today = useMemo(() => new Date(), []);
  const month = today.getMonth();
  const year = today.getFullYear();

  /*  The exams of the teacher's own sections. Same query keys as Marks Entry,
   *  so the two screens share one fetch. A section's list carries the exams
   *  set for its whole class too.  */
  const mine = useMyClasses();
  const examQs = useQueries({
    queries: mine.options.map((o) => ({
      queryKey: ["formal-exams", "section", o.sectionId],
      queryFn: () => api.formalExams({ section_id: o.sectionId }),
    })),
  });
  const exams = useMemo(() => {
    const from = yearStart(today);
    const seen = new Map<string, ExamRecord>();
    for (const q of examQs) {
      for (const e of q.data?.items ?? []) {
        if (e.is_enabled === false) continue;
        if ((e.end_date ?? e.start_date ?? from) < from) continue;
        seen.set(e.id, e);
      }
    }
    return [...seen.values()];
  }, [examQs, today]);

  // Each exam's datesheet: one row per paper, which is what goes on the grid.
  const paperQs = useQueries({
    queries: exams.map((e) => ({
      queryKey: ["exam-papers", e.id],
      queryFn: () => api.examPapers(e.id),
    })),
  });

  // The teacher's own meetings (theirs, or ones they booked).
  const ptmQ = useQuery({ queryKey: ["ptm-meetings"], queryFn: () => api.ptmMeetings(), retry: false });

  const school = useMemo(() => listQ.data ?? [], [listQ.data]);
  const all = useMemo(() => {
    const extra: CalendarEntry[] = [];
    exams.forEach((e, i) => {
      for (const p of paperQs[i]?.data ?? []) {
        const d = p.paper_date?.slice(0, 10);
        if (!d) continue;
        extra.push({
          id: `exam-${e.id}-${p.id}`,
          date: d,
          end_date: d,
          name: `${p.subject_name}: ${e.name}`,
          type: "Exam",
          description: [p.start_time?.slice(0, 5), p.room].filter(Boolean).join(" · "),
          source: "exam",
        } as CalendarEntry);
      }
    });
    for (const m of ptmQ.data ?? []) {
      if (m.status === "cancelled") continue;
      const d = dayKey(m.scheduled_at);
      extra.push({
        id: `ptm-${m.id}`,
        date: d,
        end_date: d,
        name: m.title,
        type: "Meeting",
        description: [m.parent_name, m.student_name].filter(Boolean).join(" · "),
        source: "ptm",
      } as CalendarEntry);
    }
    return [...school, ...extra].sort((a, b) => a.date.localeCompare(b.date));
  }, [school, exams, paperQs, ptmQ.data]);

  const entries = useMemo(
    () => (filter === "all" ? all : all.filter((e) => e.source === filter)),
    [all, filter],
  );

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

  // The school's own calendar is the page; exams and meetings are added to it.
  // If either of those fails it says so, rather than reading as "none".
  const partial = examQs.some((q) => q.isError) || paperQs.some((q) => q.isError) || ptmQ.isError;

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
        subtitle="Holidays, school events, your classes' exam papers and your meetings, on one calendar."
      />

      {partial && (
        <p className="mb-4 rounded-xl border border-amber-100 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
          Some exam dates or meetings couldn&apos;t be loaded, so they may be missing below.
        </p>
      )}

      {all.length === 0 ? (
        <EmptyState
          title="Nothing on the calendar yet"
          hint="Holidays and events added by the school office, your classes' exam papers and your meetings appear here."
        />
      ) : (
        <>
          {/* Different kinds of day, and a reader usually wants one of them. */}
          <div className="mb-5 inline-flex max-w-full flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
            {tab("all", "All")}
            {tab("holiday", "Holidays")}
            {tab("event", "Events")}
            {tab("exam", "Exams")}
            {tab("ptm", "Meetings")}
          </div>

          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
            <HolidayCalendarGrid holidays={entries} />

            <div className="space-y-6">
              <Card>
                <h3 className="mb-3 text-sm font-bold text-ink-900">In {MONTHS[month]}</h3>
                {monthEntries.length === 0 ? (
                  <p className="text-sm text-slate-400">Nothing scheduled this month.</p>
                ) : (
                  <ul className="space-y-2.5">
                    {monthEntries.map((e) => (
                      <li key={e.id} className="flex items-start gap-3">
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-50 text-xs font-bold text-ink-700">
                          {Number(e.date.slice(8, 10))}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink-800">{e.name}</p>
                          {e.description && (
                            <p className="truncate text-xs text-slate-500">{e.description}</p>
                          )}
                          {e.type && (
                            <span className={`mt-0.5 inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${holidayTone(e.type).chip}`}>
                              {e.type}
                            </span>
                          )}
                        </div>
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
                      <li key={e.id} className="flex items-center justify-between gap-3">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${holidayTone(e.type).dot}`} />
                          <span className="min-w-0 truncate text-sm font-medium text-ink-800">{e.name}</span>
                        </span>
                        <span className="shrink-0 text-xs text-slate-400">
                          {new Date(e.date).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}
                          {e.end_date && e.end_date !== e.date
                            ? ` – ${new Date(e.end_date).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}`
                            : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
