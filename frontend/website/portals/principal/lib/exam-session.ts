/**
 * An exam's dates sit inside the session it is filed under (Principal TEST 2
 * BUG-044): Manage Exam's Start / End, Schedule Exam's dates and every paper on
 * the datesheet took any date, so a paper a year after the session had ended
 * saved. The same rule as erp-service's exam_papers.session_window_problem, so
 * the screen says it before the round trip and the API refuses it after.
 */

type SessionLike = { name: string; start_date: string | null; end_date: string | null };

const fmt = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

/** Why one of these dates is outside the session, or null. Dates are YYYY-MM-DD. */
export function sessionDateProblem(session: SessionLike | null | undefined, dated: [label: string, iso: string | null | undefined][]): string | null {
  if (!session) return null;
  const { start_date: start, end_date: end } = session;
  for (const [label, d] of dated) {
    if (!d) continue;
    if (start && d < start) return `${label}: ${fmt(d)} is before the ${session.name} session starts (${fmt(start)}). Pick a date inside the session.`;
    if (end && d > end) return `${label}: ${fmt(d)} is after the ${session.name} session ends (${fmt(end)}). Pick a date inside the session.`;
  }
  return null;
}

/** The later of two YYYY-MM-DD dates (either may be missing), for a date box's `min`. */
export function laterOf(a: string | null | undefined, b: string | null | undefined): string | undefined {
  if (!a) return b || undefined;
  if (!b) return a;
  return a > b ? a : b;
}
