"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Coffee, UtensilsCrossed, X } from "lucide-react";

/**
 * The weekly timetable, as one grid for every portal that shows one.
 *
 * It lived four times over — the principal's editable week, the teacher's own
 * periods, the student's class week and the parent's view of their child's —
 * each drawn differently, and each with its own bugs. The same week should not
 * look like four different products depending on who signs in, so the design
 * lives here and the portals pass their rows in.
 *
 * Two rules the old grids broke, which this one holds everywhere:
 *
 *   1. **Rows are clock times, not period numbers.** A period number is
 *      counted per section, so the same number is a different hour in two
 *      sections that start at a different time or break for lunch after a
 *      different period. A teacher's week is drawn from many sections, so
 *      period-numbered rows filed unrelated classes into one cell and called
 *      it a clash — and hid the real overlaps elsewhere.
 *   2. **A cell holds everything booked in it.** Where a cell held more than
 *      one class the old grids kept whichever arrived last and dropped the
 *      rest silently, so a teacher was shown one arbitrary class and told that
 *      was their morning.
 *
 * Structural, like NotificationBell and HolidayCalendar: no `@skolar/api`
 * import, so this package stays dependency-free and each portal maps its own
 * payload to `TimetableEntry`.
 */

/** One booked period, however the calling portal came by it. */
export type TimetableEntry = {
  id: string;
  /** 0 = Monday … 6 = Sunday, matching `timetable_slots.day_of_week`. */
  day_of_week: number;
  period_no: number;
  /** "HH:MM" or "HH:MM:SS"; null for a row the school saved without a clock. */
  start_time: string | null;
  end_time: string | null;
  is_break?: boolean;
  /** The coloured headline: the subject, or what the break is called. */
  title: string;
  /** The line beneath it — the teacher in a class's week, the class in a teacher's. */
  subtitle?: string | null;
  /** Shown in place of `subtitle` and flagged, for a period with nobody in it. */
  missingSubtitle?: string | null;
  /**
   * What decides the colour. Pass the subject id so one subject keeps one
   * colour even where two subjects share a name; falls back to the title.
   */
  tone?: string | null;
};

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * One pastel per subject, so the eye can find Mathematics down the week
 * without reading six cells. Background and text travel together: a tinted
 * cell with slate text reads as disabled, and the subject is the one thing
 * that has to be legible at a glance.
 */
const PALETTE = [
  { bg: "bg-blue-50", text: "text-blue-700" },
  { bg: "bg-emerald-50", text: "text-emerald-700" },
  { bg: "bg-amber-50", text: "text-amber-700" },
  { bg: "bg-pink-50", text: "text-pink-700" },
  { bg: "bg-violet-50", text: "text-violet-700" },
  { bg: "bg-orange-50", text: "text-orange-700" },
  { bg: "bg-teal-50", text: "text-teal-700" },
  { bg: "bg-sky-50", text: "text-sky-700" },
  { bg: "bg-rose-50", text: "text-rose-700" },
  { bg: "bg-indigo-50", text: "text-indigo-700" },
] as const;

const BLANK = { bg: "bg-white", text: "text-slate-400" } as const;

/** "08:00:00" → "08:00". Anything without a colon is passed through. */
function hhmm(t: string | null | undefined): string {
  if (!t) return "";
  const parts = t.split(":");
  return parts.length >= 2 ? `${parts[0]}:${parts[1]}` : t;
}

function range(e: { start_time: string | null; end_time: string | null }): string {
  const a = hhmm(e.start_time);
  const b = hhmm(e.end_time);
  return a && b ? `${a} - ${b}` : a || b;
}

/**
 * Which row an entry belongs to.
 *
 * Its start time where it has one, so two sections that run 09:00 together
 * share a row whatever they each call that period. A row saved with no clock
 * at all has only its number left to go on, and gets a row of its own rather
 * than being piled in with the timed ones.
 */
function rowKey(e: TimetableEntry): string {
  return e.start_time ? `t${hhmm(e.start_time)}` : `p${e.period_no}`;
}

