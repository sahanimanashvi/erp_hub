/**
 * Where an exam stands, one rule for every parent screen (Parent BUG-002, 006,
 * 009, 032, 033, 035).
 *
 * The Dashboard called an exam "upcoming" until its last day, the Exams page
 * only while its first day was ahead, and My Children a third way, so one
 * child had "2 upcoming exams" on one screen and 0 on the next, while both
 * exams were half sat. An exam's days are its datesheet's paper dates when it
 * has papers (the exam's own start/end range can be wider than the papers, as
 * "14 Nov to 01 Dec" for papers ending on 22 Nov was), else its start and end.
 */
export type ExamPhase = "upcoming" | "ongoing" | "completed" | "unscheduled";

export type ExamLike = {
  start_date?: string | null;
  end_date?: string | null;
  papers?: Array<{ paper_date?: string | null }>;
};

/** Today as YYYY-MM-DD in the browser's own day, the way dates are compared here. */
export function todayIso(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** First and last day the exam is actually sat on. */
export function examSpan(e: ExamLike): { first: string | null; last: string | null } {
  const days = (e.papers ?? []).map((p) => p.paper_date?.slice(0, 10)).filter((d): d is string => !!d).sort();
  if (days.length) return { first: days[0]!, last: days[days.length - 1]! };
  const first = e.start_date?.slice(0, 10) ?? e.end_date?.slice(0, 10) ?? null;
  const last = e.end_date?.slice(0, 10) ?? first;
  return { first, last };
}

export function examPhase(e: ExamLike, today = todayIso()): ExamPhase {
  const { first, last } = examSpan(e);
  if (!first) return "unscheduled";
  if (first > today) return "upcoming";
  if (last && last < today) return "completed";
  return "ongoing";
}

/** The next paper on or after today, for "next paper 17 Nov". */
export function nextPaperDate(e: ExamLike, today = todayIso()): string | null {
  return (e.papers ?? []).map((p) => p.paper_date?.slice(0, 10)).filter((d): d is string => !!d && d >= today).sort()[0] ?? null;
}

/** Still ahead of the child: not yet started, or under way. */
export const isAhead = (e: ExamLike, today = todayIso()) => {
  const ph = examPhase(e, today);
  return ph === "upcoming" || ph === "ongoing";
};

export const PHASE_STYLE: Record<ExamPhase, { label: string; badge: string }> = {
  upcoming: { label: "Upcoming", badge: "bg-blue-50 text-blue-700" },
  ongoing: { label: "Ongoing", badge: "bg-amber-50 text-amber-700" },
  completed: { label: "Completed", badge: "bg-slate-100 text-slate-600" },
  unscheduled: { label: "Dates to come", badge: "bg-slate-100 text-slate-500" },
};
