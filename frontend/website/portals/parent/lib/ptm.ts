import type { PtmMeeting } from "@skolar/api";

type Timed = Pick<PtmMeeting, "status" | "scheduled_at" | "duration_mins">;

/** When a meeting is over: its start plus its length. */
export const meetingEnds = (m: Timed): number => new Date(m.scheduled_at).getTime() + (m.duration_mins || 0) * 60_000;

/** Still to happen: scheduled, and not yet over. */
export const isUpcoming = (m: Timed, now: number): boolean => m.status === "scheduled" && meetingEnds(m) > now;

/**
 * The parent's meetings split for the page. Upcoming was every meeting still marked
 * "scheduled", whatever its date, latest first — so a meeting from last week sat at
 * the top of Upcoming with a Join button, because nobody had marked it done (PP-134).
 * Upcoming is now only what has not ended yet, soonest first; everything else is
 * Past, latest first.
 */
export function splitMeetings<T extends Timed>(all: T[], now: number): { upcoming: T[]; past: T[]; requested: T[] } {
  const at = (m: T) => new Date(m.scheduled_at).getTime();
  // A family's own request waiting for the teacher is neither ahead nor past.
  const requested = all.filter((m) => m.status === "requested").sort((a, b) => at(a) - at(b));
  return {
    upcoming: all.filter((m) => isUpcoming(m, now)).sort((a, b) => at(a) - at(b)),
    past: all.filter((m) => m.status !== "requested" && !isUpcoming(m, now)).sort((a, b) => at(b) - at(a)),
    requested,
  };
}
