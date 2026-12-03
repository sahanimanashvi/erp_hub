/** Setup -> Library Setup's loan period, which Issue Book and Issue (Scan) both default to. */
export const DEFAULT_LOAN_DAYS = 14;

export type LoanSettings = { loanDays?: string | number; members?: Array<{ type?: string; maxDays?: number }> };

// An older document kept the period on the Student member type.
export function loanDaysFrom(settings?: LoanSettings | null): number {
  const direct = Number(settings?.loanDays);
  if (Number.isFinite(direct) && direct > 0) return Math.round(direct);
  const student = Array.isArray(settings?.members) ? settings.members.find((m) => m?.type === "Student") : undefined;
  const legacy = Number(student?.maxDays);
  return Number.isFinite(legacy) && legacy > 0 ? Math.round(legacy) : DEFAULT_LOAN_DAYS;
}

/** `iso` (YYYY-MM-DD) moved by `n` calendar days, as YYYY-MM-DD, without passing through UTC. */
export function addDaysIso(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(y!, (m ?? 1) - 1, (d ?? 1) + n);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
}

/** The earliest due date for a book issued on `issuedOn`: the next day (Principal TEST 2 BUG-049).
 *  A loan due the day it is made is no loan; the API refuses it too. */
export const firstDueDate = (issuedOn: string) => addDaysIso(issuedOn, 1);
