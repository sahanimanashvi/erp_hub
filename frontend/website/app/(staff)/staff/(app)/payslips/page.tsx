"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Wallet, TrendingUp, TrendingDown, IndianRupee, CheckCircle2, Clock, X, Printer, FileText, FileDown, FileSpreadsheet } from "lucide-react";
import { api, type Payslip } from "@skolar/api";
import { Card, PageHeader, Spinner, EmptyState, ErrorState, Badge } from "@staff/components/ui";
import { useAuth } from "@staff/lib/auth";
import { downloadPdf, downloadXlsx, type Cell, type PdfLine } from "@staff/lib/exports";

const inr = (n: number) => "₹" + Math.round(Number(n ?? 0)).toLocaleString("en-IN");
function monthLabel(m: string): string {
  const [y, mm] = m.split("-");
  const d = new Date(Number(y), Number(mm) - 1, 1);
  return d.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}
const tone = (s: string): "green" | "amber" | "slate" => (s === "paid" ? "green" : s === "pending" ? "amber" : "slate");

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

/**
 * Every month to show a status for (sheet round 9, BUG-122): each month of the
 * current financial year (April on) up to this one, not before joining, plus
 * any other month that has a payslip. Only months with a payslip were listed,
 * so a teacher saw September paid and November pending and nothing about the
 * rest. Newest first.
 */
function payMonths(slipMonths: string[], joiningDate: unknown, today = new Date()): string[] {
  const months = new Set(slipMonths);
  const fyStart = new Date(today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1, 3, 1);
  const join = typeof joiningDate === "string" && /^\d{4}-\d{2}/.test(joiningDate) ? joiningDate.slice(0, 7) : "";
  for (let d = new Date(today.getFullYear(), today.getMonth(), 1); d >= fyStart; d = new Date(d.getFullYear(), d.getMonth() - 1, 1)) {
    const m = monthKey(d);
    if (join && m < join) break;
    months.add(m);
  }
  return Array.from(months).sort().reverse();
}

type MyLoan = Awaited<ReturnType<typeof api.myStaffLoans>>[number];
const LOAN_TONE: Record<string, "green" | "amber" | "slate"> = { approved: "green", pending: "amber", closed: "slate", rejected: "slate" };
const LOAN_LABEL: Record<string, string> = { approved: "Approved", pending: "Waiting for approval", closed: "Closed", rejected: "Not approved" };

/*  Downloads (Teacher TEST 2 BUG-017). A payslip could only be viewed and
 *  printed, so a teacher asked for one by a bank or for a loan had to print it
 *  to paper. Each slip now saves as a PDF or an Excel workbook, and the history
 *  as a whole as either — the same figures the screen shows, from the same
 *  /payslips/mine answer. There is no server-side payslip PDF for staff: the
 *  principal's Print Payslip prints from the browser too.  */

/** "payslip-2026-10" — a file name that says which month it is. */
const slipFile = (s: Payslip, ext: string) => `payslip-${s.month}.${ext}`;

/** Rupees for a file: whole numbers like the screen, "Rs." because the PDF font has no rupee sign. */
const amount = (n: number | null | undefined) => Math.round(Number(n ?? 0));

/** Earnings and deductions as the payroll run made them, or the three totals when it kept no lines. */
function slipItems(s: Payslip): Array<{ label: string; kind: "earning" | "deduction"; amount: number }> {
  if (s.lines?.length) return s.lines.map((l) => ({ label: l.label, kind: l.kind, amount: amount(l.amount) }));
  return [
    { label: "Basic", kind: "earning", amount: amount(s.basic) },
    { label: "Allowances", kind: "earning", amount: amount(s.allowances) },
    { label: "Deductions", kind: "deduction", amount: amount(s.deductions) },
  ];
}

function slipRows(s: Payslip, name: string, school: string): Cell[][] {
  const items = slipItems(s);
  const rows: Cell[][] = [
    [school],
    [`Payslip · ${monthLabel(s.month)}`],
    ["Employee", name],
    ["Status", s.status],
  ];
  if (s.paid_days != null) rows.push(["Days paid", s.working_days != null ? `${s.paid_days} of ${s.working_days}` : s.paid_days]);
  rows.push([], ["Earnings", "Amount (Rs.)"]);
  for (const i of items.filter((x) => x.kind === "earning")) rows.push([i.label, i.amount]);
  rows.push(["Gross", amount(Number(s.basic) + Number(s.allowances))], [], ["Deductions", "Amount (Rs.)"]);
  for (const i of items.filter((x) => x.kind === "deduction")) rows.push([i.label, i.amount]);
  rows.push(["Total deductions", amount(s.deductions)], [], ["Net pay", amount(s.net)]);
  return rows;
}

