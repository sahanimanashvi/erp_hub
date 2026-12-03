"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { financialYears, fyMonths, fyStartYear } from "@principal/lib/salary-month";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** The financial year a month label ("Mar-2027") belongs to, or null for "". */
function fyOf(label: string): number | null {
  const [mon, yr] = label.split("-");
  const y = Number(yr);
  if (!mon || !Number.isFinite(y)) return null;
  return ["Jan", "Feb", "Mar"].includes(mon) ? y - 1 : y;
}

/**
 * Salary Month, under a Financial Year (sheet round 9, BUG-101). The month list
 * is one financial year, April to March, and opens on the current one (FY
 * 2026-27 = Apr-2026 to Mar-2027); the year beside it reaches the year before,
 * for March's salary paid in April. `value` and `onChange` speak the month label
 * ("Apr-2026") the payroll screens already use with toIsoMonth.
 */
export function SalaryMonthPicker({ value, onChange, placeholder = "Select…" }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const years = financialYears();
  const [fy, setFy] = useState<number>(() => fyOf(value) ?? fyStartYear());
  const shownFy = fyOf(value) ?? fy;
  const months = fyMonths(shownFy);
  return (
    <div className="grid grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)] gap-2" data-salary-month-picker>
      <div className="relative">
        <select
          aria-label="Financial year"
          value={shownFy}
          onChange={(e) => { setFy(Number(e.target.value)); onChange(""); }}
          className={`${inp} appearance-none pr-8`}
        >
          {years.map((y) => <option key={y.start} value={y.start}>{y.label}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      </div>
      <div className="relative">
        <select aria-label="Salary month" value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
          <option value="">{placeholder}</option>
          {months.map((m) => <option key={m} value={m} className="text-ink-800">{m}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      </div>
    </div>
  );
}