/** Where a click landed: the cell, and what was in it (null for a free one). */
export type TimetableCell = {
  day_of_week: number;
  /** The row's period number, or null where its sections disagree on one. */
  period_no: number | null;
  start_time: string | null;
  end_time: string | null;
  entry: TimetableEntry | null;
};

/**
 * The inside of a cell: a button where the grid can be edited, a plain box
 * where it cannot. Read-only portals must not hand a student a cell that
 * looks pressable, and an editable one must be reachable by keyboard.
 */
function ClickableCell({
  onClick,
  label,
  children,
}: {
  onClick?: () => void;
  label: string;
  children: ReactNode;
}) {
  if (!onClick) return <div className="px-2 py-2">{children}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className="block w-full cursor-pointer rounded-lg px-2 py-2 text-center transition hover:brightness-[.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
    >
      {children}
    </button>
  );
}

export type TimetableGridProps = {
  entries: TimetableEntry[];
  /** How many day columns, from Monday. 6 = Mon–Sat, the Indian school week. */
  dayCount?: number;
  /**
   * Mark the current weekday and date the columns. The timetable itself has no
   * dates — it is a pattern that repeats — so there is no week to page to and
   * no week picker here; the dates only orient the reader.
   */
  showDates?: boolean;
  /** Supplied by the principal's editable grid; omitted everywhere else. */
  onRemove?: (entry: TimetableEntry) => void;
  removeDisabled?: boolean;
  /**
   * Makes every cell clickable — a filled one to edit what is in it, a free
   * one to put something there. Passing it is what turns the grid from a
   * timetable you read into one you change, so only the portal that may
   * change it passes it.
   */
  onCellClick?: (cell: TimetableCell) => void;
  /** Keep empty rows for a week that has not been filled in yet. */
  minRows?: number;
  className?: string;
  /**
   * The Monday of the week whose dates head the columns; this week when
   * omitted. Lets a reader page through weeks (Parent BUG-043).
   */
  weekStart?: Date;
  /**
   * What is different about a day of the shown week, by column (0 = Monday):
   * a holiday, or an exam. Shown under the date; a holiday's periods are
   * dimmed, since they do not run (Parent BUG-042, BUG-097).
   */
  dayNotes?: Record<number, { label: string; tone: "holiday" | "exam" | "event" }>;
};

const NOTE_TONE = {
  holiday: "bg-rose-50 text-rose-700",
  exam: "bg-amber-50 text-amber-700",
  event: "bg-blue-50 text-blue-700",
} as const;

