"use client";

import { useState } from "react";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { CheckCircle2, Download, Printer, TriangleAlert } from "lucide-react";
import { btnGhost, btnPrimary, downloadCsv, Failed, Field, fmtDay, Heading, inp, Loading, money, Panel, today, TYPE_LABEL } from "@principal/lib/ledger-ui";

/** Trial Balance: every account's closing balance on a date, debits against credits, which must agree. */
export default function TrialBalancePage() {
  const [asOf, setAsOf] = useState(today());
  const [shown, setShown] = useState(today());
  const q = useQuery({ queryKey: ["ledger", "trial-balance", shown], queryFn: () => api.trialBalance(shown) });
  const t = q.data;

  return (
    <div className="w-full space-y-5">
      <Heading title="Trial Balance" />
      <Panel>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setShown(asOf);
          }}
        >
          <Field label="As on">
            <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className={inp} />
          </Field>
          <button type="submit" className={btnPrimary}>
            Show
          </button>
        </form>
      </Panel>
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : t && (
        <Panel
          title={`As on ${fmtDay(t.as_of)}`}
          action={
            <div className="flex gap-2 print:hidden">
              <button type="button" onClick={() => window.print()} className={btnGhost}>
                <Printer className="h-4 w-4" /> Print
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadCsv(`trial-balance-${t.as_of}`, ["Code", "Account", "Type", "Debit", "Credit"], [
                    ...t.rows.map((r) => [r.code, r.name, TYPE_LABEL[r.acc_type], r.closing_debit || "", r.closing_credit || ""]),
                    ["", "Total", "", t.total_debit, t.total_credit],
                  ])
                }
                className={btnGhost}
              >
                <Download className="h-4 w-4" /> Export
              </button>
            </div>
          }
        >
          <p className={`mb-4 flex items-center gap-2 rounded-xl px-3 py-2 text-sm ${t.balanced ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
            {t.balanced ? <CheckCircle2 className="h-4 w-4" /> : <TriangleAlert className="h-4 w-4" />}
            {t.balanced ? "The books balance." : `The books are out by ${money(Math.abs(t.total_debit - t.total_credit))}.`}
            {t.opening_difference !== 0 && ` Opening balances differ by ${money(Math.abs(t.opening_difference))}, carried in Opening Balance Difference.`}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Code</th>
                  <th className="px-3 py-3">Account</th>
                  <th className="px-3 py-3">Type</th>
                  <th className="px-3 py-3 text-right">Debit</th>
                  <th className="rounded-r-xl px-3 py-3 text-right">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {t.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2.5 font-mono text-xs text-slate-500">{r.code}</td>
                    <td className="px-3 py-2.5">
                      <Link href={`/finance/ledger?account=${r.id}`} className="font-medium text-ink-900 hover:text-brand-700">
                        {r.name}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 text-slate-500">{TYPE_LABEL[r.acc_type]}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.closing_debit ? money(r.closing_debit) : ""}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.closing_credit ? money(r.closing_credit) : ""}</td>
                  </tr>
                ))}
                {t.rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                      No balances yet.
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-200 font-bold text-ink-900">
                  <td colSpan={3} className="px-3 py-3 text-right">Total</td>
                  <td className="px-3 py-3 text-right tabular-nums">{money(t.total_debit)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{money(t.total_credit)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
