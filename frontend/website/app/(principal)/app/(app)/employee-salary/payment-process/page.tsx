"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Loader2, Play, CheckCircle2, Wallet, FileDown, FileSpreadsheet, Users } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type Payslip } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { toIsoMonth } from "@principal/lib/salary-month";
import { SalaryMonthPicker } from "@principal/components/SalaryMonthPicker";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useAuth } from "@principal/lib/auth";
import { downloadPdf, downloadXlsx, pdfTable, stamp, type Cell } from "@principal/lib/exports";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const money = (n: number) => `₹${Number(n ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const isPaid = (s: string) => (s ?? "").toLowerCase() === "paid";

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
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
}

const fmtDay = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");
const gross = (p: Payslip) => Number(p.gross ?? Number(p.basic || 0) + Number(p.allowances || 0));

/**
 * The month's salary statement as a file (sheet round 9, BUG-123): who was paid
 * what, and who is still pending, to keep or share once the salary is done.
 * The rows are the payslips on screen (one employee, or everyone), the totals
 * split into paid and pending.
 */
function statementRows(rows: Payslip[], nameOf: Map<string, string>, empNo: Map<string, string>): Cell[][] {
  return rows.map((p, i) => [
    i + 1, nameOf.get(p.staff_id) ?? p.staff_id, empNo.get(p.staff_id) ?? "", Math.round(gross(p)), Math.round(Number(p.deductions || 0)),
    Math.round(Number(p.net || 0)), isPaid(p.status) ? "Paid" : "Pending", isPaid(p.status) ? fmtDay(p.paid_at) : "",
  ]);
}
const STATEMENT_HEAD = ["#", "Employee", "Employee No", "Gross (Rs.)", "Deductions (Rs.)", "Net Pay (Rs.)", "Status", "Paid On"];

export default function ProcessEmployeeSalaryPage() {
  const [toast, notify] = useToast();
  const { activeSchool } = useAuth();
  const qc = useQueryClient();
  const [month, setMonth] = useState("");
  const [employee, setEmployee] = useState("");
  // Salary Month is mandatory: clicking Process without one has to say so
  // rather than silently doing nothing.
  const [formError, setFormError] = useState("");

  const isoMonth = toIsoMonth(month);

  // Staff — used both for the employee selector and to resolve staff_id → name.
  const { data: staffData } = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const staffList = useMemo(() => staffData?.items ?? [], [staffData]);
  const employees = useMemo(() => staffList.map((s) => `${s.first_name} ${s.last_name ?? ""}`.trim()), [staffList]);
  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    staffList.forEach((s) => m.set(s.id, `${s.first_name} ${s.last_name ?? ""}`.trim() || s.employee_no));
    return m;
  }, [staffList]);

  // Payslips for the selected month.
  const payslipsQ = useQuery({
    queryKey: ["payslips", isoMonth],
    queryFn: () => api.payslips(isoMonth),
    enabled: !!isoMonth,
  });

  const rows: Payslip[] = useMemo(() => {
    const all = payslipsQ.data ?? [];
    if (!employee) return all;
    return all.filter((p) => (nameOf.get(p.staff_id) ?? "") === employee);
  }, [payslipsQ.data, employee, nameOf]);

  // A month with no payslips yet is run, not refreshed: the button says so, and
  // it is the "Run Payroll for <month>" the empty list below points at (HR-099).
  const runLabel = isoMonth && payslipsQ.isSuccess && payslipsQ.data.length === 0 ? `Run Payroll for ${month}` : "Refresh Payslips";

  const totalNet = useMemo(() => rows.reduce((sum, p) => sum + Number(p.net ?? 0), 0), [rows]);
  const empNo = useMemo(() => new Map(staffList.map((s) => [s.id, s.employee_no ?? ""])), [staffList]);

  function exportStatement(kind: "pdf" | "xlsx") {
    const body = statementRows(rows, nameOf, empNo);
    const paid = rows.filter((p) => isPaid(p.status));
    const sum = (xs: Payslip[]) => Math.round(xs.reduce((t, p) => t + Number(p.net || 0), 0));
    const pending = rows.filter((p) => !isPaid(p.status));
    const school = activeSchool?.school_name ?? "School";
    const title = `Salary statement - ${month}${employee ? ` - ${employee}` : ""}`;
    const file = `salary-statement-${isoMonth}${staffIdOf ? `-${(empNo.get(staffIdOf) || "employee").toLowerCase()}` : ""}`;
    const totals: Cell[][] = [
      [], ["", "Paid", `${paid.length} employee(s)`, "", "", sum(paid)], ["", "Pending", `${pending.length} employee(s)`, "", "", sum(pending)],
      ["", "Total net pay", `${rows.length} employee(s)`, "", "", sum(rows)],
    ];
    if (kind === "xlsx") {
      downloadXlsx(`${file}.xlsx`, [[school], [title], [`Exported ${stamp()}`], [], STATEMENT_HEAD, ...body, ...totals], "Salary");
      return;
    }
    downloadPdf(`${file}.pdf`, [
      { text: school, size: 16, bold: true, gap: 6 },
      { text: title, size: 12, bold: true, gap: 4 },
      { text: `Exported ${stamp()}`, size: 9, gap: 12 },
      ...pdfTable(STATEMENT_HEAD, body, [3, 24, 11, 11, 11, 11, 8, 12]),
      { text: "", gap: 8 },
      { text: `Paid: ${paid.length} employee(s), Rs. ${sum(paid).toLocaleString("en-IN")}`, bold: true, gap: 2 },
      { text: `Pending: ${pending.length} employee(s), Rs. ${sum(pending).toLocaleString("en-IN")}`, bold: true, gap: 2 },
      { text: `Total net pay: Rs. ${sum(rows).toLocaleString("en-IN")}`, bold: true },
    ]);
  }
  const pendingCount = useMemo(() => rows.filter((p) => !isPaid(p.status)).length, [rows]);

  // Pending payslips ticked to pay together, with Select all (Principal
  // BUG-020): paying was the whole month or one employee from a box.
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => setPicked([]), [isoMonth, employee]);
  const pendingIds = useMemo(() => rows.filter((p) => !isPaid(p.status)).map((p) => p.staff_id), [rows]);
  const allPicked = pendingIds.length > 0 && pendingIds.every((id) => picked.includes(id));

  // Run / refresh payroll for the whole month.
  const runMut = useMutation({
    mutationFn: (replace: boolean) => api.runPayroll(isoMonth, { replace }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["payslips", isoMonth] });
      notify(`Payslips generated for ${month} ✓`);
    },
    onError: (e) => notify(e instanceof ApiClientError ? e.error.message : "Couldn't run payroll — try again."),
  });

  // Release the money: the whole month, or just the selected employee.
  const staffIdOf = useMemo(() => {
    if (!employee) return undefined;
    return staffList.find((s) => `${s.first_name} ${s.last_name ?? ""}`.trim() === employee)?.id;
  }, [employee, staffList]);

  const processMut = useMutation({
    mutationFn: () => api.processPayslipPayment(picked.length ? { month: isoMonth, staff_ids: picked } : { month: isoMonth, staff_id: staffIdOf }),
    onSuccess: async (r) => {
      setPicked([]);
      await qc.invalidateQueries({ queryKey: ["payslips", isoMonth] });
      // Say what was left behind as well as what was paid: an employee with no
      // salary structure has a zero-net payslip and is deliberately not paid.
      notify(r.skipped_zero
        ? `${r.updated} salary payment${r.updated === 1 ? "" : "s"} processed for ${month} ✓ — ${r.skipped_zero} left pending with no salary structure`
        : `${r.updated} salary payment${r.updated === 1 ? "" : "s"} processed for ${month} ✓`);
    },
    onError: (e) => {
      const msg = e instanceof ApiClientError ? e.error.message : "Couldn't process the payment — try again.";
      setFormError(msg);
      notify(msg);
    },
  });

  function process() {
    setFormError("");
    if (!month) {
      setFormError("Salary Month is required.");
      return notify("Salary Month is required.");
    }
    processMut.mutate();
  }

  // Mark a single payslip as paid.
  const payMut = useMutation({
    mutationFn: (id: string) => api.markPayslipPaid(id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["payslips", isoMonth] });
      notify("Payslip marked paid ✓");
    },
    onError: (e) => notify(e instanceof ApiClientError ? e.error.message : "Couldn't mark paid — try again."),
  });

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Pay Salaries"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Approve Employee Monthly Salary</h2>
        <div className="grid items-end gap-4 sm:grid-cols-2">
          <div><Lbl req>Salary Month</Lbl><SalaryMonthPicker value={month} onChange={setMonth} /></div>
          <div><Lbl>Select Employee</Lbl><Sel value={employee} onChange={setEmployee} options={employees} placeholder="All Employees" /></div>
        </div>
        {formError && (
          <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
            {formError}
          </p>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <p className="text-sm text-slate-500">
            {month
              ? <>Release the salary for <span className="font-semibold text-slate-700">{picked.length ? `the ${picked.length} ticked employee${picked.length === 1 ? "" : "s"}` : employee || "every employee"}</span> for <span className="font-semibold text-slate-700">{month}</span>. Payslips already paid are left alone.</>
              : "Select a salary month to begin."}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => runMut.mutate(true)}
              disabled={!isoMonth || runMut.isPending}
              title={runLabel === "Refresh Payslips" ? "Re-generate this month's payslips from the current salary structures" : "Generate this month's payslips from the current salary structures"}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              {runMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              {runMut.isPending ? "Generating…" : runLabel}
            </button>
            <button
              type="button"
              onClick={process}
              disabled={processMut.isPending}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
            >
              {processMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              {processMut.isPending ? "Processing…" : picked.length ? `Process Payment for ${picked.length} selected` : `Process Payment${month ? ` for ${month}` : ""}`}
            </button>
          </div>
        </div>
      </section>

      {/* Payslips for the selected month */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <h2 className="flex items-center gap-2 text-base font-bold text-ink-900"><Wallet className="h-4 w-4 text-brand-600" /> Payslips {month && <span className="text-sm font-medium text-slate-400">· {month}</span>}</h2>
          {rows.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-400">{rows.length} employee{rows.length === 1 ? "" : "s"} · {pendingCount} pending</span>
              {pendingIds.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700" data-selected-count>
                  <Users className="h-3.5 w-3.5" /> {picked.length} of {pendingIds.length} pending selected
                </span>
              )}
              {picked.length > 0 && <button type="button" onClick={() => setPicked([])} className="text-xs font-semibold text-brand-700 hover:underline">Clear all</button>}
              {/* Sheet round 9, BUG-123: the salary-done list as a file. */}
              <button type="button" onClick={() => exportStatement("pdf")} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><FileDown className="h-4 w-4" /> Export PDF</button>
              <button type="button" onClick={() => exportStatement("xlsx")} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><FileSpreadsheet className="h-4 w-4" /> Export Excel</button>
            </div>
          )}
        </div>

        {!isoMonth ? (
          <div className="flex flex-col items-center gap-2 py-14 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><Wallet className="h-6 w-6" /></span>
            <p className="text-sm font-semibold text-slate-700">Pick a salary month above</p>
            <p className="max-w-sm text-sm text-slate-500">Choose a month to view its payslips, or run payroll to generate them.</p>
          </div>
        ) : payslipsQ.isLoading ? (
          <div className="flex items-center justify-center gap-2 py-14 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading payslips…</div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-14 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-slate-100 text-slate-400"><Wallet className="h-6 w-6" /></span>
            <p className="text-sm font-semibold text-slate-700">No payslips for {month}{employee ? ` · ${employee}` : ""}</p>
            <p className="max-w-sm text-sm text-slate-500">Click “{runLabel}” above to generate payslips for active employees.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="w-10 px-4 py-3">
                    {pendingIds.length > 0 && (
                      <input type="checkbox" checked={allPicked} onChange={(e) => setPicked(e.target.checked ? pendingIds : [])} aria-label="Select all pending payslips" title="Select all pending" className="h-4 w-4 rounded border-slate-300 text-brand-600" />
                    )}
                  </th>
                  <th className="px-4 py-3">#</th>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-4 py-3 text-right">Net Pay</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p, i) => {
                  const paid = isPaid(p.status);
                  const busy = payMut.isPending && payMut.variables === p.id;
                  return (
                    <tr key={p.id} className={`border-b border-slate-50 last:border-0 ${picked.includes(p.staff_id) ? "bg-brand-50/40" : ""}`}>
                      <td className="px-4 py-3">
                        {!paid && (
                          <input type="checkbox" checked={picked.includes(p.staff_id)} aria-label={`Select ${nameOf.get(p.staff_id) ?? "employee"}`}
                            onChange={(e) => setPicked((x) => (e.target.checked ? [...x, p.staff_id] : x.filter((id) => id !== p.staff_id)))}
                            className="h-4 w-4 rounded border-slate-300 text-brand-600" />
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-400">{i + 1}</td>
                      <td className="px-4 py-3 font-medium text-ink-800">{nameOf.get(p.staff_id) ?? p.staff_id}</td>
                      <td className="px-4 py-3 text-right font-semibold text-ink-800">{money(p.net)}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${paid ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>
                          {paid && <CheckCircle2 className="h-3 w-3" />}
                          {paid ? "Paid" : "Pending"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {paid ? (
                          <span className="text-xs font-medium text-slate-400">—</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => payMut.mutate(p.id)}
                            disabled={payMut.isPending}
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-3.5 text-xs font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
                          >
                            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                            {busy ? "Saving…" : "Mark Paid"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-100 text-sm font-bold text-ink-900">
                  <td className="px-4 py-3" colSpan={3}>Total Net Pay</td>
                  <td className="px-4 py-3 text-right">{money(totalNet)}</td>
                  <td className="px-4 py-3" colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      <Toast message={toast} />
    </div>
  );
}
