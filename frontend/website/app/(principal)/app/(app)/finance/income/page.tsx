"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ChevronDown } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { useFinanceHeadNames } from "@principal/lib/finance-heads";
import { fmtDate, inr, useFinanceLedger } from "@principal/lib/finance-ledger";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const INCOME_HEADS = ["ADMISSION FEE", "annual", "books", "dues pyment", "EXTRA PROMOTION", "LATE FEE"];

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.value} value={o.value} className="text-ink-800">{o.label}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}

export default function FinanceIncomePage() {
  const [toast, notify] = useToast();
  // Persisted per school (fin-income module records) and read back by Account
  // Statement, Daily Register and Profit & Loss — Save used to push a row into
  // local state, so an income vanished on reload and no report ever saw it.
  const ledger = useFinanceLedger();
  const rows = useMemo(
    () => ledger.income.rows.map((r) => ({
      id: r.id,
      from: String(r.data.from || r.data.head || ""),
      head: String(r.data.head ?? ""),
      account: String(r.data.account ?? ""),
      amount: Number(r.data.amount) || 0,
      entryDate: (r.created_at ?? "").slice(0, 10),
      incomeDate: String(r.data.date ?? "").slice(0, 10),
      remarks: String(r.data.remarks ?? ""),
    })),
    [ledger.income.rows],
  );

  // Heads defined under Income & Expense Heads (fin-head store) come first, then the built-ins.
  const HEADS = useFinanceHeadNames("Income", INCOME_HEADS);
  const [head, setHead] = useState("");
  const [account, setAccount] = useState("");
  const [amount, setAmount] = useState("");
  const [incomeDate, setIncomeDate] = useState("");
  const [studentId, setStudentId] = useState("");
  const [remarks, setRemarks] = useState("");

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const students = useMemo(
    () => (studentsQ.data?.items ?? []).map((s) => ({ id: s.id, name: `${s.first_name} ${s.last_name ?? ""}`.trim(), adm: s.admission_no ?? "" })),
    [studentsQ.data],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.from, r.account, r.remarks, r.entryDate, r.incomeDate, String(r.amount)].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  async function submit() {
    if (!head) return notify("Please select an income head");
    if (!account) return notify("Please select an account");
    if (!amount.trim()) return notify("Amount is required");
    const amt = Number(amount);
    // A voucher for 0, a negative figure or a typo would otherwise post and move
    // the account balance the wrong way.
    if (!Number.isFinite(amt)) return notify("Amount must be a number");
    if (amt <= 0) return notify("Amount must be greater than zero");
    if (!incomeDate) return notify("Please select the date of income");
    if (!remarks.trim()) return notify("Remarks are required");
    const stu = students.find((s) => s.id === studentId);
    try {
      await ledger.income.create({ head, from: stu?.name || head, account, amount: amt, date: incomeDate, remarks: remarks.trim() });
      notify("Income recorded ✓");
      setHead(""); setAccount(""); setAmount(""); setIncomeDate(""); setStudentId(""); setRemarks("");
      setPage(1);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Record Income"}</PageTitle>

      {/* Add */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Add Finance Income</h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <div><Lbl req>Income Head</Lbl><Sel value={head} onChange={setHead} options={HEADS.map((o) => ({ value: o, label: o }))} placeholder="Select…" /></div>
          <div>
            <Lbl req>In Account</Lbl>
            <Sel value={account} onChange={setAccount} options={ledger.names.map((o) => ({ value: o, label: `${o} · ${inr(ledger.balanceOf(o))}` }))} placeholder="Select…" />
          </div>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div><Lbl req>Amount</Lbl><input value={amount} onChange={(e) => setAmount(e.target.value)} type="number" min={0} placeholder="Enter Income Amount" className={inp} /></div>
          <div><Lbl req>Date of Income</Lbl><input value={incomeDate} onChange={(e) => setIncomeDate(e.target.value)} type="date" placeholder="Select Date of Income" className={`${inp} ${incomeDate ? "" : "text-slate-400"}`} /></div>
          <div><Lbl>Select Student</Lbl><Sel value={studentId} onChange={setStudentId} options={students.map((s) => ({ value: s.id, label: s.name + (s.adm ? ` (${s.adm})` : "") }))} placeholder="Select Student" /></div>
        </div>
        <div className="mt-4">
          <Lbl req>Remarks</Lbl>
          <textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Enter Remarks" className={`${inp} min-h-[90px] resize-y`} />
        </div>
        <div className="mt-5 flex items-center justify-end border-t border-slate-100 pt-5">
          <button onClick={submit} disabled={ledger.income.saving} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50">Save</button>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Income Finance Record</h2>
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
                <th className="px-4 py-3">From</th><th className="px-4 py-3">Head</th><th className="px-4 py-3">Account</th><th className="px-4 py-3 text-right">Amount</th><th className="px-4 py-3">Entry Date</th><th className="px-4 py-3">Date of Income</th><th className="px-4 py-3">Remarks</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">{ledger.income.isLoading ? "Loading…" : ledger.income.isError ? "Couldn't load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.from}</td>
                  <td className="px-4 py-3 text-ink-700">{r.head}</td>
                  <td className="px-4 py-3 text-ink-700">{r.account}</td>
                  <td className="px-4 py-3 text-right text-emerald-600">{r.amount.toLocaleString("en-IN")}</td>
                  <td className="px-4 py-3 text-ink-700">{fmtDate(r.entryDate)}</td>
                  <td className="px-4 py-3 text-ink-700">{fmtDate(r.incomeDate)}</td>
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
