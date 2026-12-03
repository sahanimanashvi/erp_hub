/**
 * The school day and the school's clock, for forms whose rules depend on them
 * (Teacher TEST 2 BUG-009/010/014/016, Parent TEST 2 BUG-04/05).
 *
 * The rules themselves are the server's (erp-service app/school_hours.py); these
 * helpers only let a form say so before it is sent. Dates and times are the
 * school's wall clock (GET /api/erp/school-hours), not the browser's: a parent
 * abroad, or a laptop left on UTC, would otherwise be offered yesterday.
 *
 * No imports, so the portal source tests can run it under node.
 */

export type SchoolHours = {
  /** "08:30" — the school day's start, 24-hour. */
  start: string;
  /** "14:30" — its end. */
  end: string;
  /** Where the hours were read: the School Profile's class timing, the timetable, or the default. */
  source: "profile" | "timetable" | "default";
  timezone: string;
  /** The school's date and time when the hours were read. */
  today: string;
  now: string;
};

export const SCHOOL_TIMEZONE = "Asia/Kolkata";

/** Now on the school's clock, as the inputs want it: "2026-11-24" and "14:05". */
export function schoolClock(timezone: string = SCHOOL_TIMEZONE, at: Date = new Date()): { date: string; time: string } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(at);
  } catch {
    // A mistyped zone reads as the default, as the server does.
    return timezone === SCHOOL_TIMEZONE ? { date: at.toISOString().slice(0, 10), time: at.toISOString().slice(11, 16) } : schoolClock(SCHOOL_TIMEZONE, at);
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${hour}:${get("minute")}` };
}

/** The school's date today. */
export function schoolToday(hours?: Pick<SchoolHours, "timezone"> | null, at: Date = new Date()): string {
  return schoolClock(hours?.timezone || SCHOOL_TIMEZONE, at).date;
}

/** An ISO date moved by whole days. */
export function addIsoDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const x = new Date(Date.UTC(y!, m! - 1, d! + n));
  return x.toISOString().slice(0, 10);
}

/** "14:30" as "2:30 PM". */
export function fmtClock(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h! + 11) % 12) + 1}:${String(m ?? 0).padStart(2, "0")} ${h! >= 12 ? "PM" : "AM"}`;
}

/** "8:30 AM to 2:30 PM". */
export function hoursText(hours: Pick<SchoolHours, "start" | "end">): string {
  return `${fmtClock(hours.start)} to ${fmtClock(hours.end)}`;
}

/** Whether today's school day is over on the school's clock. */
export function schoolDayOver(hours: Pick<SchoolHours, "end" | "timezone">, at: Date = new Date()): boolean {
  return schoolClock(hours.timezone, at).time >= hours.end;
}

/** The first day leave can start now: today while the school day runs, tomorrow once it is over. */
export function firstLeaveDay(hours?: Pick<SchoolHours, "end" | "timezone"> | null, at: Date = new Date()): string {
  const today = schoolToday(hours, at);
  return hours && schoolDayOver(hours, at) ? addIsoDays(today, 1) : today;
}

/** Why leave (or anything else that starts on a day) cannot start on `from`, or null. The server's words. */
export function firstDayProblem(from: string, hours?: Pick<SchoolHours, "end" | "timezone"> | null, at: Date = new Date(), what = "Leave"): string | null {
  const today = schoolToday(hours, at);
  if (from < today) return `${what} cannot start on a past date. Pick today or a later date.`;
  if (hours && from === today && schoolDayOver(hours, at)) {
    return `The school day ended at ${fmtClock(hours.end)}, so ${what.toLowerCase()} can no longer start today. Pick tomorrow or a later date.`;
  }
  return null;
}

/** Why a meeting at `time` ("HH:MM", school clock) for `minutes` is outside school hours, or null. */
export function meetingTimeProblem(time: string, minutes: number, hours?: Pick<SchoolHours, "start" | "end"> | null): string | null {
  if (!hours || !time) return null;
  const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h! * 60 + (m ?? 0); };
  if (toMin(time) < toMin(hours.start) || toMin(time) + minutes > toMin(hours.end)) {
    return `Meetings are held during school hours, ${hoursText(hours)}. Choose a time from ${fmtClock(hours.start)} that ends by ${fmtClock(hours.end)}.`;
  }
  return null;
}

/** The latest start ("HH:MM") a meeting of `minutes` can have and still end by the close. */
export function latestMeetingStart(hours: Pick<SchoolHours, "end">, minutes: number): string {
  const [h, m] = hours.end.split(":").map(Number);
  const t = Math.max(0, h! * 60 + (m ?? 0) - minutes);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}
