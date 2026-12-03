"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { HolidayCalendarGrid, holidayTone, isoDate } from "@skolar/ui";
import { Plus } from "lucide-react";
import Link from "@principal/link";
import { Card, PageHeader, Spinner, EmptyState, ErrorState } from "@principal/components/ui";

const addBtn =
  "inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50";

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

type Filter = "all" | "holiday" | "event";

export default function AcademicCalendarPage() {
  const listQ = useQuery({ queryKey: ["academic-calendar"], queryFn: () => api.academicCalendar() });
  const [filter, setFilter] = useState<Filter>("all");

  const all = useMemo(() => listQ.data ?? [], [listQ.data]);
  const entries = useMemo(
    () => (filter === "all" ? all : all.filter((e) => e.source === filter)),
    [all, filter],
  );

  const today = useMemo(() => new Date(), []);
  const month = today.getMonth();
  const year = today.getFullYear();

  const monthEntries = useMemo(
    () => entries.filter((e) => e.date.startsWith(`${year}-${String(month + 1).padStart(2, "0")}`)),
    [entries, year, month],
  );
  const upcoming = useMemo(
    () => entries.filter((e) => e.date >= isoDate(today)).slice(0, 6),
    [entries, today],
  );

  const counts = useMemo(
    () => ({
      all: all.length,
      holiday: all.filter((e) => e.source === "holiday").length,
      event: all.filter((e) => e.source === "event").length,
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
        action={
          // Everything the calendar shows is added from here: events (Events),
          // holidays (Add Holiday) and exams (Manage Exam).
          <div className="flex flex-wrap gap-2">
            <Link href="/events" className={addBtn}><Plus className="h-4 w-4" /> Add Event</Link>
            <Link href="/holiday/add" className={addBtn}><Plus className="h-4 w-4" /> Add Holiday</Link>
            <Link href="/exam-management/manage-exam" className={addBtn}><Plus className="h-4 w-4" /> Add Exam</Link>
          </div>
        }
      />

      {all.length === 0 ? (
        <EmptyState
          title="Nothing on the calendar yet"
          hint="Use Add Event or Add Holiday above; what you add appears here for staff, students and parents."
        />
      ) : (
        <>
          {/* Holidays and events are different kinds of day, and a reader
              usually wants one or the other. */}
          <div className="mb-5 inline-flex gap-1 rounded-xl bg-slate-100 p-1">
            {tab("all", "All")}
            {tab("holiday", "Holidays")}
            {tab("event", "Events")}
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
