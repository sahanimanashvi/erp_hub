/**
 * One date format for every portal: "26 Nov 2026" (sheet round 9, BUG-90).
 *
 * Pages printed the API's raw "2026-11-26" on one screen and "26 Nov 2026" on
 * the next. "DD Mon YYYY" is what most of the product already shows (en-IN
 * short dates, and the parent portal's default under App Preferences), so a
 * page that has no preference of its own formats through these.
 *
 * A value with no time ("2026-11-26") is that calendar day, never midnight UTC
 * moved into the browser's zone. Fixed month names, so it reads "Sep", not
 * the "Sept" some browsers give en-IN. No imports, so tests run it under node.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad = (n: number) => String(n).padStart(2, "0");

function toDate(value: string | Date | null | undefined): Date | null {
  if (value == null || value === "") return null;
  if (typeof value === "string") {
    const day = DATE_ONLY.exec(value.trim());
    if (day) return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
  }
  const at = value instanceof Date ? value : new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** "26 Nov 2026" ("26 Nov" with `year: false`); `fallback` when there is no date. */
export function fmtDay(value: string | Date | null | undefined, opts: { year?: boolean } = {}, fallback = "—"): string {
  const d = toDate(value);
  if (!d) return fallback;
  const s = `${pad(d.getDate())} ${MONTHS[d.getMonth()]}`;
  return opts.year === false ? s : `${s} ${d.getFullYear()}`;
}

/** "26 Nov 2026, 10:58 am". */
export function fmtDayTime(value: string | Date | null | undefined, fallback = "—"): string {
  const d = toDate(value);
  if (!d) return fallback;
  const h = d.getHours() % 12 === 0 ? 12 : d.getHours() % 12;
  return `${fmtDay(d)}, ${pad(h)}:${pad(d.getMinutes())} ${d.getHours() < 12 ? "am" : "pm"}`;
}

/** "26 Nov 2026" or "26 Nov – 28 Nov 2026" for a from/to pair (one day prints once). */
export function fmtDayRange(from: string | null | undefined, to: string | null | undefined): string {
  if (!from) return fmtDay(to);
  if (!to || to === from) return fmtDay(from);
  const a = toDate(from);
  const b = toDate(to);
  const sameYear = a && b && a.getFullYear() === b.getFullYear();
  return `${fmtDay(from, { year: !sameYear })} – ${fmtDay(to)}`;
}
