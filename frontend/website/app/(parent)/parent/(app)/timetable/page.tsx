"use client";

import { useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Info, Loader2, UserRound } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { TimetableGrid, type TimetableEntry } from "@skolar/ui";
import { Card } from "@parent/components/ui";
import { useChildren } from "@parent/lib/children";
import { calendarEntryKind, holidayDays } from "@parent/lib/calendar";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const mondayOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : "");

export default function TimetablePage() {
  const { activeChild, isLoading: childLoading } = useChildren();
  const childName = activeChild ? `${activeChild.first_name} ${activeChild.last_name ?? ""}`.trim() : "";
  // The week shown, paged by the arrows (BUG-043). The periods repeat every
  // week; what changes is the dates, the holidays and the exams on them.
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const thisWeek = mondayOf(new Date());

  const ttQ = useQuery({
    queryKey: ["child-timetable-breaks", activeChild?.id],
    queryFn: () => api.childTimetableWithBreaks(activeChild!.id),
    enabled: !!activeChild,
  });
  const calQ = useQuery({ queryKey: ["academic-calendar"], queryFn: () => api.academicCalendar() });
  const examsQ = useQuery({
    queryKey: ["child-exams", activeChild?.id],
    queryFn: () => api.childExams(activeChild!.id),
    enabled: !!activeChild,
  });

  const slots = useMemo(() => ttQ.data ?? [], [ttQ.data]);

  /*  The same weekly grid the school, the teacher and the child see, from
   *  @skolar/ui. Breaks are in it now (Lunch, Recess), so the hour between
   *  11:00 and 11:45 says what it is instead of vanishing (BUG-040).  */
  const entries: TimetableEntry[] = useMemo(
    () =>
      slots.map((s) => ({
        id: `${s.day_of_week}-${s.period_no}`,
        day_of_week: s.day_of_week,
        period_no: s.period_no,
        start_time: s.start_time,
        end_time: s.end_time,
        is_break: !!s.is_break,
        title: s.subject ?? "—",
        subtitle: s.teacher,
        tone: s.subject ?? null,
      })),
    [slots],
  );
  const periods = entries.filter((e) => !e.is_break);
  // A school without Saturday classes gets no empty Saturday column (BUG-041).
  const dayCount = periods.some((e) => e.day_of_week === 5) ? 6 : 5;

  /** The shown week's holidays and exam papers, by column (BUG-042). */
  const { notes, examLines } = useMemo(() => {
    const byIso = new Map<string, number>();
    for (let i = 0; i < 7; i++) byIso.set(iso(addDays(weekStart, i)), i);
    const notes: Record<number, { label: string; tone: "holiday" | "exam" | "event" }> = {};
    const examLines: string[] = [];
    for (const h of calQ.data ?? []) {
      const hd = h as { date?: string; end_date?: string | null; title?: string; name?: string; source?: string };
      const kind = calendarEntryKind(hd);
      for (const day of holidayDays(hd.date, hd.end_date)) {
        const col = byIso.get(day);
        if (col === undefined) continue;
        if (kind === "holiday") notes[col] = { label: `Holiday: ${hd.title ?? hd.name ?? "School closed"}`, tone: "holiday" };
        else if (!notes[col]) notes[col] = { label: hd.title ?? hd.name ?? "School event", tone: "event" };
      }
    }
    for (const e of examsQ.data ?? []) {
      for (const p of e.papers) {
        const day = p.paper_date?.slice(0, 10);
        const col = day ? byIso.get(day) : undefined;
        if (col === undefined) continue;
        if (notes[col]?.tone !== "holiday") notes[col] = { label: `Exam: ${p.subject}`, tone: "exam" };
        const when = p.start_time ? ` ${hhmm(p.start_time)}${p.end_time ? `–${hhmm(p.end_time)}` : ""}` : "";
        examLines.push(`${addDays(weekStart, col).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}${when}: ${p.subject} (${e.name})`);
      }
    }
    return { notes, examLines };
  }, [calQ.data, examsQ.data, weekStart]);

  const weekLabel = `${weekStart.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} – ${addDays(weekStart, dayCount - 1).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`;

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">Timetable</h1>
          <p className="mt-1 text-sm text-slate-500">
            {activeChild ? `${childName}'s weekly class schedule.` : "View your child's class timetable."}
          </p>
        </div>
        {entries.length > 0 && (
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setWeekStart((w) => addDays(w, -7))} aria-label="Previous week" className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"><ChevronLeft className="h-4 w-4" /></button>
            <span className="min-w-[12rem] text-center text-sm font-semibold text-ink-800">{weekLabel}</span>
            <button type="button" onClick={() => setWeekStart((w) => addDays(w, 7))} aria-label="Next week" className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"><ChevronRight className="h-4 w-4" /></button>
            {weekStart.getTime() !== thisWeek.getTime() && (
              <button type="button" onClick={() => setWeekStart(thisWeek)} className="ml-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-brand-700 hover:bg-brand-50">This week</button>
            )}
          </div>
        )}
      </div>

      {childLoading ? (
        <Card>
          <p className="flex items-center justify-center gap-2 py-16 text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin" /> Loading…
          </p>
        </Card>
      ) : !activeChild ? (
        <Card>
          <div className="flex flex-col items-center gap-2 py-14 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600">
              <UserRound className="h-6 w-6" />
            </span>
            <h2 className="text-lg font-bold text-ink-900">No child linked</h2>
            <p className="max-w-sm text-sm text-slate-500">
              No child is linked to your account yet. Please contact the school office to link your child to your account.
            </p>
          </div>
        </Card>
      ) : ttQ.isLoading ? (
        <Card>
          <p className="flex items-center justify-center gap-2 py-16 text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin" /> Loading {childName}&apos;s timetable…
          </p>
        </Card>
      ) : periods.length === 0 ? (
        <Card>
          <div className="flex flex-col items-center gap-2 py-14 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600">
              <CalendarDays className="h-6 w-6" />
            </span>
            <h2 className="text-lg font-bold text-ink-900">No timetable set yet</h2>
            <p className="max-w-sm text-sm text-slate-500">
              Once the school publishes {childName}&apos;s class schedule, it&apos;ll appear here.
            </p>
          </div>
        </Card>
      ) : (
        <>
          {examLines.length > 0 && (
            <div className="mb-4 rounded-2xl border border-amber-100 bg-amber-50/60 px-5 py-4 text-sm text-amber-800">
              <p className="font-semibold">Exams this week</p>
              <ul className="mt-1 list-disc pl-5">
                {examLines.map((l) => <li key={l}>{l}</li>)}
              </ul>
              <p className="mt-1 text-xs text-amber-700">Regular periods may not run at exam times; the exam datesheet comes first.</p>
            </div>
          )}
          <Card className="p-0">
            <TimetableGrid entries={entries} dayCount={dayCount} weekStart={weekStart} dayNotes={notes} className="p-2" />
          </Card>

          <div className="mt-6 flex items-center gap-3 rounded-2xl border border-brand-100 bg-brand-50/50 px-5 py-4">
            <Info className="h-5 w-5 shrink-0 text-brand-500" />
            <p className="text-sm text-ink-700">
              Holidays and exam days from the school calendar are marked on the week. {dayCount === 5 ? "No classes are timetabled on Saturdays." : ""}
            </p>
          </div>
        </>
      )}
    </>
  );
}
