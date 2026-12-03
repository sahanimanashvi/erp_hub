"use client";

import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, ApiClientError, type LedgerAccount, type LedgerAccountType, type VoucherType } from "@skolar/api";
import { ChevronDown, Loader2 } from "lucide-react";
import { PageTitle } from "@principal/components/shell/PageTitle";

/** Shared pieces of the ledger screens (Finance > Chart of Accounts, Vouchers, Ledger, the books and statements). */

export const inp =
  "h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

export const TYPE_LABEL: Record<LedgerAccountType, string> = {
  asset: "Assets", liability: "Liabilities", equity: "Capital", income: "Income", expense: "Expenses",
};
export const VOUCHER_LABEL: Record<VoucherType, string> = {
  receipt: "Receipt", payment: "Payment", journal: "Journal", contra: "Contra",
};
export const VOUCHER_STYLE: Record<VoucherType, string> = {
  receipt: "bg-emerald-50 text-emerald-700",
  payment: "bg-rose-50 text-rose-700",
  journal: "bg-brand-50 text-brand-700",
  contra: "bg-amber-50 text-amber-700",
};

const pad = (n: number) => String(n).padStart(2, "0");
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** 1 April of the current Indian financial year. */
export const fyStart = () => {
  const d = new Date();
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}-04-01`;
};
export const money = (n: number) =>
  (n < 0 ? "-" : "") + "₹" + Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** A balance as Indian books print it: the amount and the side it sits on. */
export const drcr = (n: number) => (n ? `${money(Math.abs(n))} ${n > 0 ? "Dr" : "Cr"}` : money(0));
export const fmtDay = (iso?: string | null) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
export const errText = (e: unknown, fallback: string) => (e instanceof ApiClientError ? e.error.message : fallback);

/** The chart of accounts, shared by every ledger screen under one cache key. */
export function useLedgerAccounts() {
  return useQuery({ queryKey: ["ledger", "accounts"], queryFn: () => api.ledgerAccounts() });
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-400">{hint}</span>}
    </label>
  );
}

export function Select({ value, onChange, children, className = "" }: { value: string; onChange: (v: string) => void; children: ReactNode; className?: string }) {
  return (
    <span className={`relative block ${className}`}>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9`}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </span>
  );
}

/** Accounts grouped by type, for a picker. */
export function AccountOptions({ accounts, filter, includeInactive = false }: { accounts: LedgerAccount[]; filter?: (a: LedgerAccount) => boolean; /** For looking up past entries: a closed account still has a ledger. */ includeInactive?: boolean }) {
  const list = accounts.filter((a) => (includeInactive || a.active) && (!filter || filter(a)));
  return (
    <>
      {(Object.keys(TYPE_LABEL) as LedgerAccountType[]).map((t) => {
        const rows = list.filter((a) => a.acc_type === t);
        return rows.length ? (
          <optgroup key={t} label={TYPE_LABEL[t]}>
            {rows.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.name}
              </option>
            ))}
          </optgroup>
        ) : null;
      })}
    </>
  );
}

/** `back`: the page's back button, shown beside the first panel's heading. */
export function Panel({ title, action, back, children }: { title?: string; action?: ReactNode; back?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
      {(title || action || back) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-3">
            {back}
            {title && <h2 className="text-base font-bold text-ink-900">{title}</h2>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Heading({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <>
      <PageTitle>{title}</PageTitle>
      {action && <div className="flex flex-wrap justify-end gap-4">{action}</div>}
    </>
  );
}

export function Loading() {
  return (
    <div className="flex items-center gap-2 py-10 text-sm text-slate-400">
      <Loader2 className="h-4 w-4 animate-spin" /> Loading the books…
    </div>
  );
}

export function Failed({ error }: { error: unknown }) {
  return <p className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{errText(error, "Could not load the books.")}</p>;
}

/** Writes a table to a CSV download. */
export function downloadCsv(name: string, head: string[], rows: Array<Array<string | number | null | undefined>>) {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const url = URL.createObjectURL(new Blob([[head, ...rows].map((r) => r.map(esc).join(",")).join("\n")], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export const btnPrimary = "inline-flex h-11 items-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60";
export const btnGhost = "inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-ink-800 hover:border-brand-300";
