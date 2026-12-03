/**
 * Dates as the parent chose to read them (Settings > App Preferences).
 *
 * The Date format and Time zone there were saved and read by nothing: every page
 * formatted its own way, in the browser's zone (PP-059). Pages now format
 * through these, with the parent's saved choices from `useDates()`.
 *
 * - A parent who never chose a format keeps the readable "27 Oct 2026"; one who
 *   did gets that order in numbers ("2026-10-27", "27/10/2026", "10/27/2026").
 * - The time zone moves instants (a payment, a meeting, a message) and never a
 *   calendar day: a due date of 15 Nov is 15 Nov in Dubai too. A value with no
 *   time ("2026-11-15") is read as that day, not as midnight UTC, which in a
 *   zone west of Greenwich printed the day before.
 *
 * No imports, so the tests run it under node.
 */

export type DatePrefs = { format?: string | null; timeZone?: string | null };
type Opts = { year?: boolean; weekday?: boolean };
type Parts = { y: number; m: number; d: number; wd: number; hh: number; mi: number };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad = (n: number) => String(n).padStart(2, "0");

function validZone(tz: string | null | undefined): string | undefined {
  if (!tz) return undefined;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}

function partsOf(value: string | Date | null | undefined, timeZone?: string | null): Parts | null {
  if (value == null || value === "") return null;
  if (typeof value === "string") {
    const day = DATE_ONLY.exec(value.trim());
    if (day) {
      const [y, m, d] = [Number(day[1]), Number(day[2]), Number(day[3])];
      return { y, m, d, wd: new Date(Date.UTC(y, m - 1, d)).getUTCDay(), hh: 0, mi: 0 };
    }
  }
  const at = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  const got: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat("en-US", {
    timeZone: validZone(timeZone), year: "numeric", month: "numeric", day: "numeric",
    weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23",
  }).formatToParts(at)) got[p.type] = p.value;
  return {
    y: Number(got.year), m: Number(got.month), d: Number(got.day),
    wd: DAYS.indexOf(got.weekday ?? ""), hh: Number(got.hour) % 24, mi: Number(got.minute),
  };
}

function dayText(p: Parts, format: string | null | undefined, { year = true, weekday = false }: Opts): string {
  let s: string;
  if (format === "YYYY-MM-DD") s = year ? `${p.y}-${pad(p.m)}-${pad(p.d)}` : `${pad(p.m)}-${pad(p.d)}`;
  else if (format === "MM/DD/YYYY") s = `${pad(p.m)}/${pad(p.d)}${year ? `/${p.y}` : ""}`;
  else if (format === "DD/MM/YYYY") s = `${pad(p.d)}/${pad(p.m)}${year ? `/${p.y}` : ""}`;
  else s = `${pad(p.d)} ${MONTHS[p.m - 1]}${year ? ` ${p.y}` : ""}`;
  return weekday && p.wd >= 0 ? `${DAYS[p.wd]}, ${s}` : s;
}

function timeText(p: Parts): string {
  const h = p.hh % 12 === 0 ? 12 : p.hh % 12;
  return `${pad(h)}:${pad(p.mi)} ${p.hh < 12 ? "am" : "pm"}`;
}

/** "27 Oct 2026" (or the chosen format); `fallback` when there is no date. */
export function formatDay(value: string | Date | null | undefined, prefs: DatePrefs = {}, opts: Opts = {}, fallback = "—"): string {
  const p = partsOf(value, prefs.timeZone);
  return p ? dayText(p, prefs.format, opts) : fallback;
}

/** "27 Oct 2026, 10:58 am", in the chosen zone. */
export function formatDayTime(value: string | Date | null | undefined, prefs: DatePrefs = {}, opts: Opts = {}, fallback = "—"): string {
  const p = partsOf(value, prefs.timeZone);
  return p ? `${dayText(p, prefs.format, opts)}, ${timeText(p)}` : fallback;
}

/** "10:58 am", in the chosen zone. */
export function formatTime(value: string | Date | null | undefined, prefs: DatePrefs = {}, fallback = ""): string {
  const p = partsOf(value, prefs.timeZone);
  return p ? timeText(p) : fallback;
}
