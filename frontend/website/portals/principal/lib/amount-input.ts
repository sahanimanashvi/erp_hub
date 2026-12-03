import type { ChangeEvent, KeyboardEvent } from "react";

/**
 * Props for an amount box that cannot hold a negative number (Principal
 * BUG-241: "Opening Balance accepts negative values with no minimum limit").
 *
 * The opening balance boxes had `min={0}`, which only stops the arrow keys:
 * "-5000" could still be typed or pasted, sat in the box, and was refused only
 * when Save was pressed. Here the minus (and the exponent and plus keys a
 * number box also takes) cannot be typed, a pasted or dropped negative is not
 * taken, and the browser's own range check says "0 or more". The API refuses a
 * negative opening balance as well (erp-service record rules for "fin-account",
 * and Field(ge=0) on ledger accounts), so this is not the only line.
 *
 * `onRefuse` is told, in words, when a minus is typed or a negative pasted: the
 * box quietly kept what it had, so a "-5000" became the 0 already in it and the
 * account saved with an opening balance of 0 without a word (BUG-241, round 6).
 * 0 itself is a real opening balance (an account that starts empty, and every
 * income and expense head's account), so it is taken.
 */
export const NEGATIVE_OPENING = "An opening balance cannot be negative. Enter 0 or more.";

/**
 * The line under every opening balance box (BUG-241, round 7). The owner's rule
 * is 0 or more: 0 stays allowed, a negative is refused. The tester read a save
 * with 0 as the bug ("it saving with OP 0"), so the box says up front that 0 is
 * the usual answer for something new and that a negative is not taken.
 */
export const OPENING_HINT = "0 or more. A new account or head usually starts at 0. Negative amounts are not accepted.";

export function nonNegativeAmount(value: string, set: (v: string) => void, max = 1e12, onRefuse?: (why: string) => void) {
  return {
    type: "number" as const,
    inputMode: "decimal" as const,
    min: 0,
    max,
    step: "0.01",
    value,
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "-") onRefuse?.(NEGATIVE_OPENING);
      if (e.key === "-" || e.key === "+" || e.key === "e" || e.key === "E") e.preventDefault();
    },
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const v = e.target.value;
      if (v.trim().startsWith("-") || Number(v) < 0) return onRefuse?.(NEGATIVE_OPENING);
      // The note stays until the box is emptied (or the form resets): typing "-5000"
      // leaves "5000" in the box, and clearing the note on the next digit hid that
      // the minus had been refused (found on the round-6 browser walk).
      if (v === "") onRefuse?.("");
      set(v);
    },
  };
}
