"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Printer, CheckCircle2, Clock } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api, type StaffRecord } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { amountInWords } from "@principal/lib/fees";
import { useSchools } from "@principal/lib/schools";
import { toIsoMonth } from "@principal/lib/salary-month";
import { SalaryMonthPicker } from "@principal/components/SalaryMonthPicker";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const inr = (n: number) => "₹" + Math.round(Number(n ?? 0)).toLocaleString("en-IN");
const num = (v: unknown) => (typeof v === "number" ? v : Number(v) || 0);

type Option = { value: string; label: string };

/** The head-wise figures Assign Salary Structure wrote onto the employee. */
type Components = { basic?: number; hra?: number; da?: number; otherAllowances?: number; deductions?: number };
function componentsOf(s?: StaffRecord): { comp: Components; template: string; effectiveFrom: string } {
  const payroll = ((s?.profile as Record<string, unknown> | undefined)?.payroll ?? {}) as Record<string, unknown>;
  return {
    comp: (payroll.components as Components) ?? {},
    template: typeof payroll.template === "string" ? payroll.template : "",
    effectiveFrom: typeof payroll.effectiveFrom === "string" ? payroll.effectiveFrom : "",
  };
}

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
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
}
function Meta({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wide text-slate-400">{k}</dt>
      <dd className="text-sm font-semibold text-ink-800">{v || "—"}</dd>
    </div>
  );
}

