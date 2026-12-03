/**
 * The Salary Month dropdown, shared by the four payroll screens.
 *
 * They show a financial-year label ("Aug-2026") and the API stores an ISO month
 * ("2026-08"); each screen used to carry its own copy of the list and its own
 * converter, and one of them mapped an unknown month to January rather than to
 * nothing. One list, one converter.
 */

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The year the financial year holding `today` starts in (April → March, the Indian school year). */
export function fyStartYear(today = new Date()): number {
  return today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
}

/** "2026-27" for the financial year starting April 2026. */
export const fyLabel = (startYear: number) => `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;

/** The twelve months of one financial year, April to March: "Apr-2026" … "Mar-2027". */
export function fyMonths(startYear: number): string[] {
  return Array.from({ length: 12 }, (_, k) => {
    const m = (3 + k) % 12;
    return `${MONTH_ABBR[m]}-${startYear + Math.floor((3 + k) / 12)}`;
  });
}

/**
 * The months payroll is run or looked up for: the CURRENT financial year only,
 * worked out from today, so the list rolls over by itself every April. Sheet
 * round 9, BUG-101: it listed last year and this one together (Apr-25 to
 * Mar-27) and read as two years at once. An earlier year is reached through the
 * Financial Year picker (`financialYears`), not by mixing it into this list.
 */
export function salaryMonths(today = new Date()): string[] {
  return fyMonths(fyStartYear(today));
}

export const SALARY_MONTHS = salaryMonths();

/**
 * The financial years the payroll screens offer: this one first, then the one
 * before it, so March's salary can still be paid or printed in April once the
 * year has rolled over.
 */
export function financialYears(today = new Date()): Array<{ start: number; label: string }> {
  const cur = fyStartYear(today);
  return [cur, cur - 1].map((start) => ({ start, label: `FY ${fyLabel(start)}${start === cur ? " (current)" : ""}` }));
}

/** "Aug-2026" → "2026-08". An unrecognised label gives "", never a wrong month. */
export function toIsoMonth(label: string): string {
  if (!label) return "";
  const [mon, yr] = label.split("-");
  const i = MONTH_ABBR.indexOf(mon ?? "");
  if (i < 0 || !/^\d{4}$/.test(yr ?? "")) return "";
  return `${yr}-${String(i + 1).padStart(2, "0")}`;
}

/** "2026-08" → "Aug-2026", for showing a stored month back. */
export function fromIsoMonth(iso: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(iso ?? "");
  if (!m) return iso ?? "";
  const i = Number(m[2]) - 1;
  return MONTH_ABBR[i] ? `${MONTH_ABBR[i]}-${m[1]}` : iso;
}
