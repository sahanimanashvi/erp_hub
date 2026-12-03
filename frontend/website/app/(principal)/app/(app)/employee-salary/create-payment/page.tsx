"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type Payslip } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { useModuleRecords } from "@principal/lib/records";
import { toIsoMonth } from "@principal/lib/salary-month";
import { SalaryMonthPicker } from "@principal/components/SalaryMonthPicker";
import { PayrollPreviewCard, PayrollRulesBadge } from "@principal/components/PayrollPreview";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { EmployeeTickList } from "@principal/components/EmployeeTickList";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const PAYMENT_MODES = ["Cash", "Cheque", "Online", "Bank Transfer", "UPI"];
const ACCOUNTS = ["Main Account", "Salary Account", "Petty Cash"];
const FINANCE_HEADS = ["Salary Expense", "Staff Welfare", "Admin Expense"];

const inr = (n: number) => "₹" + Math.round(Number(n) || 0).toLocaleString("en-IN");

/** How the month's money leaves the school — kept per month, next to the payslips. */
type PaymentMeta = { month: string; mode: string; releaseDate: string; account: string; financeHead: string; remarks: string };

type Option = { value: string; label: string };

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: Option[]; placeholder: string }) {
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

export default function CreateEmployeeSalaryPage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();

  const { data } = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const staffItems = useMemo(() => data?.items ?? [], [data]);
  // A salary is generated for active employees only (the payroll run's scope).
  const activeStaff = useMemo(() => staffItems.filter((s) => s.status === "active"), [staffItems]);
  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    staffItems.forEach((s) => m.set(s.id, `${s.first_name} ${s.last_name ?? ""}`.trim() || s.employee_no));
    return m;
  }, [staffItems]);

  // The employees this salary is for, ticked from one list with Select all
  // (Principal BUG-020): it used to be one "Select Employee" box.
  const [ids, setIds] = useState<string[]>([]);
  const [month, setMonth] = useState("");
  const [mode, setMode] = useState("");
  const [releaseDate, setReleaseDate] = useState("");
  const [account, setAccount] = useState("");
  const [financeHead, setFinanceHead] = useState("");
  const [remarks, setRemarks] = useState("");
  // The server's 409 when a month is already generated, held until the
  // principal decides whether to regenerate.
  const [duplicate, setDuplicate] = useState<string | null>(null);

  const isoMonth = toIsoMonth(month);
  const everyone = activeStaff.length > 0 && activeStaff.every((s) => ids.includes(s.id));
  // One ticked: that employee (a payslip they already have is asked about).
  // Every active employee: the whole month, as "All Employees" was. Otherwise
  // the ticked ones, topped up like the whole month.
  const scopeId = ids.length === 1 ? ids[0] : undefined;
  const scopeIds = ids.length > 1 && !everyone ? ids : undefined;

  const payslipsQ = useQuery({
    queryKey: ["payslips", isoMonth],
    queryFn: () => api.payslips(isoMonth),
    enabled: !!isoMonth,
  });

  const meta = useModuleRecords<PaymentMeta>("hr-salary-payment");
  const metaFor = useMemo(() => {
    const m = new Map<string, PaymentMeta>();
    meta.rows.forEach((r) => { if (r.data?.month && !m.has(r.data.month)) m.set(r.data.month, r.data); });
    return m;
  }, [meta.rows]);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const rows: Payslip[] = useMemo(() => {
    const all = payslipsQ.data ?? [];
    if (scopeId) return all.filter((p) => p.staff_id === scopeId);
    if (scopeIds) { const want = new Set(scopeIds); return all.filter((p) => want.has(p.staff_id)); }
    return all;
  }, [payslipsQ.data, scopeId, scopeIds]);
  // Who already has a payslip for the month, shown on their row in the list.
  const slipOf = useMemo(() => new Map((payslipsQ.data ?? []).map((p) => [p.staff_id, p.status] as const)), [payslipsQ.data]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [nameOf.get(r.staff_id) ?? "", r.status, r.month].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query, nameOf]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  async function saveMeta() {
    const existing = meta.rows.find((r) => r.data?.month === isoMonth);
    const payload: PaymentMeta = { month: isoMonth, mode, releaseDate, account, financeHead, remarks };
    try {
      if (existing) await meta.update({ id: existing.id, data: payload });
      else await meta.create(payload);
    } catch {
      /* The payslips are what matter; a missing note must not fail the run. */
    }
  }

  const generate = useMutation({
    mutationFn: (replace: boolean) => api.runPayroll(isoMonth, { staff_id: scopeId, staff_ids: scopeIds, replace }),
    onSuccess: async (r, replace) => {
      await saveMeta();
      await qc.invalidateQueries({ queryKey: ["payslips", isoMonth] });
      await qc.invalidateQueries({ queryKey: ["payroll-preview", isoMonth] });
      setDuplicate(null);
      const who = scopeId ? nameOf.get(scopeId) : everyone ? "all employees" : `${r.generated ?? ids.length} employees`;
      notify(replace
        ? `Salary regenerated for ${month} ✓`
        : `Salary created for ${who} — ${month} ✓${r.already ? ` ${r.already} already had a salary for ${month}, left as it was.` : ""}`);
    },
    onError: (e) => {
      // 409 = this month is already generated for this scope. Say so, and let
      // the principal regenerate deliberately rather than double-paying.
      if (e instanceof ApiClientError && e.status === 409) {
        setDuplicate(e.error.message);
        return notify(e.error.message);
      }
      notify(e instanceof ApiClientError ? e.error.message : "Couldn't create the salary — try again.");
    },
  });

  function submit() {
    if (generate.isPending) return;
    if (!ids.length) return notify("Please tick at least one employee");
    if (!month) return notify("Please select a salary month");
    if (!mode) return notify("Please select a payment mode");
    if (!releaseDate) return notify("Please select a payment release date");
    if (!account) return notify("Please select an account");
    if (!financeHead) return notify("Please select a finance expense head");
    generate.mutate(false);
  }

  const monthMeta = metaFor.get(isoMonth);

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Run Payroll"}</PageTitle>

      {/* Create */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-bold text-ink-900">Create Monthly Salary</h2>
            <p className="mt-1 text-sm text-slate-500">Tick the employees to pay, or Select all; one salary run makes each ticked employee&apos;s payslip for the month.</p>
          </div>
          {/* Sheet round 9, BUG-104: which statutory rules this salary runs under. */}
          <PayrollRulesBadge />
        </div>
        <EmployeeTickList
          staff={activeStaff}
          ids={ids}
          onChange={(next) => { setIds(next); setDuplicate(null); }}
          aside={(s) => slipOf.has(s.id) ? <span className={slipOf.get(s.id) === "paid" ? "text-emerald-700" : "text-amber-700"}>{slipOf.get(s.id) === "paid" ? "Paid" : "Generated"} for {month}</span> : null}
        />
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div><Lbl req>Salary Month</Lbl><SalaryMonthPicker value={month} onChange={(v) => { setMonth(v); setDuplicate(null); }} /></div>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div><Lbl req>Payment Mode</Lbl><Sel value={mode} onChange={setMode} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} placeholder="Select…" /></div>
          <div><Lbl req>Payment Release Date</Lbl><input value={releaseDate} onChange={(e) => setReleaseDate(e.target.value)} type="date" placeholder="Payment Release Date" className={inp} /></div>
          <div><Lbl req>From Account</Lbl><Sel value={account} onChange={setAccount} options={ACCOUNTS.map((a) => ({ value: a, label: a }))} placeholder="Select…" /></div>
          <div><Lbl req>Finance Expense Head</Lbl><Sel value={financeHead} onChange={setFinanceHead} options={FINANCE_HEADS.map((f) => ({ value: f, label: f }))} placeholder="Select…" /></div>
        </div>
        <div className="mt-4">
          <Lbl>Remarks</Lbl>
          <textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} rows={3} placeholder="Enter Remarks" className={inp} />
        </div>

        {/* Sheet round 9, BUG-103: the breakdown Submit would store, before it is pressed. */}
        {ids.length > 0 && isoMonth && <PayrollPreviewCard month={isoMonth} staffId={scopeId} staffIds={scopeIds} monthLabel={month} />}

        {duplicate && (
          <p role="alert" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
            {duplicate}
          </p>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-5">
          {duplicate && (
            <button
              onClick={() => generate.mutate(true)}
              disabled={generate.isPending}
              className="inline-flex h-11 items-center rounded-xl border border-amber-300 bg-white px-5 text-sm font-semibold text-amber-800 transition hover:bg-amber-50 disabled:opacity-60"
            >
              Regenerate anyway
            </button>
          )}
          <button onClick={submit} disabled={generate.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">
            {generate.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            {generate.isPending ? "Creating…" : ids.length > 1 ? `Submit for ${ids.length} employees` : "Submit"}
          </button>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
          Salary Transaction List {month && <span className="text-sm font-medium text-slate-400">· {month}</span>}
        </h2>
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
                <th className="px-4 py-3">Employee Name</th><th className="px-4 py-3 text-right">Basic</th><th className="px-4 py-3 text-right">Allowances</th><th className="px-4 py-3 text-right">Deductions</th><th className="px-4 py-3 text-right">Net Pay</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Salary Month</th><th className="px-4 py-3">Payment Mode</th><th className="px-4 py-3">Paid From</th><th className="px-4 py-3">Finance Head</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={10} className="px-4 py-10 text-center text-slate-400">
                  {!isoMonth ? "Pick a salary month to see its salary records" : payslipsQ.isLoading ? "Loading…" : "No data available in table"}
                </td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60" data-staff={r.staff_id}>
                  <td className="px-4 py-3 font-medium text-ink-800">{nameOf.get(r.staff_id) ?? r.staff_id}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-ink-700">{inr(r.basic)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-ink-700">{inr(r.allowances)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-rose-600">−{inr(r.deductions)}</td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums text-ink-900" data-net>{inr(r.net)}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${r.status === "paid" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{r.status}</span>
                  </td>
                  <td className="px-4 py-3 text-ink-700">{month || r.month}</td>
                  <td className="px-4 py-3 text-ink-700">{monthMeta?.mode || "—"}</td>
                  <td className="px-4 py-3 text-ink-700">{monthMeta?.account || "—"}</td>
                  <td className="px-4 py-3 text-ink-700">{monthMeta?.financeHead || "—"}</td>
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
