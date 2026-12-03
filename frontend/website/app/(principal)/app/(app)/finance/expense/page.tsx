"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ChevronDown, Download } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { downloadPdf, type PdfLine } from "@principal/lib/exports";
import { useFinanceHeadNames } from "@principal/lib/finance-heads";
import { fmtDate, inr, useFinanceLedger } from "@principal/lib/finance-ledger";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const EXPENSE_HEADS = ["Admission cancilation", "EXPENSE", "Maintenance", "NURSERY", "School Building Rent", "Teacher Salary", "oil", "Software Charge"];

/** Vouchers are numbered from 1001 upwards, per school. */
const FIRST_VOUCHER = 1001;

type Row = { id: string; voucherNo: number; for: string; head: string; account: string; amount: number; entryDate: string; expenseDate: string; remarks: string };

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

export default function FinanceExpensePage() {
  const [toast, notify] = useToast();
  // Persisted per school (fin-expense module records); Account Statement, Daily
  // Register and Profit & Loss read the same store, so a voucher saved here is
  // in every report and has moved the account balance.
  const ledger = useFinanceLedger();
  const rows = useMemo<Row[]>(
    () => ledger.expense.rows.map((r) => ({
      id: r.id,
      voucherNo: Number(r.data.voucherNo) || 0,
      for: String(r.data.for || r.data.head || ""),
      head: String(r.data.head ?? ""),
      account: String(r.data.account ?? ""),
      amount: Number(r.data.amount) || 0,
      entryDate: (r.created_at ?? "").slice(0, 10),
      expenseDate: String(r.data.date ?? "").slice(0, 10),
      remarks: String(r.data.remarks ?? ""),
    })),
    [ledger.expense.rows],
  );
  const nextVoucher = useMemo(() => Math.max(FIRST_VOUCHER - 1, ...rows.map((r) => r.voucherNo)) + 1, [rows]);

  // Heads defined under Income & Expense Heads (fin-head store) come first, then the built-ins.
  const HEADS = useFinanceHeadNames("Expense", EXPENSE_HEADS);
  const [head, setHead] = useState("");
  const [amount, setAmount] = useState("");
  const [expenseDate, setExpenseDate] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [account, setAccount] = useState("");
  const [remarks, setRemarks] = useState("");

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const employees = useMemo(
    () => (staffQ.data?.items ?? []).map((s) => ({ id: s.id, name: `${s.first_name} ${s.last_name ?? ""}`.trim() })),
    [staffQ.data],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [String(r.voucherNo), r.for, r.head, r.account, r.remarks, r.entryDate, r.expenseDate].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  /** The voucher as a real PDF file. It used to open a pop-up and call print(),
   *  which produced no file at all when pop-ups were blocked. */
  function generatePdf(r: Row) {
    const lines: PdfLine[] = [
      { text: "Finance Expense Voucher", size: 18, bold: true, gap: 10 },
      { text: `Voucher No. ${r.voucherNo}`, size: 11, gap: 16 },
      { text: `Entry Date        ${fmtDate(r.entryDate)}`, size: 11 },
      { text: `Date of Expense   ${fmtDate(r.expenseDate)}`, size: 11 },
      { text: `Expense Head      ${r.head}`, size: 11 },
      { text: `Paid To           ${r.for}`, size: 11 },
      { text: `From Account      ${r.account}`, size: 11 },
      { text: `Remarks           ${r.remarks || "-"}`, size: 11, gap: 16 },
      { text: `Total Amount      ${inr(r.amount)}`, size: 13, bold: true },
      { text: `Total Paid        ${inr(r.amount)}`, size: 13, bold: true, gap: 20 },
      { text: "This is a computer-generated voucher.", size: 9 },
    ];
    downloadPdf(`expense-voucher-${r.voucherNo}.pdf`, lines);
    notify(`Voucher #${r.voucherNo} PDF downloaded ✓`);
  }

  async function submit() {
    if (!head) return notify("Please select an expense head");
    if (!amount.trim()) return notify("Total expense amount is required");
    const amt = Number(amount);
    if (!Number.isFinite(amt)) return notify("Amount must be a number");
    if (amt <= 0) return notify("Amount must be greater than zero");
    if (!expenseDate) return notify("Please select the date of expense");
    if (!account) return notify("Please select an account");
    if (!remarks.trim()) return notify("Remarks are required");
    const emp = employees.find((e) => e.id === employeeId);
    try {
      await ledger.expense.create({
        voucherNo: nextVoucher, head, for: emp?.name || head, account,
        amount: amt, date: expenseDate, remarks: remarks.trim(),
      });
      notify(`Expense recorded ✓ — voucher #${nextVoucher}`);
      setHead(""); setAmount(""); setExpenseDate(""); setEmployeeId(""); setAccount(""); setRemarks("");
      setPage(1);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Record Expense"}</PageTitle>

      {/* Add */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Add Finance Expense</h2>
        <div className="grid gap-4 lg:grid-cols-3">
          <div><Lbl req>Expense Head</Lbl><Sel value={head} onChange={setHead} options={HEADS.map((o) => ({ value: o, label: o }))} placeholder="Select…" /></div>
          <div><Lbl req>Total Expense Amount</Lbl><input value={amount} onChange={(e) => setAmount(e.target.value)} type="number" min={0} placeholder="Enter Expense Amount" className={inp} /></div>
          <div><Lbl req>Date of Expense</Lbl><input value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} type="date" placeholder="Select Date of Expense" className={`${inp} ${expenseDate ? "" : "text-slate-400"}`} /></div>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div><Lbl>Select Employee</Lbl><Sel value={employeeId} onChange={setEmployeeId} options={employees.map((e) => ({ value: e.id, label: e.name }))} placeholder="Select Employee" /></div>
          <div>
            <Lbl req>From Account</Lbl>
            <Sel value={account} onChange={setAccount} options={ledger.names.map((o) => ({ value: o, label: `${o} · ${inr(ledger.balanceOf(o))}` }))} placeholder="Select…" />
          </div>
        </div>
        <div className="mt-4">
          <Lbl req>Remarks</Lbl>
          <textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Enter Remarks" className={`${inp} min-h-[90px] resize-y`} />
        </div>
        <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-5">
          <span className="text-sm text-slate-400">Next voucher no. <b className="text-slate-600">#{nextVoucher}</b></span>
          <button onClick={submit} disabled={ledger.expense.saving} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50">Save</button>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Expense Finance Record</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[1100px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Voucher</th><th className="px-4 py-3">For</th><th className="px-4 py-3">Head</th><th className="px-4 py-3">Account</th><th className="px-4 py-3 text-right">Total Amount</th><th className="px-4 py-3 text-right">Total Paid</th><th className="px-4 py-3">Entry Date</th><th className="px-4 py-3">Date of Expense</th><th className="px-4 py-3">Remarks</th><th className="px-4 py-3 text-center">Generate PDF</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={10} className="px-4 py-10 text-center text-slate-400">{ledger.expense.isLoading ? "Loading…" : ledger.expense.isError ? "Couldn't load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 text-ink-700">#{r.voucherNo}</td>
                  <td className="px-4 py-3 font-medium text-ink-800">{r.for}</td>
                  <td className="px-4 py-3 text-ink-700">{r.head}</td>
                  <td className="px-4 py-3 text-ink-700">{r.account}</td>
                  <td className="px-4 py-3 text-right text-ink-700">{r.amount.toLocaleString("en-IN")}</td>
                  <td className="px-4 py-3 text-right text-emerald-600">{r.amount.toLocaleString("en-IN")}</td>
                  <td className="px-4 py-3 text-ink-700">{fmtDate(r.entryDate)}</td>
                  <td className="px-4 py-3 text-ink-700">{fmtDate(r.expenseDate)}</td>
                  <td className="px-4 py-3 text-ink-700">{r.remarks}</td>
                  <td className="px-4 py-3 text-center">
                    <button onClick={() => generatePdf(r)} title="Generate PDF" data-voucher={r.voucherNo} className="inline-grid h-9 w-9 place-items-center rounded-lg bg-brand-50 text-brand-600 transition hover:bg-brand-100"><Download className="h-4 w-4" /></button>
                  </td>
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