function slipPdf(s: Payslip, name: string, school: string) {
  const rs = (n: number) => `Rs. ${n.toLocaleString("en-IN")}`;
  const items = slipItems(s);
  const lines: PdfLine[] = [
    { text: school, size: 16, bold: true, gap: 6 },
    { text: `Payslip - ${monthLabel(s.month)}`, size: 12, bold: true, gap: 12 },
    { text: `Employee: ${name}` },
    { text: `Status: ${s.status}`, gap: s.paid_days != null ? 4 : 12 },
  ];
  if (s.paid_days != null) lines.push({ text: `Days paid: ${s.paid_days}${s.working_days != null ? ` of ${s.working_days}` : ""}`, gap: 12 });
  lines.push({ text: "Earnings", bold: true, gap: 6 });
  for (const i of items.filter((x) => x.kind === "earning")) lines.push({ text: `${i.label}: ${rs(i.amount)}` });
  lines.push({ text: `Gross: ${rs(amount(Number(s.basic) + Number(s.allowances)))}`, bold: true, gap: 12 });
  lines.push({ text: "Deductions", bold: true, gap: 6 });
  for (const i of items.filter((x) => x.kind === "deduction")) lines.push({ text: `${i.label}: ${rs(i.amount)}` });
  lines.push({ text: `Total deductions: ${rs(amount(s.deductions))}`, bold: true, gap: 12 });
  lines.push({ text: `Net pay: ${rs(amount(s.net))}`, size: 13, bold: true });
  downloadPdf(slipFile(s, "pdf"), lines);
}

const HISTORY_HEAD = ["Month", "Basic (Rs.)", "Allowances (Rs.)", "Deductions (Rs.)", "Net pay (Rs.)", "Status"];
const historyRow = (s: Payslip): Cell[] =>
  [monthLabel(s.month), amount(s.basic), amount(s.allowances), amount(s.deductions), amount(s.net), s.status];

function historyPdf(slips: Payslip[], name: string, school: string) {
  const rs = (n: Cell) => `Rs. ${Number(n).toLocaleString("en-IN")}`;
  const lines: PdfLine[] = [
    { text: school, size: 16, bold: true, gap: 6 },
    { text: `Payslip history - ${name}`, size: 12, bold: true, gap: 12 },
  ];
  for (const s of slips) {
    const [m, b, a, d, n, st] = historyRow(s);
    lines.push({ text: `${m}  (${st})`, bold: true, gap: 2 });
    lines.push({ text: `Basic ${rs(b)}   Allowances ${rs(a)}   Deductions ${rs(d)}   Net ${rs(n)}`, gap: 10 });
  }
  downloadPdf("payslip-history.pdf", lines);
}

