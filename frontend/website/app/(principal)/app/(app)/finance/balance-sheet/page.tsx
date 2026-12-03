"use client";

import { useState } from "react";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api, type BalanceSheetGroup } from "@skolar/api";
import { CheckCircle2, Download, Printer, TriangleAlert } from "lucide-react";
import { btnGhost, btnPrimary, downloadCsv, Failed, Field, fmtDay, Heading, inp, Loading, money, Panel, today } from "@principal/lib/ledger-ui";

/**
 * Balance Sheet: what the school owns (assets) against what it owes (liabilities) and its capital, with the surplus
 * to date (income less expenditure) on the capital side. The two sides agree when the books balance.
 */
export default function BalanceSheetPage() {
  const [asOf, setAsOf] = useState(today());
  const [shown, setShown] = useState(today());
  const q = useQuery({ queryKey: ["ledger", "balance-sheet", shown], queryFn: () => api.balanceSheet(shown) });
  const b = q.data;

  const Groups = ({ groups }: { groups: BalanceSheetGroup[] }) => (
    <>
      {groups.map((g) => (
        <tbody key={g.group} className="divide-y divide-slate-100">
          <tr>
            <td className="pb-1 pt-4 text-xs font-semibold uppercase tracking-wider text-slate-400">{g.group}</td>
            <td className="pb-1 pt-4 text-right text-xs font-semibold tabular-nums text-slate-500">{money(g.total)}</td>
          </tr>
          {g.accounts.map((a) => (
            <tr key={a.id}>
              <td className="py-1.5 pl-3">
                <Link href={`/finance/ledger?account=${a.id}`} className="text-ink-800 hover:text-brand-700">
                  {a.name}
                </Link>
              </td>
              <td className="py-1.5 text-right tabular-nums">{money(a.amount)}</td>
            </tr>
          ))}
        </tbody>
      ))}
    </>
  );

  return (
    <div className="w-full space-y-5">
      <Heading title="Balance Sheet" />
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
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : b && (
        <Panel
          title={`As on ${fmtDay(b.as_of)}`}
          action={
            <div className="flex gap-2 print:hidden">
              <button type="button" onClick={() => window.print()} className={btnGhost}>
                <Printer className="h-4 w-4" /> Print
              </button>
              <button
                type="button"
                onClick={() => {
                  const rows = (side: string, gs: BalanceSheetGroup[]) => gs.flatMap((g) => g.accounts.map((a) => [side, g.group, a.name, a.amount]));
                  downloadCsv(`balance-sheet-${b.as_of}`, ["Side", "Group", "Account", "Amount"], [
                    ...rows("Liabilities", b.liabilities),
                    ...rows("Capital", b.equity),
                    ["Capital", "", b.surplus >= 0 ? "Surplus to date" : "Deficit to date", b.surplus],
                    ...rows("Assets", b.assets),
                  ]);
                }}
                className={btnGhost}
              >
                <Download className="h-4 w-4" /> Export
              </button>
            </div>
          }
        >
          <p className={`mb-4 flex items-center gap-2 rounded-xl px-3 py-2 text-sm ${b.balanced ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
            {b.balanced ? <CheckCircle2 className="h-4 w-4" /> : <TriangleAlert className="h-4 w-4" />}
            {b.balanced ? "Both sides agree." : `The sides differ by ${money(Math.abs(b.total_assets - b.total_liabilities_equity))}.`}
          </p>
          <div className="grid gap-8 lg:grid-cols-2">
            <div>
              <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500">Liabilities & capital</h3>
              <table className="w-full text-sm">
                <Groups groups={b.liabilities} />
                <Groups groups={b.equity} />
                <tbody>
                  <tr>
                    <td className="pb-1 pt-4 text-xs font-semibold uppercase tracking-wider text-slate-400">{b.surplus >= 0 ? "Surplus to date" : "Deficit to date"}</td>
                    <td className="pb-1 pt-4 text-right text-xs font-semibold tabular-nums text-slate-500">{money(b.surplus)}</td>
                  </tr>
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-200 font-bold text-ink-900">
                    <td className="py-2.5">Total</td>
                    <td className="py-2.5 text-right tabular-nums">{money(b.total_liabilities_equity)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <div>
              <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500">Assets</h3>
              <table className="w-full text-sm">
                <Groups groups={b.assets} />
                <tfoot>
                  <tr className="border-t-2 border-slate-200 font-bold text-ink-900">
                    <td className="py-2.5">Total</td>
                    <td className="py-2.5 text-right tabular-nums">{money(b.total_assets)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </Panel>
      )}
    </div>
  );
}
