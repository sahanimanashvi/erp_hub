"use client";

import { cn } from "../lib/cn";

/**
 * Shared display for a student's overall assessment.
 *
 * Teachers rate 1-5 (five stars is the natural input), but every figure is SHOWN
 * out of 10 — each star is worth two points. One scale across the product beats
 * a screen that mixes "4/5" with "8/10".
 *
 * Averages carry the number of ratings behind them, because "9 from two
 * teachers" and "9 from twelve" are different claims and a bare star row hides
 * which one you are looking at.
 */

export type RatingCategory = "academics" | "sports" | "co_curricular" | "behaviour";

export const CATEGORY_LABEL: Record<RatingCategory, string> = {
  academics: "Academics",
  sports: "Sports",
  co_curricular: "Co-curricular",
  behaviour: "Behaviour",
};

const CATEGORY_TONE: Record<RatingCategory, string> = {
  academics: "from-brand-100 via-brand-50 to-white ring-brand-100 text-brand-700",
  sports: "from-emerald-100 via-emerald-50 to-white ring-emerald-100 text-emerald-700",
  co_curricular: "from-amber-100 via-amber-50 to-white ring-amber-100 text-amber-700",
  behaviour: "from-sky-100 via-sky-50 to-white ring-sky-100 text-sky-700",
};

/** Filled / half / empty pips for a 1-5 value. Decorative — the number leads. */
export function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("inline-flex gap-0.5", className)} aria-hidden>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={i <= Math.round(value) ? "text-amber-400" : "text-slate-200"}>
          ★
        </span>
      ))}
    </span>
  );
}

export function RatingTile({
  category,
  average,
  count,
}: {
  category: RatingCategory;
  /** Out of 10. */
  average: number | null;
  count: number;
}) {
  return (
    <div className={cn("rounded-2xl bg-gradient-to-br p-4 ring-1", CATEGORY_TONE[category])}>
      <p className="text-xs font-semibold uppercase tracking-wide opacity-80">{CATEGORY_LABEL[category]}</p>
      <p className="mt-1 flex items-baseline gap-1.5">
        <span className="text-2xl font-bold text-ink-900">{average == null ? "—" : average.toFixed(1)}</span>
        <span className="text-xs text-slate-500">/ 10</span>
      </p>
      <div className="mt-1 flex items-center gap-2">
        {average != null && <Stars value={average / 2} className="text-sm" />}
        <span className="text-[11px] text-slate-500">
          {count === 0 ? "not rated yet" : `${count} rating${count === 1 ? "" : "s"}`}
        </span>
      </div>
    </div>
  );
}

/** Word for a year score out of 10 — kept gentle at the bottom end on purpose. */
export function bandFor(score10: number | null): { label: string; cls: string } {
  if (score10 == null) return { label: "Not rated yet", cls: "bg-slate-100 text-ink-700" };
  if (score10 >= 9) return { label: "Outstanding", cls: "bg-emerald-50 text-emerald-700" };
  if (score10 >= 7) return { label: "Very good", cls: "bg-sky-50 text-sky-700" };
  if (score10 >= 5) return { label: "Good", cls: "bg-brand-50 text-brand-700" };
  if (score10 >= 3) return { label: "Needs support", cls: "bg-amber-50 text-amber-700" };
  return { label: "Needs close support", cls: "bg-rose-50 text-rose-700" };
}
