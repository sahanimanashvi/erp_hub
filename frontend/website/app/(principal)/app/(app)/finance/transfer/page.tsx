"use client";

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { fmtCreated } from "@principal/lib/records";
import { fmtDate, inr as rupees, useFinanceLedger } from "@principal/lib/finance-ledger";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const inr = rupees;

type TransferData = { amount: number; from: string; to: string; createDate: string; valueDate: string; remarks: string };
function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}

export default function AccountBalanceTransferPage() {
  const [toast, notify] = useToast();
  // Persisted per school — Submit used to push into local state only. Accounts
  // and their live balances come from the finance ledger, so a transfer can be
  // checked against what the source account actually holds.
  const ledger = useFinanceLedger();
  const store = ledger.transfer;
  const ACCOUNTS = ledger.names;
  const rows = useMemo(
    () => store.rows.map((r) => ({ id: r.id, created: fmtCreated(r.created_at), ...r.data })),
    [store.rows],
  );

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [remarks, setRemarks] = useState("");

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [String(r.id), String(r.amount), r.from, r.to, r.createDate, r.valueDate, r.remarks].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  async function submit() {
    if (!from) return notify("Please select a From Account");
    if (!to) return notify("Please select a To Account");
    if (from === to) return notify("From and To Account cannot be the same");
    if (!amount.trim()) return notify("Amount is required");
    const amt = Number(amount);
    if (!Number.isFinite(amt)) return notify("Amount must be a number");
    if (amt <= 0) return notify("Amount must be greater than zero");
    // Moving more than the source holds would leave it overdrawn, and the total
    // across accounts would still balance — so nothing downstream would notice.
    const available = ledger.balanceOf(from);
    if (amt > available) return notify(`${from} only has ${inr(available)} available — the transfer would overdraw it`);
    if (!date) return notify("Please select a Date of Transaction");
    if (!remarks.trim()) return notify("Remarks are required");
    try {
      await store.create({ amount: amt, from, to, createDate: date, valueDate: date, remarks: remarks.trim() });
      notify("Transfer done ✓");
  setFrom(""); setTo(""); setAmount(""); setDate(""); setRemarks("");
  setPage(1); setQuery("");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Fund Transfer"}</PageTitle>

      {/* Add */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Fund Transfer</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Lbl req>From Account</Lbl><Sel value={from} onChange={setFrom} options={ACCOUNTS} placeholder="Select…" />
            {from && <p className="mt-1.5 text-xs text-slate-500">Available: <b className="text-slate-700">{inr(ledger.balanceOf(from))}</b></p>}
          </div>
          <div>
            <Lbl req>To Account</Lbl><Sel value={to} onChange={setTo} options={ACCOUNTS} placeholder="Select…" />
            {to && <p className="mt-1.5 text-xs text-slate-500">Balance: <b className="text-slate-700">{inr(ledger.balanceOf(to))}</b></p>}
          </div>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div><Lbl req>Amount</Lbl><input value={amount} onChange={(e) => setAmount(e.target.value)} type="number" min={0} step="0.01" placeholder="Enter Transfer Amount" className={inp} /></div>
          <div><Lbl req>Date of Transaction</Lbl><input value={date} onChange={(e) => setDate(e.target.value)} type="date" placeholder="Select Date of Transaction" className={`${inp} ${date ? "" : "text-slate-400"}`} /></div>
          <div><Lbl req>Remarks</Lbl><textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} rows={1} placeholder="Enter Remarks" className={`${inp} resize-y`} /></div>
        </div>
        <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
          <button onClick={submit} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700">Submit</button>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Account Balance Transfer Transaction</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Transaction ID</th><th className="px-4 py-3">Amount</th><th className="px-4 py-3">From Account</th><th className="px-4 py-3">To Account</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Value Date</th><th className="px-4 py-3">Remarks</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn\'t load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 text-ink-700">{r.id}</td>
                  <td className="px-4 py-3 font-medium text-ink-800">{inr(r.amount)}</td>
                  <td className="px-4 py-3 text-ink-700">{r.from}</td>
                  <td className="px-4 py-3 text-ink-700">{r.to}</td>
                  <td className="px-4 py-3 text-ink-700">{fmtDate(r.createDate)}</td>
                  <td className="px-4 py-3 text-ink-700">{fmtDate(r.valueDate)}</td>
                  <td className="px-4 py-3 text-ink-700">{r.remarks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
          <span>Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + pageSize, filtered.length)} of {filtered.length} entries</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage === 1} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Previous</button>
            {Array.from({ length: pageCount }, (_, i) => i + 1).slice(Math.max(0, safePage - 3), safePage + 2).map((n) => (
              <button key={n} onClick={() => setPage(n)} className={n === safePage ? "rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white" : "rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50"}>{n}</button>
            ))}
            <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={safePage === pageCount} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Next</button>
          </div>
        </div>
      </section>

      <Toast message={toast} />
    </div>
  );
}
