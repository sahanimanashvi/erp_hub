"use client";

import Link from "@principal/link";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type PayrollPreviewEmployee, type PayrollRules } from "@skolar/api";
import { AlertTriangle, Loader2, ShieldCheck } from "lucide-react";

const inr = (n: number) => "₹" + Math.round(Number(n) || 0).toLocaleString("en-IN");

/** The Payroll Rules switched on, by the names the office knows them by (same order as the server's). */
export function activeRuleNames(r: PayrollRules | null | undefined): string[] {
  if (!r) return [];
  const out: string[] = [];
  if (r.lop?.enabled) out.push("Loss of Pay");
  if (r.pf?.enabled) out.push("EPF");
  if (r.esi?.enabled) out.push("ESI");
  if (r.pt?.enabled) out.push(r.pt.state ? `Professional Tax (${r.pt.state})` : "Professional Tax");
  if (r.tds?.enabled) out.push("TDS");
  return out;
}

/**
 * "Payroll Rules active: EPF, ESI" on the salary form itself, so the office
 * knows which statutory rules the salary will be worked out under without
 * opening Payroll Rules (sheet round 9, BUG-104). Read from the saved rules.
 */
export function PayrollRulesBadge() {
  const q = useQuery({ queryKey: ["setting", "payroll_rules"], queryFn: () => api.getSetting<PayrollRules>("payroll_rules").catch(() => null) });
  if (q.isLoading) return null;
  const names = activeRuleNames(q.data?.value as PayrollRules | undefined);
  return (
    <div data-payroll-rules-badge className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-brand-100 bg-brand-50/60 px-3 py-1.5 text-xs text-brand-800">
      <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-brand-600" />
      {names.length ? (
        <span><span className="font-semibold">Payroll Rules active:</span> {names.join(", ")}</span>
      ) : (
        <span><span className="font-semibold">Payroll Rules:</span> none active; salary is the assigned structure as it is</span>
      )}
      <Link href="/employee-salary/payroll-rules" className="font-semibold text-brand-700 underline-offset-2 hover:underline">Change</Link>
    </div>
  );
}

const DED_ORDER = ["other_deductions", "pf", "esi", "pt", "tds", "loan"];
const SHORT: Record<string, string> = { other_deductions: "Structure", pf: "PF", esi: "ESI", pt: "PT", tds: "TDS" };

function Chips({ items }: { items: Array<[string, number]> }) {
  return (
    <>
      {items.map(([label, v], i) => (
        <span key={`${label}-${i}`}>
          {i > 0 && <span className="px-1 text-slate-400">+</span>}
          {label} <span className="font-semibold tabular-nums text-ink-800">{Math.round(v).toLocaleString("en-IN")}</span>
        </span>
      ))}
    </>
  );
}

/** One employee's breakdown: earnings = gross, deductions = total, net. */
function Breakdown({ e, rules }: { e: PayrollPreviewEmployee; rules: string[] }) {
  const earn = e.lines.filter((l) => l.kind === "earning").map((l) => [l.label, Number(l.amount)] as [string, number]);
  const ded = e.lines.filter((l) => l.kind === "deduction");
  // Every statutory deduction whose rule is on is shown, at 0 when it does not
  // apply, so "PF 0" reads as checked rather than forgotten (the sheet's example).
  const show: Array<[string, number]> = [];
  const sum = (code: string) => ded.filter((l) => l.code === code).reduce((t, l) => t + Number(l.amount), 0);
  const on = (code: string) => (code === "pf" && rules.includes("EPF")) || (code === "esi" && rules.includes("ESI"))
    || (code === "pt" && rules.some((r) => r.startsWith("Professional Tax"))) || (code === "tds" && rules.includes("TDS"));
  for (const code of DED_ORDER) {
    if (code === "loan") {
      ded.filter((l) => l.code === "loan").forEach((l) => show.push(["Loan EMI", Number(l.amount)]));
      continue;
    }
    const v = sum(code);
    if (v || on(code) || code === "other_deductions") show.push([SHORT[code] ?? code, v]);
  }
  ded.filter((l) => !DED_ORDER.includes(l.code)).forEach((l) => show.push([l.label, Number(l.amount)]));
  return (
    <div className="space-y-2 text-sm text-slate-600" data-preview-employee={e.staff_id}>
      <p><span className="font-semibold text-emerald-700">Earnings:</span> <Chips items={earn} /> <span className="px-1 text-slate-400">=</span> Gross <span className="font-bold tabular-nums text-ink-900" data-preview-gross>{inr(e.gross)}</span></p>
      <p>
        <span className="font-semibold text-rose-600">Deductions:</span> <Chips items={show} />
        {rules.includes("Loss of Pay") && e.lop_days === 0 && <><span className="px-1 text-slate-400">+</span>LOP <span className="font-semibold tabular-nums text-ink-800">0</span></>}
        <span className="px-1 text-slate-400">=</span> <span className="font-bold tabular-nums text-ink-900" data-preview-deductions>{inr(e.deductions)}</span>
      </p>
      {e.lop_days > 0 && (
        <p className="text-xs text-amber-700">
          Loss of pay: {e.lop_days} day{e.lop_days === 1 ? "" : "s"} not paid ({inr(e.lop_amount)}), already taken off the earnings above
          {e.paid_days != null && e.working_days != null ? `: paid for ${e.paid_days} of ${e.working_days} days` : ""}.
        </p>
      )}
      <p className="flex items-center justify-between rounded-xl bg-brand-50 px-3 py-2"><span className="font-semibold text-brand-800">Net Pay</span><span className="text-lg font-bold tabular-nums text-brand-800" data-preview-net>{inr(e.net)}</span></p>
      {e.existing && (
        <p className="flex items-start gap-1.5 text-xs text-amber-700">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {e.existing.status === "paid"
            ? `Already paid for this month (${inr(e.existing.net)}); a paid salary is never regenerated.`
            : `Already generated for this month and not paid (${inr(e.existing.net)}); Submit asks before regenerating it.`}
        </p>
      )}
    </div>
  );
}

