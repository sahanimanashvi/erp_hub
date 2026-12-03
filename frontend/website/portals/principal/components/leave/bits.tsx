"use client";

import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { LeaveBalance } from "@skolar/api";

export const leaveInp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

export function Lbl({ children, req }: { children: ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}

export function LeaveSelect({ value, onChange, options, placeholder }: {
  value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder: string;
}) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${leaveInp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.value} value={o.value} className="text-ink-800">{o.label}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}

/**
 * "Casual Leave this year: 2 taken · 1 pending · 3 left of 6" beside a request,
 * so whoever approves sees what the employee has had and has left (sheet
 * round 9, BUG-91). The numbers are the server's (GET /leave/balances), the
 * same sum it refuses an over-balance request against.
 */
export function LeaveBalanceNote({ balances, staffId, code }: {
  balances: Record<string, LeaveBalance[]> | undefined; staffId: string; code: string;
}) {
  const b = balances?.[staffId]?.find((x) => x.code === code);
  if (!b) return null;
  return (
    <p className="mt-1 text-xs text-slate-500" data-leave-balance={code}>
      {b.name} this year: <span className="font-semibold text-ink-700">{b.taken}</span> taken
      {b.pending > 0 && <> · <span className="font-semibold text-amber-700">{b.pending}</span> pending</>}
      {" · "}
      <span className={`font-semibold ${b.balance < 0 ? "text-rose-600" : "text-emerald-700"}`}>{b.balance}</span> left of {b.assigned}
    </p>
  );
}
