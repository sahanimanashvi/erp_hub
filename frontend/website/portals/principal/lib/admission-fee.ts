import { api } from "@skolar/api";

function amountOf(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(String(raw ?? "").trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * A class's own admission fee as typed in Admission Settings > Seat Intake by
 * Class (`classFees`, keyed by class name, since classes are recreated each
 * session under the same names), or undefined when the box was left blank and
 * the class takes the default.
 */
export function classFeeEntry(settings: unknown, className?: string | null): string | undefined {
  if (!className) return undefined;
  const fees = (settings as { classFees?: unknown } | null)?.classFees;
  if (!fees || typeof fees !== "object") return undefined;
  const raw = (fees as Record<string, unknown>)[className];
  const s = raw == null ? "" : String(raw).trim();
  return s === "" ? undefined : s;
}

/**
 * The admission fee the school has configured for a class, in rupees, or 0
 * when it has none: the class's own fee when it has one (0 there means that
 * class pays none), otherwise the default `fee`.
 *
 * Admission Settings stores both as strings. Anything that is not a positive
 * number means "do not bill" — a blank box, a zero, or a value someone typed
 * words into. Billing a family on a misread setting is worse than not billing
 * them.
 */
export function admissionFeeOf(settings: unknown, className?: string | null): number {
  const own = classFeeEntry(settings, className);
  if (own !== undefined) return amountOf(own);
  return amountOf((settings as { fee?: unknown } | null)?.fee);
}

/**
 * Raise the admission fee invoice for a student who has just been admitted.
 *
 * Admitting left "No invoices" on the student's Fees tab while Admission
 * Settings said ₹1000, so the money the school expects to collect existed only
 * as a number on a settings screen. The invoice carries `student_id`, so it
 * shows on that student's profile and in the fee counter's lists whether or not
 * the child has a login of their own yet.
 *
 * `recipientUserId` is whoever is billed — the student's new login when the
 * admission created one. Left out, the invoice still belongs to the student and
 * is collected at the counter, which is what the fee screens already do for a
 * family with no portal account.
 *
 * Best-effort: an invoice that fails to raise can be issued from the fee
 * counter, and a student who is admitted cannot be un-admitted. Returns whether
 * it billed, so a caller can say so.
 */
export async function raiseAdmissionFee(opts: {
  settings: unknown;
  /** The class admitted to: its own fee in Seat Intake by Class wins over the default. */
  className?: string | null;
  studentId: string;
  studentName: string;
  recipientUserId?: string;
  dueOn?: Date;
  /** The enquiry the child came from: a seat confirmation paid on it comes off the fee. */
  enquiryId?: string;
}): Promise<boolean> {
  const fee = admissionFeeOf(opts.settings, opts.className);
  if (fee <= 0) return false;
  const seat = opts.enquiryId ? await seatConfirmationPaid(opts.enquiryId) : 0;
  const amount = Math.max(0, fee - seat);
  if (amount <= 0) return false;
  try {
    await api.issueInvoice({
      title: seat > 0 ? `Admission Fee (less ₹${seat.toLocaleString("en-IN")} seat confirmation paid)` : "Admission Fee",
      amount,
      student_id: opts.studentId,
      student_name: opts.studentName,
      ...(opts.recipientUserId ? { recipient_user_id: opts.recipientUserId } : {}),
      due_date: (opts.dueOn ?? new Date()).toISOString().slice(0, 10),
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * What was paid on an enquiry to confirm the seat, which the admission fee is reduced by so the family is not
 * charged twice. 0 when nothing was paid, or when the payments cannot be read (better to bill the full fee and
 * adjust at the counter than to under-bill silently).
 */
export async function seatConfirmationPaid(enquiryId: string): Promise<number> {
  try {
    const r = await api.admissionPayments({ application_id: enquiryId, kind: "seat" });
    return r.total;
  } catch {
    return 0;
  }
}
