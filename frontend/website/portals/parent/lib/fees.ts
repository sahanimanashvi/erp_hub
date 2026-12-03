/** Today as YYYY-MM-DD in the browser's own time zone — the shape due dates are stored in. */
export const localToday = (d: Date = new Date()): string => d.toLocaleDateString("en-CA");

/**
 * The Next Due Date tile. It took the earliest due date among unpaid invoices, so an
 * invoice overdue since September read as the "next" date (PP-109). Next is now the
 * first due date from today on; the overdue ones are counted, not hidden, because an
 * unpaid bill from September is the one a parent most needs to see.
 */
export function nextDue(dueDates: (string | null | undefined)[], today: string): { next: string | null; overdue: number } {
  const dates = dueDates.filter((d): d is string => !!d).map((d) => d.slice(0, 10)).sort();
  return { next: dates.find((d) => d >= today) ?? null, overdue: dates.filter((d) => d < today).length };
}

/**
 * The Total Billed tile: every invoice raised for the child, cancelled ones included
 * (PP-109). It is the record of what the school billed; Outstanding is what is still
 * owed and leaves cancelled invoices out. The server's fee_totals() behind the
 * dashboard's Fee Status card counts the same way, so the two screens agree (PP-036).
 */
export function totalBilled(invoices: { amount: string | number | null | undefined }[]): number {
  return invoices.reduce((s, i) => s + Number(i.amount ?? 0), 0);
}