/**
 * What Submit would create, before it is pressed (sheet round 9, BUG-103):
 * earnings, deductions (structure, PF, ESI, PT, TDS, loan, loss of pay) and net,
 * from the server's own payroll calculation (GET /hr/payroll/preview), so the
 * preview is the payslip rather than a second sum done in the browser.
 */
export function PayrollPreviewCard({ month, staffId, staffIds, monthLabel }: { month: string; staffId?: string; staffIds?: string[]; monthLabel: string }) {
  const q = useQuery({
    queryKey: ["payroll-preview", month, staffId ?? "all"],
    queryFn: () => api.payrollPreview(month, staffId),
    enabled: !!month,
  });
  // The employees ticked on Create Employee Salary (Principal BUG-020): the
  // month's preview narrowed to them, with their own totals.
  const data = useMemo(() => {
    if (!q.data || !staffIds || staffId) return q.data;
    const want = new Set(staffIds);
    const employees = q.data.employees.filter((e) => want.has(e.staff_id));
    const sum = (k: "gross" | "deductions" | "net") => Math.round(employees.reduce((t, e) => t + Number(e[k] || 0), 0) * 100) / 100;
    return { ...q.data, employees, totals: { gross: sum("gross"), deductions: sum("deductions"), net: sum("net") } };
  }, [q.data, staffIds, staffId]);
  if (!month) return null;
  return (
    <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50/60 p-4" data-payroll-preview>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-ink-900">Preview before Submit · {monthLabel}</h3>
        <span className="text-xs text-slate-500">Nothing is saved until you click Submit</span>
      </div>
      {q.isLoading ? (
        <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Working out the salary…</p>
      ) : q.isError ? (
        <p className="text-sm text-rose-600">The preview could not be worked out. You can still Submit; reload to try the preview again.</p>
      ) : !data || data.employees.length === 0 ? (
        <p className="text-sm text-slate-500">No active employee to pay for this month.</p>
      ) : data.employees.length === 1 && data.employees[0] ? (
        <Breakdown e={data.employees[0]} rules={data.rules_active} />
      ) : (
        <div className="max-h-80 overflow-auto rounded-xl border border-slate-100 bg-white">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="sticky top-0 bg-slate-50">
              <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-3 py-2">Employee</th><th className="px-3 py-2 text-right">Gross</th><th className="px-3 py-2 text-right">Deductions</th><th className="px-3 py-2 text-right">Net Pay</th><th className="px-3 py-2">Already</th>
              </tr>
            </thead>
            <tbody>
              {data.employees.map((e) => (
                <tr key={e.staff_id} className="border-t border-slate-50" title={e.lines.map((l) => `${l.label} ${Math.round(Number(l.amount))}`).join(" · ")}>
                  <td className="px-3 py-2 text-ink-800">{e.name}{e.lop_days > 0 && <span className="ml-1 text-xs text-amber-700">· LOP {e.lop_days}d</span>}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{inr(e.gross)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-rose-600">−{inr(e.deductions)}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums text-ink-900">{inr(e.net)}</td>
                  <td className="px-3 py-2 text-xs text-slate-500">{e.existing ? (e.existing.status === "paid" ? "Paid" : "Generated") : "—"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="sticky bottom-0 bg-slate-50">
              <tr className="border-t border-slate-200 font-bold text-ink-900">
                <td className="px-3 py-2">{data.employees.length} employees</td>
                <td className="px-3 py-2 text-right tabular-nums">{inr(data.totals.gross)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-rose-600">−{inr(data.totals.deductions)}</td>
                <td className="px-3 py-2 text-right tabular-nums" data-preview-net>{inr(data.totals.net)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
