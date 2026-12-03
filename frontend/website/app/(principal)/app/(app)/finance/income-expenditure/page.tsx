"use client";

import { useState } from "react";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Download, Printer } from "lucide-react";
import { btnGhost, btnPrimary, downloadCsv, Failed, Field, fmtDay, fyStart, Heading, inp, Loading, money, Panel, today } from "@principal/lib/ledger-ui";

/**
 * Income & Expenditure: what the school earned and spent over a period, account by account, from the ledger, and
 * the surplus or deficit. (A school's profit and loss account; the older Finance > Profit & Loss screen adds up the
 * income and expense records only.)
 */
export default function IncomeExpenditurePage() {
  const [f, setF] = useState({ from: fyStart(), to: today() });
  const [shown, setShown] = useState(f);
  const q = useQuery({ queryKey: ["ledger", "income-expenditure", shown], queryFn: () => api.incomeExpenditure(shown.from, shown.to) });
  const r = q.data;

  const Side = ({ title, rows, total }: { title: string; rows: Array<{ id: string; code: string; name: string; group: string; amount: number }>; total: number }) => (
    <div>
      <h3 className="mb-2 text-sm font-bold uppercase tracking-wider text-slate-500">{title}</h3>
      <table className="w-full text-sm">
        <tbody className="divide-y divide-slate-100">
          {rows.map((x) => (
            <tr key={x.id}>
              <td className="py-2">
                <Link href={`/finance/ledger?account=${x.id}`} className="text-ink-800 hover:text-brand-700">
                  {x.name}
                </Link>
                <span className="block text-xs text-slate-400">{x.group}</span>
              </td>
              <td className="py-2 text-right tabular-nums">{money(x.amount)}</td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={2} className="py-4 text-center text-slate-400">
                None in this period
              </td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-slate-200 font-bold text-ink-900">
            <td className="py-2.5">Total {title.toLowerCase()}</td>
            <td className="py-2.5 text-right tabular-nums">{money(total)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );

  return (
    <div className="w-full space-y-5">
      <Heading title="Income & Expenditure" />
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
          <button type="submit" className={btnPrimary}>
            Show
          </button>
        </form>
      </Panel>
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : r && (
        <Panel
          title={`${fmtDay(shown.from)} to ${fmtDay(shown.to)}`}
          action={
            <div className="flex gap-2 print:hidden">
              <button type="button" onClick={() => window.print()} className={btnGhost}>
                <Printer className="h-4 w-4" /> Print
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadCsv(`income-expenditure-${shown.from}-to-${shown.to}`, ["Side", "Account", "Group", "Amount"], [
                    ...r.income.map((x) => ["Income", x.name, x.group, x.amount]),
                    ...r.expenditure.map((x) => ["Expenditure", x.name, x.group, x.amount]),
                    ["", r.surplus >= 0 ? "Surplus" : "Deficit", "", Math.abs(r.surplus)],
                  ])
                }
                className={btnGhost}
              >
                <Download className="h-4 w-4" /> Export
              </button>
            </div>
          }
        >
          <div className="grid gap-8 lg:grid-cols-2">
            <Side title="Income" rows={r.income} total={r.total_income} />
            <Side title="Expenditure" rows={r.expenditure} total={r.total_expenditure} />
          </div>
          <div className={`mt-6 flex items-center justify-between rounded-xl px-4 py-3 text-base font-bold ${r.surplus >= 0 ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
            <span>{r.surplus >= 0 ? "Surplus (income over expenditure)" : "Deficit (expenditure over income)"}</span>
            <span className="tabular-nums">{money(Math.abs(r.surplus))}</span>
          </div>
        </Panel>
      )}
    </div>
  );
}
