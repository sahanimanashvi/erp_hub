/**
 * Which kind of day an academic-calendar entry is on the parent's School Calendar.
 *
 * The academic calendar returns holidays and school events as one list, each
 * with `source` saying which list it was written on. Every entry used to be
 * plotted as a holiday, so October's two Sports Day events made "Holidays 3"
 * beside an Academic Calendar saying "Holidays 1" (PP-153). An entry with no
 * `source` comes from the older holidays-only route, and is a holiday.
 */
export function calendarEntryKind(entry: { source?: string | null }): "holiday" | "event" {
  return entry.source === "event" ? "event" : "holiday";
}

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Every "YYYY-MM-DD" from start to end inclusive; just start when there is no later end. */
export function holidayDays(start: string | null | undefined, end: string | null | undefined): string[] {
  if (!start) return [];
  const first = String(start).slice(0, 10);
  const last = end ? String(end).slice(0, 10) : first;
  const [y = 0, m = 1, d = 1] = first.split("-").map(Number);
  const days: string[] = [];
  // Local dates, built from parts, so no time zone can shift a day.
  for (let cur = new Date(y, m - 1, d); isoDay(cur) <= last && days.length < 366; cur.setDate(cur.getDate() + 1)) {
    days.push(isoDay(cur));
  }
  return days.length ? days : [first];
}
