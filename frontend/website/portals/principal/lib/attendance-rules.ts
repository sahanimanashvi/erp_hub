/**
 * Attendance Rules (Attendance > Attendance Rules, records module
 * "attendance-settings"), read where an arrival or departure time is recorded.
 *
 * A rule: { rule, appliesTo: Students | Employees | Both, kind: Late arrival |
 * Early departure, time: "HH:MM", action: Mark Late | Block attendance }.
 * Rules saved before the form had a time field kept it in free text (`value`
 * or `notes`), and are still read from there.
 */

export type RuleRec = { id: string; data: Record<string, unknown> };
export type RuleAction = "Mark Late" | "Block attendance";

const str = (v: unknown) => (v == null ? "" : String(v));

/** First HH:MM inside a value like "09:15" or "after 9:15 am". */
export function hhmm(v: unknown): string | null {
  const m = str(v).match(/([01]?\d|2[0-3]):([0-5]\d)/);
  return m ? `${(m[1] ?? "").padStart(2, "0")}:${m[2] ?? "00"}` : null;
}

/** The rule's time: its own field, else whatever older free text held. */
export function ruleTime(d: Record<string, unknown>): string {
  return hhmm(d.time) || hhmm(d.value) || hhmm(d.notes) || "";
}

const kindOf = (d: Record<string, unknown>): "late" | "early" | null => {
  const k = str(d.kind).toLowerCase();
  if (k.startsWith("late")) return "late";
  if (k.startsWith("early")) return "early";
  const name = str(d.rule).toLowerCase();
  return /late/.test(name) ? "late" : /early/.test(name) ? "early" : null;
};

const forWho = (d: Record<string, unknown>, who: "students" | "employees") => {
  const a = str(d.appliesTo).trim().toLowerCase();
  return !a || a === "both" || a === who;
};

/** Where Late / Early Management keeps each logged late-in / early-out. */
export const LATE_EARLY_MODULE = "attendance-late-early";

/** What a late arrival at `time` makes of the day, under the employees' rule:
 *  Present within the threshold, else Late, or Absent when the rule blocks
 *  attendance. Shared by Late / Early Management and Employee Attendance's Late
 *  button, so the two screens always agree (Principal BUG-78). */
export function lateOutcome(time: string, t: Thresholds): { mark: "present" | "late" | "absent"; note: string } {
  if (time <= t.late) return { mark: "present", note: `${time} is within the late threshold ${t.late} — the day stays Present.` };
  return t.lateAction === "Block attendance"
    ? { mark: "absent", note: `${time} is after ${t.late}, and the rule blocks attendance after it — the day will be marked Absent.` }
    : { mark: "late", note: `${time} is after the late threshold ${t.late} — the day will be marked Late.` };
}

/** The record a late arrival is logged as, the same from either screen. */
export function lateInEntry(p: { person: string; person_id: string; employee_no: string; date: string; time: string; reason: string; mark: string; threshold: string }) {
  return {
    person: p.person, person_id: p.person_id, employee_no: p.employee_no, date: p.date, type: "Late In",
    time: p.time, reason: p.reason.trim(), marked: p.mark ? p.mark.charAt(0).toUpperCase() + p.mark.slice(1) : "", threshold: p.threshold,
  };
}

export type Thresholds = {
  late: string; early: string; lateAction: RuleAction;
  lateRule?: RuleRec; earlyRule?: RuleRec;
};

/** The late and early thresholds for one group, with built-in defaults. */
export function thresholdsFor(rows: RuleRec[] | undefined, who: "students" | "employees", defaults = { late: "09:00", early: "16:00" }): Thresholds {
  const pick = (kind: "late" | "early") =>
    (rows ?? []).find((r) => kindOf(r.data) === kind && forWho(r.data, who) && ruleTime(r.data));
  const lateRule = pick("late");
  const earlyRule = pick("early");
  return {
    late: (lateRule && ruleTime(lateRule.data)) || defaults.late,
    early: (earlyRule && ruleTime(earlyRule.data)) || defaults.early,
    lateAction: str(lateRule?.data.action) === "Block attendance" ? "Block attendance" : "Mark Late",
    lateRule, earlyRule,
  };
}