export default function PrintEmployeePayslipPage() {
  const [toast, notify] = useToast();
  const [employee, setEmployee] = useState(""); // holds staff.id
  const [month, setMonth] = useState("");        // holds "Aug-2026" label
  const [submitted, setSubmitted] = useState<{ staffId: string; isoMonth: string; monthLabel: string } | null>(null);

  const { data } = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const staffItems = useMemo(() => data?.items ?? [], [data]);
  const employees = useMemo<Option[]>(
    () => staffItems.map((s) => ({ value: s.id, label: `${s.first_name} ${s.last_name ?? ""}`.trim() || s.employee_no })),
    [staffItems],
  );

  const { active: school } = useSchools();

  const { data: slips, isFetching, isError } = useQuery({
    queryKey: ["payslips", submitted?.isoMonth],
    queryFn: () => api.payslips(submitted!.isoMonth),
    enabled: !!submitted,
  });

  const payslip = useMemo(
    () => (submitted && slips ? slips.find((p) => p.staff_id === submitted.staffId) ?? null : null),
    [slips, submitted],
  );
  const staff = useMemo(
    () => staffItems.find((s) => s.id === submitted?.staffId),
    [staffItems, submitted],
  );

  // While a payslip is on screen the sheet belongs to it: `print-isolate` +
  // `print-root` (globals.css) blank the sidebar, top bar and the form above,
  // so Print produces the payslip alone rather than a screenshot of the app.
  useEffect(() => {
    if (!payslip) return;
    document.body.classList.add("print-isolate");
    return () => document.body.classList.remove("print-isolate");
  }, [payslip]);

  function generate() {
    if (!employee) return notify("Please select an employee");
    if (!month) return notify("Please select a salary month");
    setSubmitted({ staffId: employee, isoMonth: toIsoMonth(month), monthLabel: month });
  }

  const paid = payslip?.status === "paid";
  const { comp, template, effectiveFrom } = componentsOf(staff);

  // Head-wise earnings. When the employee carries an assigned structure the
  // rows ARE that structure; otherwise the payslip only knows a single
  // "Allowances" figure and says so rather than inventing a split.
  const hasComponents = Object.values(comp).some((v) => num(v) > 0);
  // A payslip made under Payroll Rules carries its own lines (paid days, PF, ESI,
  // professional tax, TDS, arrears): those are the payslip, exactly as calculated.
  const ruled = !!payslip?.lines?.length;
  const earnings: [string, number][] = payslip
    ? ruled
      ? payslip.lines!.filter((l) => l.kind === "earning").map((l) => [l.label, num(l.amount)] as [string, number])
      : hasComponents
      ? ([
          ["Basic Salary", num(comp.basic)],
          ["House Rent Allowance (HRA)", num(comp.hra)],
          ["Dearness Allowance (DA)", num(comp.da)],
          ["Other Allowances", num(comp.otherAllowances)],
        ].filter(([, v]) => (v as number) > 0) as [string, number][])
      : [["Basic Salary", num(payslip.basic)], ["Allowances", num(payslip.allowances)]].filter(([, v]) => (v as number) > 0) as [string, number][]
    : [];
  const deductions: [string, number][] = payslip
    ? ruled
      ? payslip.lines!.filter((l) => l.kind === "deduction").map((l) => [l.label, num(l.amount)] as [string, number])
      : ([["Deductions (PF, professional tax)", num(payslip.deductions)]].filter(([, v]) => (v as number) > 0) as [string, number][])
    : [];
  const employer = payslip?.employer ?? {};

  const grossFromHeads = earnings.reduce((s, [, v]) => s + v, 0);
  const dedFromHeads = deductions.reduce((s, [, v]) => s + v, 0);
  const netFromHeads = grossFromHeads - dedFromHeads;
  // Belt and braces: if the head-wise rows ever stopped adding up to the stored
  // net, the payslip says so instead of printing a number nobody can reproduce.
  const reconciles = !payslip || Math.abs(netFromHeads - num(payslip.net)) < 1;
  const staffName = staff ? `${staff.first_name} ${staff.last_name ?? ""}`.trim() : "Employee";

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Payslips"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6 print:hidden">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Print Employee Monthly Salary Payslip</h2>
        <div className="grid items-end gap-4 sm:grid-cols-2">
          <div><Lbl req>Select Employee</Lbl><Sel value={employee} onChange={setEmployee} options={employees} placeholder="Select…" /></div>
          <div><Lbl req>Salary Month</Lbl><SalaryMonthPicker value={month} onChange={setMonth} /></div>
        </div>
        <div className="mt-4 flex justify-end">
          <button onClick={generate} disabled={isFetching} className="inline-flex h-11 items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-8 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {isFetching ? "Generating…" : "Generate Salary Payslip"}
          </button>
        </div>
      </section>

      {submitted && (
        isFetching ? (
          <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6 print:hidden">
            <p className="py-8 text-center text-sm text-slate-500">Loading payslip…</p>
          </section>
        ) : isError ? (
          <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6 print:hidden">
            <p className="py-8 text-center text-sm text-rose-600">Couldn’t load payslips. Please try again.</p>
          </section>
        ) : !payslip ? (
          <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6 print:hidden">
            <p className="py-8 text-center text-sm text-slate-500">No payslip — generate {submitted.monthLabel}’s salary first (Run Payroll).</p>
          </section>
        ) : (
          <>
            <section className="print-root mx-auto w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
              {/* Letterhead */}
              <header className="border-b-2 border-slate-800 pb-4 text-center">
                <h2 className="text-xl font-bold uppercase tracking-wide text-ink-900">{school?.name ?? "School"}</h2>
                <p className="mt-1 text-sm font-semibold uppercase tracking-[0.2em] text-slate-500">Salary Payslip</p>
                <p className="text-sm text-slate-600">For the month of {submitted.monthLabel}</p>
              </header>

              {/* Employee details */}
              <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
                <Meta k="Employee" v={staffName} />
                <Meta k="Employee No." v={staff?.employee_no ?? ""} />
                <Meta k="Designation" v={staff?.designation ?? ""} />
                <Meta k="Salary Structure" v={template} />
                <Meta k="Effective From" v={effectiveFrom} />
                <Meta k="Payment Status" v={paid ? "Paid" : "Pending"} />
                {ruled && payslip?.working_days ? <Meta k="Days Paid" v={`${num(payslip.paid_days)} of ${payslip.working_days}${num(payslip.lop_days) ? ` (${num(payslip.lop_days)} loss of pay)` : ""}`} /> : null}
              </dl>

              {/* Head-wise earnings and deductions */}
              <div className="mt-6 overflow-hidden rounded-xl border border-slate-200">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      <th className="px-4 py-2">Earnings</th><th className="px-4 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {earnings.map(([k, v]) => (
                      <tr key={k} className="border-t border-slate-100"><td className="px-4 py-2 text-ink-800">{k}</td><td className="px-4 py-2 text-right tabular-nums text-ink-800" data-earning={k}>{inr(v)}</td></tr>
                    ))}
                    <tr className="border-t border-slate-200 bg-slate-50/70 font-semibold">
                      <td className="px-4 py-2 text-ink-900">Gross Earnings</td>
                      <td className="px-4 py-2 text-right tabular-nums text-ink-900" data-gross>{inr(grossFromHeads)}</td>
                    </tr>
                  </tbody>
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      <th className="px-4 py-2">Deductions</th><th className="px-4 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {deductions.length === 0 ? (
                      <tr className="border-t border-slate-100"><td className="px-4 py-2 text-slate-500">No deductions</td><td className="px-4 py-2 text-right tabular-nums text-ink-800">{inr(0)}</td></tr>
                    ) : deductions.map(([k, v]) => (
                      <tr key={k} className="border-t border-slate-100"><td className="px-4 py-2 text-ink-800">{k}</td><td className="px-4 py-2 text-right tabular-nums text-ink-800" data-deduction={k}>{inr(v)}</td></tr>
                    ))}
                    <tr className="border-t border-slate-200 bg-slate-50/70 font-semibold">
                      <td className="px-4 py-2 text-ink-900">Total Deductions</td>
                      <td className="px-4 py-2 text-right tabular-nums text-ink-900" data-deductions-total>−{inr(dedFromHeads)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {ruled && (num(employer.pf_total) > 0 || num(employer.esi) > 0) && (
                <p className="mt-3 text-xs text-slate-500">
                  Employer&apos;s contribution, not deducted from pay:
                  {num(employer.pf_total) > 0 && ` PF ${inr(num(employer.pf_total))} (pension ${inr(num(employer.eps))}, EPF ${inr(num(employer.epf))})`}
                  {num(employer.esi) > 0 && ` · ESI ${inr(num(employer.esi))}`}
                </p>
              )}

              {/* Net pay, in figures and in words */}
              <div className="mt-5 rounded-xl border-2 border-slate-800 px-4 py-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold uppercase tracking-wide text-ink-900">Net Pay</span>
                  <span className="text-xl font-bold tabular-nums text-ink-900" data-net>{inr(payslip.net)}</span>
                </div>
                <p className="mt-1 text-sm italic text-slate-600" data-net-words>{amountInWords(num(payslip.net))}</p>
              </div>

              {!reconciles && (
                <p role="alert" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                  Head-wise total {inr(netFromHeads)} does not match the stored net {inr(payslip.net)} — regenerate this month’s salary.
                </p>
              )}

              <footer className="mt-8 flex items-end justify-between text-xs text-slate-500">
                <span>This is a computer-generated payslip and needs no signature.</span>
                <span className="border-t border-slate-300 pt-1">Authorised Signatory</span>
              </footer>
            </section>

            <div className="flex justify-center print:hidden">
              <button onClick={() => window.print()} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95">
                <Printer className="h-4 w-4" /> Print
              </button>
              <span className="ml-3 inline-flex items-center gap-1 self-center text-xs font-medium text-slate-400">
                {paid ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />} {payslip.status}
              </span>
            </div>
          </>
        )
      )}

      <Toast message={toast} />
    </div>
  );
}
