"use client";

import { useMemo } from "react";
import { CalendarDays, Info, Loader2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { TimetableGrid, type TimetableEntry } from "@skolar/ui";
import { Card } from "@student/components/ui";
import { useStudent } from "@student/lib/hooks";

export default function TimetablePage() {
  const studentQ = useStudent();
  const ttQ = useQuery({ queryKey: ["my-timetable"], queryFn: () => api.myTimetable() });

  /*  Breaks are kept now rather than filtered out. They were dropped, which
   *  left the day jumping from period 4 to period 6 with nothing to say where
   *  lunch went; the shared grid draws them as their own band.  */
  const slots = useMemo(() => ttQ.data ?? [], [ttQ.data]);
  const section = slots[0]?.section ?? "";

  /*  The same weekly grid the school, the teacher and the parent see, from
   *  @skolar/ui.  */
  const entries: TimetableEntry[] = useMemo(
    () =>
      slots.map((s, i) => ({
        // This feed carries no row id; day + period is one row within a
        // section, which is what the unique constraint enforces.
        id: `${s.day_of_week}-${s.period_no}-${i}`,
        day_of_week: s.day_of_week,
        period_no: s.period_no,
        start_time: s.start_time,
        end_time: s.end_time,
        is_break: s.is_break,
        title: s.is_break ? s.label ?? "Break" : s.subject ?? "—",
        subtitle: s.teacher ?? null,
        tone: s.subject ?? null,
      })),
    [slots],
  );

  const loading = studentQ.isLoading || ttQ.isLoading;
  const notLinked = !studentQ.isLoading && !studentQ.data;

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">My Timetable</h1>
        <p className="mt-1 text-sm text-slate-500">{section ? `${section} — your weekly class schedule.` : "Your weekly class schedule, set by the school."}</p>
      </div>

      {notLinked ? (
        <Card><p className="py-10 text-center text-sm text-slate-500">Your login isn&apos;t linked to a student record yet, so we can&apos;t load your timetable. Please ask the school office.</p></Card>
      ) : loading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading your timetable…</p></Card>
      ) : entries.length === 0 ? (
        <Card>
          <div className="flex flex-col items-center gap-2 py-14 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><CalendarDays className="h-6 w-6" /></span>
            <h2 className="text-lg font-bold text-ink-900">No timetable yet</h2>
            <p className="max-w-sm text-sm text-slate-500">Once the school schedules your class timetable, it&apos;ll appear here automatically.</p>
          </div>
        </Card>
      ) : (
        <>
          <Card className="p-0">
            <TimetableGrid entries={entries} dayCount={6} className="p-2" />
          </Card>
          <p className="mt-4 flex items-center gap-1.5 text-xs text-slate-400"><Info className="h-3.5 w-3.5" /> Set by the school — updates automatically when your timetable changes.</p>
        </>
      )}
    </>
  );
}
