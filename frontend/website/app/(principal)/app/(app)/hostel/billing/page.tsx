"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import Link from "@principal/link";
import { btnPrimary, errText, Failed, Field, fmtDay, Heading, inp, Loading, money, Panel } from "@principal/lib/ledger-ui";

/**
 * Hostel Fees: each month, every hostel student is billed the monthly fee set on their bed, for the days they lived
 * in (or the whole month). The bills are ordinary fee invoices, so they appear on the student's fees and are paid
 * at the fee counter; a student already billed for the month is never billed again.
 */

/** An invoice's payment status, as the fee counter shows it (sheet round 11, BUG-134 step 12). */
const PAY_STATUS: Record<string, { label: string; tone: string }> = {
  paid: { label: "Paid", tone: "text-emerald-700" },
  partial: { label: "Part paid", tone: "text-amber-700" },
  pending: { label: "Due", tone: "text-slate-600" },
  overdue: { label: "Overdue", tone: "text-rose-700" },
  refunded: { label: "Refunded", tone: "text-slate-500" },
  partially_refunded: { label: "Part refunded", tone: "text-slate-500" },
};
const payLabel = (s?: string | null) => (s ? PAY_STATUS[s] ?? { label: s, tone: "text-slate-600" } : null);

const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

export default function HostelBillingPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [month, setMonth] = useState(thisMonth());
  const [prorate, setProrate] = useState(true);
  const [due, setDue] = useState("");
  const q = useQuery({ queryKey: ["hostel-billing", month, prorate], queryFn: () => api.hostelBillingPreview(month, prorate), enabled: /^\d{4}-\d{2}$/.test(month) });
  const raise = useMutation({
    mutationFn: () => api.raiseHostelBills({ month, prorate, due_date: due || null }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["hostel-billing"] });
      notify(`${r.invoices.length} hostel fee invoices raised, ${money(r.total)} in all`);
    },
    onError: (e) => notify(errText(e, "Could not raise the bills")),
  });
  const d = q.data;

  return (
    <div className="w-full space-y-5">
      <Heading title="Hostel Fees" />
      <Panel>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Month">
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className={inp} />
          </Field>
          <Field label="Due date" hint="Blank: the 10th, or a week from today if later.">
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={inp} />
          </Field>
          <label className="flex items-center gap-2 self-end pb-3 text-sm text-ink-800">
            <input type="checkbox" checked={prorate} onChange={(e) => setProrate(e.target.checked)} /> Charge only for the days lived in
          </label>
        </div>
      </Panel>
      {d && (
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            ["To bill", `${d.to_bill} students`],
            ["Amount", money(d.total)],
            ["Already billed", `${d.already_billed} students`],
          ].map(([k, v]) => (
            <div key={k} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">{k}</p>
              <p className="mt-1 text-xl font-bold text-ink-900">{v}</p>
            </div>
          ))}
        </div>
      )}
      <Panel
        title="Students in the hostel this month"
        action={<button type="button" disabled={!d?.to_bill || raise.isPending} onClick={() => raise.mutate()} className={btnPrimary}>Raise {d?.to_bill || ""} invoices</button>}
      >
        {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : !d?.rows.length ? (
          <p className="py-8 text-center text-sm text-slate-500">Nobody lived in the hostel this month.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Student</th>
                  <th className="px-3 py-3">Room</th>
                  <th className="px-3 py-3">Meal plan</th>
                  <th className="px-3 py-3 text-right">Monthly fee (room + mess)</th>
                  <th className="px-3 py-3 text-right">Days</th>
                  <th className="px-3 py-3 text-right">Bill</th>
                  <th className="rounded-r-xl px-3 py-3">Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {d.rows.map((r) => (
                  <tr key={r.student_id}>
                    <td className="px-3 py-2.5">
                      <span className="font-medium text-ink-900">{r.name}</span>
                      <span className="block text-xs text-slate-400">{r.admission_no}</span>
                    </td>
                    <td className="px-3 py-2.5">{r.room}</td>
                    <td className="px-3 py-2.5">{r.meal_plan || "—"}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {money(r.monthly_fee)}
                      {/* The fee's parts (sheet round 11, BUG-133); a stay given before they were kept apart shows the total only. */}
                      {r.room_fee != null && <span className="block text-xs text-slate-400">room {money(r.room_fee)} + mess {money(r.mess_fee ?? 0)}</span>}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.days} / {r.days_in_month}</td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums" data-testid="bill-amount">
                      {money(r.amount)}
                      {(r.lines?.length ?? 0) > 1 && <span className="block text-xs font-normal text-slate-400">{r.lines!.map((l) => `${l.label} ${money(l.amount)}`).join(" + ")}</span>}
                    </td>
                    <td className="px-3 py-2.5 text-xs">
                      {r.invoice_no ? <span className="font-mono font-semibold text-emerald-700">{r.invoice_no}</span> : r.amount > 0 ? <span className="text-slate-400">Not yet billed</span> : <span className="text-amber-700">No fee set on the bed</span>}
                      {r.invoice_status && <span className={`block font-medium ${payLabel(r.invoice_status)!.tone}`}>{payLabel(r.invoice_status)!.label}{r.balance ? `, ${money(r.balance)} owing` : ""}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <DuesPanel />
      <Toast message={toast} />
    </div>
  );
}

/**
 * Fee due and payment tracking (sheet round 11, BUG-134 steps 11-12): every hostel bill, what has been paid on it
 * and what is owed. The money is collected, and its receipt printed, at Fee Payment like any other fee.
 */
function DuesPanel() {
  const [view, setView] = useState<"due" | "overdue" | "paid" | "all">("due");
  const q = useQuery({ queryKey: ["hostel-billing", "dues", view], queryFn: () => api.hostelDues(view) });
  const t = q.data?.totals;
  return (
    <Panel
      title="Hostel fee dues and payments"
      action={
        <select value={view} onChange={(e) => setView(e.target.value as typeof view)} className={`${inp} w-48`} aria-label="Show" data-testid="dues-view">
          <option value="due">Still owing</option>
          <option value="overdue">Overdue</option>
          <option value="paid">Paid</option>
          <option value="all">All hostel bills</option>
        </select>
      }
    >
      {t && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="dues-totals">
          {[
            ["Billed", money(t.billed)],
            ["Collected", money(t.collected)],
            ["Owing", `${money(t.due)} · ${t.students_owing} student${t.students_owing === 1 ? "" : "s"}`],
            ["Overdue", money(t.overdue)],
          ].map(([k, v]) => (
            <div key={k} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">{k}</p>
              <p className="mt-1 text-lg font-bold text-ink-900">{v}</p>
            </div>
          ))}
        </div>
      )}
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : !q.data?.items.length ? (
        <p className="py-8 text-center text-sm text-slate-500">{view === "paid" ? "No hostel bill is fully paid yet." : view === "all" ? "No hostel bills raised yet." : "Nothing owing."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm" data-testid="dues-table">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                <th className="rounded-l-xl px-3 py-3">Student</th>
                <th className="px-3 py-3">Invoice</th>
                <th className="px-3 py-3">Month</th>
                <th className="px-3 py-3">Due date</th>
                <th className="px-3 py-3 text-right">Bill</th>
                <th className="px-3 py-3 text-right">Paid</th>
                <th className="px-3 py-3 text-right">Owing</th>
                <th className="px-3 py-3">Status</th>
                <th className="rounded-r-xl px-3 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {q.data.items.map((i) => (
                <tr key={i.invoice_id}>
                  <td className="px-3 py-2.5 font-medium text-ink-900">{i.name ?? "—"}</td>
                  <td className="px-3 py-2.5 font-mono text-xs">{i.invoice_no ?? "—"}</td>
                  <td className="px-3 py-2.5">{i.month}</td>
                  <td className="px-3 py-2.5">{fmtDay(i.due_date)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{money(i.amount)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{money(i.paid)}</td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{money(i.balance)}</td>
                  <td className={`px-3 py-2.5 text-xs font-medium ${payLabel(i.status)?.tone ?? ""}`}>{payLabel(i.status)?.label}</td>
                  <td className="px-3 py-2.5 text-right text-sm">
                    <span className="inline-flex gap-3">
                      {i.balance > 0 && <Link href="/payments/student-fee" className="font-semibold text-brand-600 hover:text-brand-700">Collect</Link>}
                      <Link href={`/fees/invoice/${i.invoice_id}`} className="font-semibold text-brand-600 hover:text-brand-700">{i.paid > 0 ? "Invoice & receipts" : "Invoice"}</Link>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
