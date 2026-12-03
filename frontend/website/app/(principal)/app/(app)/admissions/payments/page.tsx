"use client";

import { useState } from "react";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api, type AdmissionPaymentKind } from "@skolar/api";
import { Download } from "lucide-react";
import { btnGhost, btnPrimary, downloadCsv, Failed, Field, fmtDay, fyStart, Heading, inp, Loading, money, Panel, Select, today } from "@principal/lib/ledger-ui";

/** Application Fees Payment (was "Admission Payments", sheet round 9, BUG-72): every form fee, registration fee and seat confirmation taken in a period, with totals. */

const KIND: Record<AdmissionPaymentKind, string> = { form: "Form fee", registration: "Registration", seat: "Seat confirmation", other: "Other" };
const METHOD: Record<string, string> = { cash: "Cash", upi: "UPI", card: "Card", bank: "Bank", cheque: "Cheque", online: "Online" };

export default function AdmissionPaymentsPage() {
  const [f, setF] = useState({ from: fyStart(), to: today(), kind: "" });
  const [shown, setShown] = useState(f);
  const q = useQuery({
    queryKey: ["admission-payments", "report", shown],
    queryFn: () => api.admissionPayments({ from: shown.from, to: shown.to, kind: (shown.kind || undefined) as AdmissionPaymentKind | undefined }),
  });
  const d = q.data;

  return (
    <div className="w-full space-y-5">
      <Heading title="Application Fees" />
      <Panel>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setShown(f);
          }}
        >
          <Field label="From">
            <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} className={inp} />
          </Field>
          <Field label="To">
            <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} className={inp} />
          </Field>
          <Field label="For">
            <Select value={f.kind} onChange={(v) => setF({ ...f, kind: v })} className="w-48">
              <option value="">Everything</option>
              {(Object.keys(KIND) as AdmissionPaymentKind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND[k]}
                </option>
              ))}
            </Select>
          </Field>
          <button type="submit" className={btnPrimary}>
            Show
          </button>
        </form>
      </Panel>
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">Collected</p>
              <p className="mt-1 text-xl font-bold text-ink-900">{money(d.total)}</p>
            </div>
            {(Object.keys(KIND) as AdmissionPaymentKind[]).map((k) => (
              <div key={k} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
                <p className="text-xs font-medium text-slate-500">{KIND[k]}</p>
                <p className="mt-1 text-xl font-bold text-ink-900">{money(d.by_kind[k] ?? 0)}</p>
              </div>
            ))}
          </div>
          <Panel
            title={`${d.items.length} receipt${d.items.length === 1 ? "" : "s"}`}
            action={
              d.items.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(`admission-payments-${shown.from}-to-${shown.to}`, ["Receipt", "Date", "Child", "Class", "For", "Mode", "Reference", "Paid by", "Amount", "Status"],
                      d.items.map((p) => [p.receipt_no, p.paid_on, p.applicant_name, p.class_applied, KIND[p.kind], METHOD[p.method] ?? p.method, p.reference, p.payer_name, p.amount, p.status]))
                  }
                  className={btnGhost}
                >
                  <Download className="h-4 w-4" /> Export
                </button>
              )
            }
          >
            {d.items.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">Nothing collected in this period.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-3">Receipt</th>
                      <th className="px-3 py-3">Date</th>
                      <th className="px-3 py-3">Child</th>
                      <th className="px-3 py-3">For</th>
                      <th className="px-3 py-3">Mode</th>
                      <th className="rounded-r-xl px-3 py-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {d.items.map((p) => (
                      <tr key={p.id} className={p.status === "cancelled" ? "text-slate-400" : ""}>
                        <td className="px-3 py-2.5">
                          <Link href={`/admissions/receipt/${p.id}`} className="font-mono text-xs text-brand-700 hover:underline">
                            {p.receipt_no}
                          </Link>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">{fmtDay(p.paid_on)}</td>
                        <td className="px-3 py-2.5">
                          <span className="font-medium text-ink-900">{p.applicant_name}</span>
                          {p.class_applied && <span className="block text-xs text-slate-400">{p.class_applied}</span>}
                        </td>
                        <td className="px-3 py-2.5">
                          {KIND[p.kind]}
                          {p.status === "cancelled" && <span className="block text-xs">Cancelled: {p.cancelled_reason}</span>}
                        </td>
                        <td className="px-3 py-2.5">
                          {METHOD[p.method] ?? p.method}
                          {p.reference && <span className="block text-xs text-slate-400">{p.reference}</span>}
                        </td>
                        <td className={`px-3 py-2.5 text-right tabular-nums ${p.status === "cancelled" ? "line-through" : "font-semibold"}`}>{money(p.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
