"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { FileDown, FileSpreadsheet, Loader2, Lock } from "lucide-react";
import { Avatar, StatCard, statGrid } from "@principal/components/ui";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useAuth } from "@principal/lib/auth";
import { exportLoans, loanApprovalPdf } from "@principal/lib/loan-export";

type Loan = Awaited<ReturnType<typeof api.staffLoans>>[number];

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
function money(n: number | null | undefined) { return inr.format(Number(n ?? 0)); }
function fmt(d: string | null) { if (!d) return "—"; try { return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }); } catch { return d; } }

export default function ApprovedLoanPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  const loansQ = useQuery({ queryKey: ["staff-loans", "approved"], queryFn: () => api.staffLoans("approved") });
  const rows: Loan[] = loansQ.data ?? [];
  const { activeSchool } = useAuth();
  const school = activeSchool?.school_name ?? "School";

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const closeMut = useMutation({
    mutationFn: (id: string) => api.updateStaffLoan(id, { status: "closed" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["staff-loans", "approved"] }); notify("Loan marked closed ✓"); },
    onError: () => notify("Couldn't update — try again."),
  });

  const totalDisbursed = useMemo(() => rows.reduce((s, r) => s + Number(r.amount ?? 0), 0), [rows]);
  const totalEmi = useMemo(() => rows.reduce((s, r) => s + Number(r.monthly_emi ?? 0), 0), [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [String(r.id), r.staff_name, r.employee_no ?? "", r.reason ?? ""].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Active Loans"}</PageTitle>

      {/* KPIs */}
      <div className={statGrid}>
        <StatCard label="Approved Loans" value={rows.length} />
        <StatCard label="Total Disbursed" value={money(totalDisbursed)} />
        <StatCard label="Monthly EMI (total)" value={money(totalEmi)} />
      </div>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">Active Loans</h2>
          {/* Sheet round 9, BUG-124: the approved loans as a file to keep and share. */}
          {rows.length > 0 && (
            <div className="flex gap-2">
              <button type="button" onClick={() => exportLoans("pdf", filtered, school)} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><FileDown className="h-4 w-4" /> Export PDF</button>
              <button type="button" onClick={() => exportLoans("xlsx", filtered, school)} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><FileSpreadsheet className="h-4 w-4" /> Export Excel</button>
            </div>
          )}
        </div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[1000px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Employee</th><th className="px-4 py-3">Loan Amount</th><th className="px-4 py-3">EMI × Installments</th><th className="px-4 py-3">Reason</th><th className="px-4 py-3">Requested</th><th className="px-4 py-3">Approved</th><th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {loansQ.isLoading ? (
                <tr><td colSpan={7} className="px-4 py-12 text-center text-slate-400"><span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</span></td></tr>
              ) : loansQ.isError ? (
                <tr><td colSpan={7} className="px-4 py-12 text-center text-rose-500">Couldn't load approved loans.</td></tr>
              ) : pageRows.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-12 text-center text-slate-400">No approved loans yet</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar name={r.staff_name || "Staff"} className="h-9 w-9" />
                      <div><p className="font-medium text-ink-800">{r.staff_name || "Staff member"}</p><p className="text-xs text-slate-500">{r.employee_no || "—"}</p></div>
                    </div>
                  </td>
                  <td className="px-4 py-3 font-medium tabular-nums text-ink-800">{money(r.amount)}</td>
                  <td className="px-4 py-3 tabular-nums text-ink-700">{money(r.monthly_emi)} <span className="text-slate-400">× {r.installments}</span></td>
                  <td className="px-4 py-3 text-ink-700">{r.reason || "—"}</td>
                  <td className="px-4 py-3 text-ink-700">{fmt(r.requested_at)}</td>
                  <td className="px-4 py-3 text-ink-700">{fmt(r.approved_at)}</td>
                  <td className="px-4 py-3 text-right">
                    <button onClick={() => loanApprovalPdf(r, school)} title="Download the approval to share with the employee" className="mr-2 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-brand-700 transition hover:bg-slate-50"><FileDown className="h-3.5 w-3.5" /> Approval</button>
                    <button onClick={() => closeMut.mutate(r.id)} disabled={closeMut.isPending} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50"><Lock className="h-3.5 w-3.5" /> Mark closed</button>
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
