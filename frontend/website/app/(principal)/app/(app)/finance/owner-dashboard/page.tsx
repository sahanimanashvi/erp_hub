"use client";

import { Fragment, useState } from "react";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ChevronDown, ChevronRight, Info } from "lucide-react";
import { btnPrimary, Failed, Field, fmtDay, fyStart, Heading, inp, Loading, money, Panel, today } from "@principal/lib/ledger-ui";

/**
 * Owner Dashboard: the school as a business over a period. Cash flow month by month from the ledger; how fast fees
 * come in; each class's fees against its share of the costs (and, opened up, each student's); and what an admission
 * costs against what it brings in. Every figure says how it was worked out.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;
const pct = (n: number | null) => (n === null ? "—" : `${n}%`);

function Kpi({ label, value, note, tone = "text-ink-900" }: { label: string; value: string; note?: string; tone?: string }) {
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={`mt-1 text-xl font-bold tabular-nums ${tone}`}>{value}</p>
      {note && <p className="mt-0.5 text-[11px] text-slate-400">{note}</p>}
    </div>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-3 flex gap-2 text-xs text-slate-500">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

export default function OwnerDashboardPage() {
  const [f, setF] = useState({ from: fyStart(), to: today() });
  const [shown, setShown] = useState(f);
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["ledger", "owner", shown], queryFn: () => api.ownerDashboard(shown.from, shown.to) });
  const studentsQ = useQuery({
    queryKey: ["ledger", "owner-class", open, shown],
    queryFn: () => api.ownerClassStudents(open!, shown.from, shown.to),
    enabled: !!open,
  });
  const d = q.data;
  const peak = d ? Math.max(1, ...d.cash_flow.months.map((m) => Math.max(m.money_in, m.money_out))) : 1;

  return (
    <div className="w-full space-y-5">
      <Heading title="Management Dashboard" />
      <Panel>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setShown(f);
            setOpen(null);
          }}
        >
          <Field label="From">
            <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} className={inp} />
          </Field>
          <Field label="To">
            <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} className={inp} />
          </Field>
          <button type="submit" className={btnPrimary}>
            Show
          </button>
        </form>
      </Panel>

      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
            <Kpi label="Cash and bank now" value={money(d.cash_flow.closing)} tone={d.cash_flow.closing < 0 ? "text-rose-600" : "text-ink-900"} note={`${d.cash_flow.accounts} cash / bank accounts`} />
            <Kpi label="Money in" value={money(d.cash_flow.money_in)} tone="text-emerald-700" note={`${fmtDay(d.from)} to ${fmtDay(d.to)}`} />
            <Kpi label="Money out" value={money(d.cash_flow.money_out)} tone="text-rose-700" />
            <Kpi label="Fees collected" value={pct(d.collections.collection_rate)} note={`${money(d.collections.collected)} of ${money(d.collections.billed)}`} />
            <Kpi label="Fees overdue" value={money(d.collections.overdue)} tone={d.collections.overdue ? "text-amber-600" : "text-ink-900"} note="past the due date, unpaid" />
            <Kpi label="Days to pay, on average" value={d.collections.avg_days_to_pay === null ? "—" : String(d.collections.avg_days_to_pay)} note={d.collections.paid_on_time_pct === null ? "no payment records yet" : `${d.collections.paid_on_time_pct}% paid by the due date`} />
          </div>

          <Panel title="Cash flow by month">
            {d.cash_flow.months.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">No money moved through cash or bank in this period.</p>
            ) : (
              <div className="overflow-x-auto">
                <div className="flex min-w-[560px] items-end gap-4 border-b border-slate-100 pb-2" style={{ height: 200 }}>
                  {d.cash_flow.months.map((m) => (
                    <div key={m.month} className="flex flex-1 flex-col items-center gap-1">
                      <div className="flex h-[160px] w-full items-end justify-center gap-1">
                        <div title={`In ${money(m.money_in)}`} className="w-1/3 max-w-8 rounded-t bg-emerald-500" style={{ height: `${(m.money_in / peak) * 100}%` }} />
                        <div title={`Out ${money(m.money_out)}`} className="w-1/3 max-w-8 rounded-t bg-rose-400" style={{ height: `${(m.money_out / peak) * 100}%` }} />
                      </div>
                      <span className="text-[11px] text-slate-500">{monthLabel(m.month)}</span>
                    </div>
                  ))}
                </div>
                <table className="mt-3 w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="text-left text-xs font-semibold text-slate-500">
                      <th className="py-2">Month</th>
                      <th className="py-2 text-right">In</th>
                      <th className="py-2 text-right">Out</th>
                      <th className="py-2 text-right">Net</th>
                      <th className="py-2 text-right">Cash and bank at month end</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {d.cash_flow.months.map((m) => (
                      <tr key={m.month}>
                        <td className="py-2 text-ink-800">{monthLabel(m.month)}</td>
                        <td className="py-2 text-right tabular-nums text-emerald-700">{money(m.money_in)}</td>
                        <td className="py-2 text-right tabular-nums text-rose-700">{money(m.money_out)}</td>
                        <td className={`py-2 text-right font-semibold tabular-nums ${m.net < 0 ? "text-rose-600" : "text-emerald-700"}`}>{money(m.net)}</td>
                        <td className="py-2 text-right tabular-nums">{money(m.closing)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Note>
              From the ledger: money into and out of cash and bank accounts (transfers between them are left out), starting from {money(d.cash_flow.opening)} on {fmtDay(d.from)}.
              {d.collections.collected > 0 && d.collections.payments_counted === 0 &&
                " The fees marked paid on invoices in this period have no payment records, so they are not in the cash flow; fees collected through Fees > Collect Fee are."}
            </Note>
          </Panel>

          <Panel title="Class margin">
            {d.classes.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">No active students in a class yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="w-8 rounded-l-xl px-3 py-3" />
                      <th className="px-3 py-3">Class</th>
                      <th className="px-3 py-3 text-right">Students</th>
                      <th className="px-3 py-3 text-right">Fees billed</th>
                      <th className="px-3 py-3 text-right">Fees collected</th>
                      <th className="px-3 py-3 text-right">Collected per student</th>
                      <th className="px-3 py-3 text-right">Share of costs</th>
                      <th className="rounded-r-xl px-3 py-3 text-right">Margin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {d.classes.map((c) => (
                      <Fragment key={c.class_id}>
                        <tr className="hover:bg-slate-50/60">
                          <td className="px-3 py-2.5">
                            <button type="button" onClick={() => setOpen(open === c.class_id ? null : c.class_id)} aria-expanded={open === c.class_id} aria-label={`Students of ${c.class_name}`} className="rounded p-0.5 text-slate-400 hover:bg-slate-100">
                              {open === c.class_id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                            </button>
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-ink-900">{c.class_name}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{c.students}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{money(c.billed)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{money(c.collected)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{c.fee_per_student === null ? "—" : money(c.fee_per_student)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-slate-500">{money(c.cost_share)}</td>
                          <td className={`px-3 py-2.5 text-right font-semibold tabular-nums ${c.margin < 0 ? "text-rose-600" : "text-emerald-700"}`}>{money(c.margin)}</td>
                        </tr>
                        {open === c.class_id && (
                          <tr className="bg-slate-50/50">
                            <td />
                            <td colSpan={7} className="px-3 pb-3">
                              {studentsQ.isLoading ? (
                                <Loading />
                              ) : studentsQ.data ? (
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="text-left text-slate-400">
                                      <th className="py-1.5 font-medium">Student</th>
                                      <th className="py-1.5 text-right font-medium">Billed</th>
                                      <th className="py-1.5 text-right font-medium">Paid</th>
                                      <th className="py-1.5 text-right font-medium">Outstanding</th>
                                      <th className="py-1.5 text-right font-medium">Margin (paid less {money(studentsQ.data.cost_per_student)})</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {studentsQ.data.students.map((s) => (
                                      <tr key={s.id}>
                                        <td className="py-1">
                                          <Link href={`/students/${s.id}`} className="text-ink-800 hover:text-brand-700">
                                            {s.name}
                                          </Link>
                                          {s.admission_no && <span className="ml-2 text-slate-400">{s.admission_no}</span>}
                                        </td>
                                        <td className="py-1 text-right tabular-nums">{money(s.billed)}</td>
                                        <td className="py-1 text-right tabular-nums">{money(s.paid)}</td>
                                        <td className={`py-1 text-right tabular-nums ${s.outstanding > 0 ? "text-amber-600" : ""}`}>{money(s.outstanding)}</td>
                                        <td className={`py-1 text-right font-semibold tabular-nums ${s.margin < 0 ? "text-rose-600" : "text-emerald-700"}`}>{money(s.margin)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              ) : null}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Note>
              Costs are the period&apos;s expenditure in the ledger ({money(d.expenditure)}) shared equally over the {d.active_students} active students in a class
              {d.per_student_cost !== null && `, ${money(d.per_student_cost)} each`}. Margin is fees collected less that share. Open a class to see each student.
            </Note>
          </Panel>

          <Panel title="Admissions: cost against value">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Kpi label="Enquiries" value={String(d.admissions.enquiries)} note={`${d.admissions.converted} went on to apply`} />
              <Kpi label="Became students" value={String(d.admissions.enrolled)} note={`${pct(d.admissions.conversion_rate)} of enquiries`} />
              <Kpi label="Spent on admissions marketing" value={money(d.admissions.marketing_spend)} note={d.admissions.cost_per_admission === null ? "cost per admission: —" : `${money(d.admissions.cost_per_admission)} per admission`} />
              <Kpi
                label="A year's fees per student"
                value={d.admissions.value_per_admission === null ? "—" : money(d.admissions.value_per_admission)}
                note={d.admissions.value_to_cost === null ? "value to cost: —" : `${d.admissions.value_to_cost}× what an admission costs`}
              />
            </div>
            <Note>
              {d.admissions.marketing_spend === 0
                ? "No admissions marketing spending is recorded in this period. Record it as a payment to Advertising & Admission Marketing (or any expense account named for advertising, marketing or admissions) to see what each admission costs."
                : "Marketing spending is what was paid to Advertising & Admission Marketing and other expense accounts named for advertising, marketing or admissions."}{" "}
              A year&apos;s fees is the last twelve months&apos; fees billed, per active student.
            </Note>
          </Panel>
        </>
      )}
    </div>
  );
}
