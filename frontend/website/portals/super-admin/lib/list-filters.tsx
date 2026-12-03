"use client";

import { useId } from "react";

/**
 * A date bound for a list filter ("Due from", "Due to"), styled like the
 * shared FilterSelect so it sits in the same FilterBar row.
 */
export function DateFilter({
  label, value, onChange, min, max,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  min?: string;
  max?: string;
}) {
  const id = useId();
  return (
    <div className="w-full min-w-[140px] sm:w-40">
      <label htmlFor={id} className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</label>
      <input
        id={id}
        type="date"
        value={value}
        min={min || undefined}
        max={max || undefined}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
      />
    </div>
  );
}

/** Whether an ISO date (yyyy-mm-dd, or a timestamp) falls inside [from, to]; open ends allowed. */
export function inDateRange(d: string | null | undefined, from: string, to: string): boolean {
  if (!from && !to) return true;
  if (!d) return false;
  const day = d.slice(0, 10);
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}
