"use client";

import { useMemo } from "react";
import { CalendarDays, Info, Loader2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { TimetableGrid, type TimetableEntry } from "@skolar/ui";
import { Card } from "@staff/components/ui";
import { useStaff } from "@staff/lib/hooks";

export default function TimetablePage() {
  const staffQ = useStaff();
  const teacherId = staffQ.data?.id ?? null;
  const ttQ = useQuery({ queryKey: ["my-timetable", teacherId], queryFn: () => api.timetableByTeacher(teacherId!), enabled: !!teacherId });
  const subjQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });
  const secQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const clsQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });

  const slots = useMemo(() => (ttQ.data?.items ?? []).filter((s) => !s.is_break), [ttQ.data]);
  const subjectName = useMemo(() => Object.fromEntries((subjQ.data?.items ?? []).map((s) => [s.id, s.name])), [subjQ.data]);
  const className = useMemo(() => Object.fromEntries((clsQ.data?.items ?? []).map((c) => [c.id, c.name])), [clsQ.data]);
  const sectionLabel = useMemo(() => {
    const m: Record<string, string> = {};
    (secQ.data?.items ?? []).forEach((s) => (m[s.id] = `${className[s.class_id] ?? "Class"} ${s.name}`.trim()));
    return m;
  }, [secQ.data, className]);

  /*  The same grid the principal, student and parent see — one timetable
   *  design for the whole product, in @skolar/ui.
   *
   *  What this view alone has to carry is that a teacher's week is drawn from
   *  many sections, so two classes can land on the same hour. The grid stacks
   *  them and marks the cell; the subtitle names the class rather than the
   *  teacher, because the teacher is the person reading it.  */
  const entries: TimetableEntry[] = useMemo(
    () =>
      slots.map((s) => ({
        id: s.id,
        day_of_week: s.day_of_week,
        period_no: s.period_no,
        start_time: s.start_time,
        end_time: s.end_time,
        is_break: s.is_break,
        title: s.subject_id ? subjectName[s.subject_id] ?? "Subject" : s.label ?? "Class",
        subtitle: sectionLabel[s.section_id] ?? "",
        tone: s.subject_id ?? null,
      })),
    [slots, subjectName, sectionLabel],
  );

  /** How many periods are double-booked, for the note under the grid. A teacher
   *  standing in two rooms at once is the school's problem to fix, but they
   *  should at least be told it is there. */
  const clashes = useMemo(() => {
    const seen = new Map<string, number>();
    for (const e of entries) {
      const k = `${e.day_of_week}-${e.start_time ?? `p${e.period_no}`}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    return [...seen.values()].filter((n) => n > 1).length;
  }, [entries]);

  const loading = staffQ.isLoading || ttQ.isLoading;
  const notLinked = !staffQ.isLoading && !staffQ.data;

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">My Timetable</h1>
        <p className="mt-1 text-sm text-slate-500">Only the classes assigned to you — {slots.length} period{slots.length === 1 ? "" : "s"} a week.</p>
      </div>

      {notLinked ? (
        <Card><p className="py-10 text-center text-sm text-slate-500">Your login isn&apos;t linked to a staff record yet, so we can&apos;t load your timetable. Please ask the school office.</p></Card>
      ) : ttQ.isError ? (
        /*  An outage is not an empty timetable. With the API down this spun for
         *  ever with no error state at all, so a teacher could not tell a
         *  connection problem from a school that had not set their periods. */
        <Card>
          <div className="flex flex-col items-center gap-3 py-14 text-center">
            <p className="text-sm font-semibold text-slate-700">We couldn&apos;t load your timetable</p>
            <p className="max-w-sm text-sm text-slate-500">
              The server didn&apos;t answer. This is a connection problem, not an empty timetable.
            </p>
            <button
              type="button"
              onClick={() => ttQ.refetch()}
              className="inline-flex h-9 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700 transition hover:bg-slate-50"
            >
              Try again
            </button>
          </div>
        </Card>
      ) : loading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading your timetable…</p></Card>
      ) : slots.length === 0 ? (
        <Card>
          <div className="flex flex-col items-center gap-2 py-14 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><CalendarDays className="h-6 w-6" /></span>
            <h2 className="text-lg font-bold text-ink-900">No classes assigned</h2>
            <p className="max-w-sm text-sm text-slate-500">Once the school assigns you to class periods, they&apos;ll appear here.</p>
          </div>
        </Card>
      ) : (
        <Card className="p-0">
          <TimetableGrid entries={entries} dayCount={6} className="p-2" />
          <p className="flex items-center gap-1.5 border-t border-slate-100 px-4 py-3 text-xs text-slate-400"><Info className="h-3.5 w-3.5" /> Set by the school — blank cells are free periods. Updates automatically when your timetable changes.</p>
          {clashes > 0 && (
            <p className="border-t border-slate-100 px-4 py-3 text-xs font-medium text-rose-600">
              {clashes} time{clashes === 1 ? " slot has" : " slots have"} more than one class booked against you — you cannot be in two rooms at once. Ask the school office to sort the overlap.
            </p>
          )}
        </Card>
      )}
    </>
  );
}