export default function PayslipsPage() {
  const { user, activeSchool } = useAuth();
  const [view, setView] = useState<Payslip | null>(null);

  const q = useQuery({ queryKey: ["my-payslips"], queryFn: () => api.myPayslips() });
  const slips = useMemo(() => q.data ?? [], [q.data]);
  // Joining date, so months before it are not listed as "not generated".
  const meQ = useQuery({ queryKey: ["my-staff-record"], queryFn: () => api.myStaffRecord(), retry: false });
  const joining = ((meQ.data?.profile ?? {}) as Record<string, unknown>).joiningDate;
  const months = useMemo(() => payMonths(slips.map((s) => s.month), joining), [slips, joining]);
  const byMonth = useMemo(() => new Map(slips.map((s) => [s.month, s])), [slips]);
  // Salary loans recorded for this employee, and what is left to repay (BUG-125).
  const loansQ = useQuery({ queryKey: ["my-staff-loans"], queryFn: () => api.myStaffLoans() });
  const loans: MyLoan[] = loansQ.data ?? [];

  const latest = slips[0] ?? null;
  const paidTotal = slips.filter((s) => s.status === "paid").reduce((a, s) => a + Number(s.net), 0);

  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState message="Could not load your payslips." />;

  const kpis = latest
    ? [
        { label: "Latest Net Pay", value: inr(latest.net), sub: monthLabel(latest.month), icon: <Wallet className="h-6 w-6" />, tile: "bg-brand-50 text-brand-600" },
        { label: "Earnings", value: inr(Number(latest.basic) + Number(latest.allowances)), sub: "Basic + allowances", icon: <TrendingUp className="h-6 w-6" />, tile: "bg-emerald-50 text-emerald-600" },
        { label: "Deductions", value: inr(latest.deductions), sub: "This month", icon: <TrendingDown className="h-6 w-6" />, tile: "bg-rose-50 text-rose-600" },
        { label: "Paid to date", value: inr(paidTotal), sub: `${slips.length} payslip(s)`, icon: <IndianRupee className="h-6 w-6" />, tile: "bg-brand-50 text-brand-600" },
      ]
    : [];

  return (
    <>
      {/* Printing an open payslip prints the payslip, not the page under it. */}
      <div className={view ? "print:hidden" : undefined}>
      <PageHeader title="My Salary" subtitle="Your monthly salary breakdown, issued by the school's payroll runs." />

      {slips.length === 0 ? (
        <Card>
          <EmptyState title="No payslips yet" hint="Your payslips will appear here after the school runs payroll for a month." />
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {kpis.map((k) => (
              <Card key={k.label} className="flex items-center gap-4">
                <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${k.tile}`}>{k.icon}</span>
                <div>
                  <p className="text-xs text-slate-500">{k.label}</p>
                  <p className="mt-0.5 text-lg font-bold text-ink-900">{k.value}</p>
                  <p className="text-[11px] text-slate-400">{k.sub}</p>
                </div>
              </Card>
            ))}
          </div>

          <Card className="mt-6 p-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
              <h2 className="font-semibold text-ink-900">Payslip History</h2>
              <div className="flex gap-2">
                <button onClick={() => historyPdf(slips, user?.full_name ?? "Staff", activeSchool?.school_name ?? "School")} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><FileDown className="h-4 w-4" /> Export PDF</button>
                <button onClick={() => downloadXlsx("payslip-history.xlsx", [HISTORY_HEAD, ...slips.map(historyRow)], "Payslips")} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><FileSpreadsheet className="h-4 w-4" /> Export Excel</button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="px-5 py-3 font-semibold">Month</th>
                    <th className="px-3 py-3 font-semibold">Basic</th>
                    <th className="px-3 py-3 font-semibold">Allowances</th>
                    <th className="px-3 py-3 font-semibold">Deductions</th>
                    <th className="px-3 py-3 font-semibold">Net Pay</th>
                    <th className="px-3 py-3 font-semibold">Status</th>
                    <th className="px-5 py-3"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {months.map((m) => {
                    const s = byMonth.get(m);
                    if (!s) {
                      return (
                        <tr key={m} className="text-slate-400" data-month={m}>
                          <td className="px-5 py-3 font-semibold text-ink-800">{monthLabel(m)}</td>
                          <td className="px-3 py-3">—</td>
                          <td className="px-3 py-3">—</td>
                          <td className="px-3 py-3">—</td>
                          <td className="px-3 py-3">—</td>
                          <td className="px-3 py-3"><Badge tone="slate">not generated</Badge></td>
                          <td className="px-5 py-3" />
                        </tr>
                      );
                    }
                    return (
                      <tr key={s.id} className="hover:bg-slate-50/50" data-month={m}>
                        <td className="px-5 py-3 font-semibold text-ink-800">{monthLabel(s.month)}</td>
                        <td className="px-3 py-3 text-ink-700">{inr(s.basic)}</td>
                        <td className="px-3 py-3 text-emerald-600">+{inr(s.allowances)}</td>
                        <td className="px-3 py-3 text-rose-600">−{inr(s.deductions)}</td>
                        <td className="px-3 py-3 font-bold text-ink-900">{inr(s.net)}</td>
                        <td className="px-3 py-3"><Badge tone={tone(s.status)}>{s.status}</Badge></td>
                        <td className="px-5 py-3 text-right">
                          <button onClick={() => setView(s)} className="inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:text-brand-700"><FileText className="h-4 w-4" /> View</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
              Paid: the salary has been released. Pending: the salary is worked out and not released yet. Not generated: the school has not created that month&apos;s salary yet.
            </p>
          </Card>
        </>
      )}

      <div id="loans" className="scroll-mt-24" />
      <Card className="mt-6 p-0">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="font-semibold text-ink-900">My Salary Loans</h2>
          <p className="text-xs text-slate-500">Loans the school has recorded for you, and what is left to repay from your salary.</p>
        </div>
        {loansQ.isLoading ? (
          <p className="px-5 py-4 text-sm text-slate-500">Loading…</p>
        ) : loansQ.isError ? (
          <p className="px-5 py-4 text-sm text-rose-600">Your salary loans could not be loaded.</p>
        ) : loans.length === 0 ? (
          <p className="px-5 py-4 text-sm text-slate-500">No salary loan on record.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm" data-my-loans>
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-5 py-3 font-semibold">Requested</th>
                  <th className="px-3 py-3 font-semibold">Amount</th>
                  <th className="px-3 py-3 font-semibold">Repayment</th>
                  <th className="px-3 py-3 font-semibold">Left to repay</th>
                  <th className="px-3 py-3 font-semibold">Reason</th>
                  <th className="px-5 py-3 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loans.map((l) => (
                  <tr key={l.id}>
                    <td className="px-5 py-3 text-ink-700">{l.requested_at ? new Date(l.requested_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—"}</td>
                    <td className="px-3 py-3 font-semibold text-ink-900">{inr(l.amount)}</td>
                    <td className="px-3 py-3 text-ink-700">{inr(l.monthly_emi)} × {l.installments}</td>
                    <td className="px-3 py-3 text-ink-700">{l.outstanding == null ? "—" : inr(l.outstanding)}</td>
                    <td className="px-3 py-3 text-ink-700">{l.reason || "—"}</td>
                    <td className="px-5 py-3">
                      <Badge tone={LOAN_TONE[l.status] ?? "slate"}>{LOAN_LABEL[l.status] ?? l.status}</Badge>
                      {l.approved_at && l.status !== "pending" && l.status !== "rejected" && (
                        <span className="ml-2 text-xs text-slate-400">on {new Date(l.approved_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      </div>
      {view && (
        <PayslipModal slip={view} name={user?.full_name ?? "Staff"} school={activeSchool?.school_name ?? "School"} onClose={() => setView(null)} />
      )}
    </>
  );
}

function PayslipModal({ slip, name, school, onClose }: { slip: Payslip; name: string; school: string; onClose: () => void }) {
  const earnings = Number(slip.basic) + Number(slip.allowances);
  const paid = slip.status === "paid";
  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/50 print:static print:bg-white" onClick={onClose}>
      <div className="h-full w-full overflow-y-auto bg-white shadow-xl print:shadow-none" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between border-b border-slate-100 bg-slate-50 px-6 py-4">
          <div>
            <p className="text-xs uppercase tracking-wide text-slate-400">Payslip · {monthLabel(slip.month)}</p>
            <h3 className="text-lg font-bold text-ink-900">{school}</h3>
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-200 hover:text-slate-700 print:hidden"><X className="h-5 w-5" /></button>
        </div>
        <div className="px-6 py-5">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <p className="text-sm font-semibold text-ink-800">{name}</p>
              <p className="text-xs text-slate-400">Employee</p>
            </div>
            <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${paid ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
              {paid ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />} {slip.status}
            </span>
          </div>

          <div className="space-y-1.5 text-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Earnings</p>
            <Row k="Basic" v={inr(slip.basic)} />
            <Row k="Allowances" v={inr(slip.allowances)} />
            <div className="!mt-2 flex justify-between border-t border-slate-100 pt-2 font-semibold text-ink-800"><span>Gross</span><span>{inr(earnings)}</span></div>
            <p className="!mt-4 text-xs font-semibold uppercase tracking-wide text-slate-400">Deductions</p>
            <Row k="Deductions (PF, tax…)" v={`−${inr(slip.deductions)}`} rose />
          </div>

          <div className="mt-4 flex items-center justify-between rounded-xl bg-brand-50 px-4 py-3">
            <span className="text-sm font-semibold text-brand-700">Net Pay</span>
            <span className="text-xl font-bold text-brand-700">{inr(slip.net)}</span>
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-6 py-3 print:hidden">
          <button onClick={() => slipPdf(slip, name, school)} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><FileDown className="h-4 w-4" /> Download PDF</button>
          <button onClick={() => downloadXlsx(slipFile(slip, "xlsx"), slipRows(slip, name, school), "Payslip")} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><FileSpreadsheet className="h-4 w-4" /> Excel</button>
          <button onClick={() => window.print()} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Printer className="h-4 w-4" /> Print</button>
          <button onClick={onClose} className="inline-flex h-10 items-center rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white transition hover:bg-slate-800">Done</button>
        </div>
      </div>
    </div>
  );
}

function Row({ k, v, rose }: { k: string; v: string; rose?: boolean }) {
  return (
    <div className="flex justify-between">
      <span className="text-slate-500">{k}</span>
      <span className={rose ? "font-medium text-rose-600" : "font-medium text-ink-800"}>{v}</span>
    </div>
  );
}
