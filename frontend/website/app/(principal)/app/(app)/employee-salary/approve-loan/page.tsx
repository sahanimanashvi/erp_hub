"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Check, FileDown, Loader2, X } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useAuth } from "@principal/lib/auth";
import { loanApprovalPdf, type LoanRow } from "@principal/lib/loan-export";

const inr = (n: number) => `₹${Number(n || 0).toLocaleString("en-IN")}`;
function fmt(d: string | null) {
  if (!d) return "—";
  try { return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }); } catch { return d; }
}

export default function ApproveLoanPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  const loansQ = useQuery({ queryKey: ["staff-loans", "pending"], queryFn: () => api.staffLoans("pending") });
  const { activeSchool } = useAuth();
  // The loans approved on this visit, each with its approval file to download
  // and share at once (sheet round 9, BUG-124). Every approved loan's file is
  // also on Approved Loans.
  const [approved, setApproved] = useState<LoanRow[]>([]);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const decideMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "approved" | "rejected" }) => api.updateStaffLoan(id, { status }),
    onSuccess: (d, v) => {
      if (v.status === "approved") {
        const l = (loansQ.data ?? []).find((x) => x.id === v.id);
        const approvedAt = (d as { approved_at?: string | null }).approved_at ?? new Date().toISOString().slice(0, 10);
        if (l) setApproved((p) => [{ ...l, status: "approved", approved_at: approvedAt }, ...p]);
      }
      qc.invalidateQueries({ queryKey: ["staff-loans"] });
      notify(v.status === "approved" ? "Loan approved ✓" : "Loan rejected");
    },
    onError: () => notify("Couldn't update — try again."),
  });

  const rows = loansQ.data ?? [];
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [String(r.id), r.staff_name, r.employee_no ?? "", String(r.amount), fmt(r.requested_at), r.reason ?? ""].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  const busy = (id: string) => decideMut.isPending && decideMut.variables?.id === id;

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Loan Approvals"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Loan Approvals</h2>
        {approved.length > 0 && (
          <div className="mb-4 space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3" data-approved-loans>
            {approved.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 text-sm text-emerald-800">
                <span>Approved: <span className="font-semibold">{l.staff_name}</span> · {inr(l.amount)} ({inr(l.monthly_emi)} × {l.installments})</span>
                <button type="button" onClick={() => loanApprovalPdf(l, activeSchool?.school_name ?? "School")} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-3 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200 transition hover:bg-emerald-100"><FileDown className="h-3.5 w-3.5" /> Download approval (PDF)</button>
              </div>
            ))}
          </div>
        )}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[960px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Loan Id</th><th className="px-4 py-3">Employee Name</th><th className="px-4 py-3">Applied Loan Amount</th><th className="px-4 py-3">Loan Tenure (EMI)</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Remarks</th><th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {loansQ.isLoading ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400"><span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</span></td></tr>
              ) : pageRows.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">No pending loan requests</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 text-ink-700">{r.id}</td>
                  <td className="px-4 py-3"><p className="font-medium text-ink-800">{r.staff_name}</p>{r.employee_no ? <p className="text-xs text-slate-400">{r.employee_no}</p> : null}</td>
                  <td className="px-4 py-3 tabular-nums text-ink-700">{inr(r.amount)}</td>
                  <td className="px-4 py-3 text-ink-700">{inr(r.monthly_emi)} × {r.installments}</td>
                  <td className="px-4 py-3 text-ink-700">{fmt(r.requested_at)}</td>
                  <td className="px-4 py-3 text-ink-700">{r.reason || "—"}</td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-2">
                      <button onClick={() => decideMut.mutate({ id: r.id, status: "approved" })} disabled={busy(r.id)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50">{busy(r.id) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Approve</button>
                      <button onClick={() => decideMut.mutate({ id: r.id, status: "rejected" })} disabled={busy(r.id)} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"><X className="h-3.5 w-3.5" /> Reject</button>
                    </div>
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