export function TimetableGrid({
  entries,
  dayCount = 6,
  showDates = true,
  onRemove,
  removeDisabled = false,
  onCellClick,
  minRows = 0,
  className = "",
  weekStart,
  dayNotes,
}: TimetableGridProps) {
  const days = useMemo(() => Array.from({ length: dayCount }, (_, i) => i), [dayCount]);

  /**
   * The rows, in clock order, with whatever each one should be labelled.
   *
   * The label is the time when the row has one. Where a row's entries all
   * agree on a period number that number goes underneath; where they disagree
   * — different sections numbering the same hour differently — it is left off
   * rather than printing one section's numbering over everyone else's, and the
   * cells carry their own instead.
   */
  const rows = useMemo(() => {
    const byKey = new Map<string, TimetableEntry[]>();
    for (const e of entries) {
      const k = rowKey(e);
      const list = byKey.get(k);
      if (list) list.push(e);
      else byKey.set(k, [e]);
    }
    const out = [...byKey.entries()].map(([key, list]) => {
      const periods = new Set(list.map((e) => e.period_no));
      const times = new Set(list.map(range).filter(Boolean));
      const timed = list.find((e) => e.start_time) ?? list[0];
      return {
        key,
        entries: list,
        time: times.size === 1 ? [...times][0]! : "",
        period: periods.size === 1 ? [...periods][0]! : null,
        // The hours this row runs at, for pre-filling a period added into it.
        start: timed?.start_time ?? null,
        end: timed?.end_time ?? null,
        // Timed rows by their start ("09:00" before "10:00"); the rows with no
        // clock after every timed one, by period number.
        startsAt: list[0]?.start_time ? hhmm(list[0].start_time) : null,
        periodNo: list[0]?.period_no ?? 0,
      };
    });
    // Compared field by field, not as one string. The untimed rows were keyed
    // "~5" to sort last, but localeCompare ranks a symbol BEFORE a digit, so
    // every untimed row went to the top of the grid (TT-010) — and "~10" also
    // came before "~9".
    out.sort((a, b) => {
      if (a.startsAt && b.startsAt) return a.startsAt < b.startsAt ? -1 : a.startsAt > b.startsAt ? 1 : 0;
      if (a.startsAt || b.startsAt) return a.startsAt ? -1 : 1;
      return a.periodNo - b.periodNo;
    });
    return out;
  }, [entries]);

  /**
   * A colour per subject, dealt from an ordered list rather than hashed.
   *
   * A hash collides: with seven subjects and ten colours, three of them came
   * out the same violet, which defeats the only thing the colour is for.
   */
  const tones = useMemo(() => {
    const keys = [
      ...new Set(entries.filter((e) => !e.is_break).map((e) => e.tone || e.title)),
    ].sort((a, b) => a.localeCompare(b));
    const m = new Map<string, { bg: string; text: string }>();
    keys.forEach((k, i) => m.set(k, PALETTE[i % PALETTE.length] ?? BLANK));
    return m;
  }, [entries]);

  const cells = useMemo(() => {
    const m = new Map<string, TimetableEntry[]>();
    for (const e of entries) {
      const k = `${rowKey(e)}|${e.day_of_week}`;
      const list = m.get(k);
      if (list) list.push(e);
      else m.set(k, [e]);
    }
    // Within one cell the entries share a start time, so order them by the
    // section's own period number.
    for (const list of m.values()) list.sort((a, b) => a.period_no - b.period_no);
    return m;
  }, [entries]);

  /**
   * This week's dates, filled after mount rather than during render: on the
   * server and in the browser `new Date()` are two different moments, and the
   * mismatch is a hydration error.
   */
  const [week, setWeek] = useState<{ dates: string[]; today: number } | null>(null);
  useEffect(() => {
    if (!showDates) return;
    const now = new Date();
    // getDay() counts from Sunday; these columns start on Monday, so Sunday
    // looks back six days rather than forward one.
    const offset = (now.getDay() + 6) % 7;
    const thisMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const monday = weekStart ? new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate()) : thisMonday;
    setWeek({
      dates: days.map((i) => {
        const d = new Date(monday);
        d.setDate(monday.getDate() + i);
        return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
      }),
      // Today is marked only in the week that holds it.
      today: monday.getTime() === thisMonday.getTime() ? offset : -1,
    });
  }, [showDates, days, weekStart]);

  // Pad a thin week out to `minRows`, so an empty grid still looks like a grid.
  const blanks = Math.max(0, minRows - rows.length);

  return (
    <div className={`overflow-x-auto ${className}`}>
      <table className="w-full min-w-[880px] border-separate border-spacing-0 overflow-hidden rounded-xl text-xs ring-1 ring-slate-100">
        <thead>
          <tr>
            <th className="w-32 border-b border-r border-slate-100 bg-slate-50 px-3 py-3 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Time
            </th>
            {days.map((di) => (
              <th
                key={di}
                className={`border-b border-slate-100 px-2 py-2.5 text-center ${
                  di < days.length - 1 ? "border-r" : ""
                } ${week?.today === di ? "bg-brand-50" : "bg-slate-50"}`}
              >
                <p className={`text-[13px] font-bold ${week?.today === di ? "text-brand-700" : "text-ink-800"}`}>
                  <span className="hidden sm:inline">{DAY_NAMES[di]}</span>
                  <span className="sm:hidden">{DAY_SHORT[di]}</span>
                </p>
                {showDates && <p className="h-4 text-[11px] font-medium text-slate-400">{week?.dates[di] ?? ""}</p>}
                {dayNotes?.[di] && (
                  <p className={`mx-auto mt-1 max-w-[10rem] truncate rounded-full px-2 py-0.5 text-[10px] font-semibold ${NOTE_TONE[dayNotes[di]!.tone]}`} title={dayNotes[di]!.label}>
                    {dayNotes[di]!.label}
                  </p>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            // A full-width band only when the WHOLE week breaks here. Drawing
            // it whenever *any* day had a break blanked every other day's
            // period, because the band spans every column. Not in an editable
            // grid: a band has no per-day cell, so no day's Lunch could be
            // removed (TT-036) — there each day keeps its own cell and ✕.
            const allBreak = row.entries.every((e) => e.is_break);
            if (allBreak && !onRemove) {
              const first = row.entries[0]!;
              const lunch = /lunch/i.test(first.title || "");
              return (
                <tr key={row.key}>
                  <td className="border-b border-r border-slate-100 bg-slate-50 px-3 py-2.5 align-middle">
                    <p className="font-semibold text-slate-600">{row.time || `Period ${first.period_no}`}</p>
                  </td>
                  <td
                    colSpan={days.length}
                    className={`border-b border-slate-100 px-2 py-2.5 text-center align-middle ${
                      lunch ? "bg-emerald-50/70" : "bg-violet-50/70"
                    }`}
                  >
                    <span
                      className={`inline-flex items-center gap-2 text-[12px] font-semibold ${
                        lunch ? "text-emerald-700" : "text-violet-700"
                      }`}
                    >
                      {lunch ? <UtensilsCrossed className="h-3.5 w-3.5" /> : <Coffee className="h-3.5 w-3.5" />}
                      {first.title}
                    </span>
                  </td>
                </tr>
              );
            }

            return (
              <tr key={row.key}>
                <td className="border-b border-r border-slate-100 bg-slate-50 px-3 py-2 align-middle">
                  {/* The clock leads, because that is what a person reads a
                      timetable by. The period number stays underneath it. */}
                  <p className="whitespace-nowrap font-semibold text-slate-600">
                    {row.time || `Period ${row.period ?? ""}`}
                  </p>
                  {row.time && row.period !== null && (
                    <p className="mt-0.5 text-[10px] text-slate-400">Period {row.period}</p>
                  )}
                </td>
                {days.map((di) => {
                  const inCell = cells.get(`${row.key}|${di}`) ?? [];
                  const tone = inCell[0]
                    ? tones.get(inCell[0].tone || inCell[0].title) ?? BLANK
                    : BLANK;
                  return (
                    <td
                      key={di}
                      className={`border-b border-slate-100 p-1.5 align-top ${
                        di < days.length - 1 ? "border-r" : ""
                      } ${week?.today === di ? "bg-brand-50/25" : ""} ${dayNotes?.[di]?.tone === "holiday" ? "opacity-40" : ""}`}
                    >
                      {inCell.length === 0 ? (
                        onCellClick ? (
                          <button
                            type="button"
                            onClick={() =>
                              onCellClick({
                                day_of_week: di,
                                period_no: row.period,
                                start_time: row.start,
                                end_time: row.end,
                                entry: null,
                              })
                            }
                            title="Add a period here"
                            aria-label={`Add a period on ${DAY_NAMES[di]} at ${row.time || `period ${row.period ?? ""}`}`}
                            className="grid min-h-[46px] w-full place-items-center rounded-lg border border-dashed border-slate-200 text-[13px] font-semibold text-slate-300 transition hover:border-brand-300 hover:bg-brand-50/50 hover:text-brand-500"
                          >
                            +
                          </button>
                        ) : (
                          <div className="grid min-h-[46px] place-items-center rounded-lg border border-dashed border-slate-200 text-[10px] text-slate-300">
                            —
                          </div>
                        )
                      ) : (
                        <div
                          className={`group relative rounded-lg text-center ${
                            inCell[0]!.is_break ? "bg-amber-50" : tone.bg
                          }`}
                        >
                          {/* The content is its own button when the grid is
                              editable, so a cell can be opened by keyboard as
                              well as by pointer. The remove button stays a
                              SIBLING of it rather than a child: a button inside
                              a button is invalid, and browsers disagree about
                              which one a click belongs to. */}
                          <ClickableCell
                            onClick={
                              onCellClick
                                ? () =>
                                    onCellClick({
                                      day_of_week: di,
                                      period_no: row.period,
                                      start_time: row.start,
                                      end_time: row.end,
                                      // One class to a cell can be edited in
                                      // place. Where several collide there is
                                      // no single thing to open, so the click
                                      // carries none and the caller decides.
                                      entry: inCell.length === 1 ? inCell[0]! : null,
                                    })
                                : undefined
                            }
                            label={`${inCell.length === 1 ? "Edit" : "Resolve"} ${DAY_NAMES[di]} ${
                              row.time || `period ${row.period ?? ""}`
                            }`}
                          >
                          {/* One class to a cell is the normal case and gets
                              the full card. Where a cell holds several — a
                              teacher booked in two rooms at the same hour —
                              each is squeezed onto a single line instead.
                              Stacking five full cards made one row as tall as
                              the rest of the week put together, and the point
                              of showing them all is that the teacher can see
                              WHICH classes collided, not that each gets a
                              paragraph. */}
                          {inCell.map((e, i) =>
                            inCell.length > 1 ? (
                              <p
                                key={e.id}
                                className={`${i > 0 ? "mt-1 border-t border-white/70 pt-1" : ""} text-[11px] leading-tight`}
                              >
                                <span className={`font-bold ${e.is_break ? "text-amber-700" : tone.text}`}>{e.title}</span>
                                {e.subtitle ? <span className="text-slate-500"> · {e.subtitle}</span> : null}
                              </p>
                            ) : (
                              <div key={e.id}>
                                <p
                                  className={`text-[12px] font-bold leading-tight ${
                                    e.is_break ? "text-amber-700" : tone.text
                                  }`}
                                >
                                  {e.title}
                                </p>
                                {!e.is_break &&
                                  (e.subtitle ? (
                                    <p className="mt-0.5 text-[10.5px] leading-tight text-slate-500">{e.subtitle}</p>
                                  ) : e.missingSubtitle ? (
                                    // Not a blank: a period with nobody in
                                    // front of it is the thing worth seeing.
                                    <p className="mt-0.5 text-[10.5px] font-medium leading-tight text-amber-600">
                                      {e.missingSubtitle}
                                    </p>
                                  ) : null)}
                                {/* The row header already gives the time; a
                                    cell repeats it only where this entry runs
                                    to a different clock, or carries a period
                                    number the row could not agree on. */}
                                {(!row.time || row.period === null) && (
                                  <p className="mt-0.5 text-[10px] text-slate-400">
                                    {range(e) || `Period ${e.period_no}`}
                                    {row.period === null && row.time ? ` · period ${e.period_no}` : ""}
                                  </p>
                                )}
                              </div>
                            ),
                          )}
                          {inCell.length > 1 && (
                            <p className="mt-1.5 inline-flex items-center rounded-full bg-white/80 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600">
                              {inCell.length} classes at the same time
                            </p>
                          )}
                          </ClickableCell>
                          {onRemove && inCell.length === 1 && (
                            <button
                              type="button"
                              onClick={() => onRemove(inCell[0]!)}
                              disabled={removeDisabled}
                              title="Remove this period"
                              aria-label={`Remove ${DAY_NAMES[di]} ${row.time || `period ${inCell[0]!.period_no}`}`}
                              className="tt-no-print absolute -right-1.5 -top-1.5 hidden h-5 w-5 place-items-center rounded-full bg-white text-slate-400 shadow ring-1 ring-slate-200 transition hover:text-rose-600 group-hover:grid"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
          {Array.from({ length: blanks }, (_, i) => (
            <tr key={`blank-${i}`}>
              <td className="border-b border-r border-slate-100 bg-slate-50 px-3 py-2 align-middle">
                <p className="font-semibold text-slate-300">—</p>
              </td>
              {days.map((di) => (
                <td
                  key={di}
                  className={`border-b border-slate-100 p-1.5 align-top ${di < days.length - 1 ? "border-r" : ""}`}
                >
                  <div className="grid min-h-[46px] place-items-center rounded-lg border border-dashed border-slate-200 text-[10px] text-slate-300">
                    —
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
