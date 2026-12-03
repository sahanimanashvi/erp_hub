"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type VoucherType } from "@skolar/api";
import { Download, Printer } from "lucide-react";
import { btnGhost, btnPrimary, downloadCsv, Failed, Field, fmtDay, Heading, inp, Loading, money, Panel, today, VOUCHER_LABEL, VOUCHER_STYLE } from "@principal/lib/ledger-ui";

/**
 * Day Book: every entry of a day (or a run of days), and for each cash and bank account the opening balance, money
 * in, money out and closing balance. The cashier's end-of-day check: the cash closing figure is what the cash box
 * should hold.
 */
export default function DayBookPage() {
  const [f, setF] = useState({ from: today(), to: today() });
  const [shown, setShown] = useState(f);
  const q = useQuery({ queryKey: ["ledger", "day-book", shown], queryFn: () => api.dayBook(shown.from, shown.to) });
  const d = q.data;
  const span = shown.from === shown.to ? fmtDay(shown.from) : `${fmtDay(shown.from)} to ${fmtDay(shown.to)}`;

  return (
    <div className="w-full space-y-5">
      <Heading title="Day Book" />
      <Panel>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setShown(f.to < f.from ? { ...f, to: f.from } : f);
          }}
        >
          <Field label="From">
            <input type="date" value={f.from} onChange={(e) => setF({ from: e.target.value, to: f.to < e.target.value ? e.target.value : f.to })} className={inp} />
          </Field>
          <Field label="To">
            <input type="date" value={f.to} min={f.from} onChange={(e) => setF({ ...f, to: e.target.value })} className={inp} />
          </Field>
          <button type="submit" className={btnPrimary}>
            Show
          </button>
        </form>
      </Panel>
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <>
          <Panel title={`Cash and bank · ${span}`}>
            {d.cash_bank.length === 0 ? (
              <p className="py-4 text-center text-sm text-slate-500">No cash or bank balances yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-3">Account</th>
                      <th className="px-3 py-3 text-right">Opening</th>
                      <th className="px-3 py-3 text-right">Money in</th>
                      <th className="px-3 py-3 text-right">Money out</th>
                      <th className="rounded-r-xl px-3 py-3 text-right">Closing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {d.cash_bank.map((a) => (
                      <tr key={a.id}>
                        <td className="px-3 py-2.5 font-medium text-ink-900">{a.name}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{money(a.opening)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">{a.money_in ? money(a.money_in) : "—"}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-rose-700">{a.money_out ? money(a.money_out) : "—"}</td>
                        <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-ink-900">{money(a.closing)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
          <Panel
            title={`${d.entries.length} entr${d.entries.length === 1 ? "y" : "ies"}`}
            action={
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                {(Object.entries(d.by_voucher_type) as Array<[VoucherType, number]>).map(([t, v]) => (
                  <span key={t} className={`rounded-md px-2 py-1 text-xs font-medium ${VOUCHER_STYLE[t]}`}>
                    {VOUCHER_LABEL[t]} {money(v)}
                  </span>
                ))}
                <button type="button" onClick={() => window.print()} className={btnGhost}>
                  <Printer className="h-4 w-4" /> Print
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(`day-book-${shown.from}-to-${shown.to}`, ["Date", "No.", "Type", "Narration", "Account", "Debit", "Credit"],
                      d.entries.flatMap((e) => e.lines.map((l) => [e.entry_date, e.entry_no, VOUCHER_LABEL[e.voucher_type], e.narration, l.account_name, l.debit || "", l.credit || ""])))
                  }
                  className={btnGhost}
                >
                  <Download className="h-4 w-4" /> Export
                </button>
              </div>
            }
          >
            {d.entries.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">No entries on {span}.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-3">Date</th>
                      <th className="px-3 py-3">No.</th>
                      <th className="px-3 py-3">Type</th>
                      <th className="px-3 py-3">Particulars</th>
                      <th className="px-3 py-3 text-right">Debit</th>
                      <th className="rounded-r-xl px-3 py-3 text-right">Credit</th>
                    </tr>
                  </thead>
                  {d.entries.map((e) => (
                    <tbody key={e.id} className="border-b border-slate-100">
                      {e.lines.map((l, i) => (
                        <tr key={l.id}>
                          <td className="px-3 py-1.5 text-ink-700">{i === 0 ? fmtDay(e.entry_date) : ""}</td>
                          <td className="px-3 py-1.5 font-mono text-xs text-slate-500">{i === 0 ? e.entry_no : ""}</td>
                          <td className="px-3 py-1.5">
                            {i === 0 && <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${VOUCHER_STYLE[e.voucher_type]}`}>{VOUCHER_LABEL[e.voucher_type]}</span>}
                          </td>
                          <td className={`px-3 py-1.5 ${l.credit ? "pl-8" : ""} text-ink-800`}>{l.account_name}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{l.debit ? money(l.debit) : ""}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{l.credit ? money(l.credit) : ""}</td>
                        </tr>
                      ))}
                      <tr>
                        <td colSpan={3} />
                        <td colSpan={3} className="px-3 pb-2.5 text-xs italic text-slate-400">
                          {e.narration}
                          {e.source_label && ` (${e.source_label})`}
                        </td>
                      </tr>
                    </tbody>
                  ))}
                </table>
              </div>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
