"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type PayMethod } from "@skolar/api";
import { Download, Printer } from "lucide-react";
import { btnGhost, btnPrimary, downloadCsv, Failed, Field, fmtDay, Heading, inp, Loading, money, Panel, today } from "@principal/lib/ledger-ui";
import { printIsolated } from "@principal/lib/print";

/**
 * Fee Day Book: every receipt of the day (fees, admission payments, imprest deposits) and every refund, totalled by
 * mode, with the cash the counter should hand over. Choose a run of days to see each in turn.
 */

const MODES: Array<[PayMethod, string]> = [["cash", "Cash"], ["upi", "UPI"], ["card", "Card"], ["bank", "Bank"], ["cheque", "Cheque"], ["online", "Online"]];
const SOURCE: Record<string, string> = { fee: "Fee", admission: "Admission", imprest: "Imprest" };

export default function FeeDayBookPage() {
  const [f, setF] = useState({ from: today(), to: today() });
  const [shown, setShown] = useState(f);
  const q = useQuery({ queryKey: ["fee-day-book", shown], queryFn: () => api.feeDayBook(shown.from, shown.to) });
  const d = q.data;
  return (
    <div className="w-full space-y-5">
      <Heading title="Daily Collection" />
      <Panel>
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); setShown(f.to < f.from ? { ...f, to: f.from } : f); }}>
          <Field label="From"><input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} className={inp} /></Field>
          <Field label="To"><input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} className={inp} /></Field>
          <button type="submit" className={btnPrimary}>Show</button>
          {d && d.receipt_count > 0 && (
            <>
              <button type="button" onClick={() => printIsolated(`Daily Collection ${shown.from}${shown.to !== shown.from ? ` to ${shown.to}` : ""}`)} className={`${btnGhost} print:hidden`}><Printer className="h-4 w-4" /> Print</button>
              <button
                type="button"
                onClick={() => downloadCsv(`fee-day-book-${shown.from}-to-${shown.to}`, ["Date", "Receipt", "From", "For", "Mode", "Reference", "In", "Out"],
                  d.days.flatMap((x) => [
                    ...x.receipts.map((r) => [x.date, r.receipt_no, r.student, r.for, r.method, r.reference, r.amount, ""]),
                    ...x.refunds.map((r) => [x.date, r.refund_no, r.student, r.reason, r.method, r.reference, "", r.amount]),
                  ]))}
                className={`${btnGhost} print:hidden`}
              >
                <Download className="h-4 w-4" /> Export
              </button>
            </>
          )}
        </form>
      </Panel>
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        // Print sends only this block to paper (printIsolated): window.print()
        // printed the whole screen, shell and filter card, over four pages for
        // one page of receipts (sheet round 9, BUG-46). `day-book-print` packs it tighter on paper.
        <div className="day-book-print print-root space-y-5">
          <style>{`@media print {
            .day-book-print { font-size: 11px; }
            .day-book-print > * + * { margin-top: 8px !important; }
            .day-book-print .grid { display: grid !important; grid-template-columns: repeat(6, minmax(0, 1fr)) !important; gap: 6px !important; }
            .day-book-print .grid > div, .day-book-print section { padding: 6px 8px !important; box-shadow: none !important; border-radius: 6px !important; }
            .day-book-print .text-xl { font-size: 13px !important; }
            .day-book-print section h2 { font-size: 12px !important; }
            .day-book-print section > div:first-child { margin-bottom: 4px !important; padding-bottom: 4px !important; }
            .day-book-print td, .day-book-print th { padding-top: 2px !important; padding-bottom: 2px !important; }
            .day-book-print section { break-inside: auto; }
          }`}</style>
          <div className="hidden print:block">
            <p className="text-base font-bold text-ink-900">Daily Collection</p>
            <p className="text-xs text-slate-600">{fmtDay(shown.from)}{shown.to !== shown.from ? ` to ${fmtDay(shown.to)}` : ""}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {[["Collected", d.collected], ["Refunded", d.refunded], ["Net", d.net], ["Cash to hand over", d.cash_in_hand], ...MODES.filter(([m]) => m !== "cash" && d.by_method[m]).slice(0, 2).map(([m, l]) => [l, d.by_method[m]] as [string, number])].map(([k, v]) => (
              <div key={k as string} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
                <p className="text-xs font-medium text-slate-500">{k as string}</p>
                <p className="mt-1 text-xl font-bold tabular-nums text-ink-900">{money(v as number)}</p>
              </div>
            ))}
          </div>
          {d.days.length === 0 ? (
            <Panel><p className="py-6 text-center text-sm text-slate-500">Nothing collected or refunded on these days.</p></Panel>
          ) : (
            d.days.map((x) => (
              <Panel key={x.date} title={`${fmtDay(x.date)} · ${money(x.collected)} collected${x.refunded ? `, ${money(x.refunded)} refunded` : ""}`}>
                <div className="mb-3 flex flex-wrap gap-2 text-xs">
                  {MODES.filter(([m]) => x.by_method[m]).map(([m, l]) => (
                    <span key={m} className="rounded-md bg-slate-100 px-2 py-1 font-medium text-slate-700">{l} {money(x.by_method[m])}</span>
                  ))}
                  <span className="rounded-md bg-emerald-50 px-2 py-1 font-semibold text-emerald-700">Cash to hand over {money(x.cash_in_hand)}</span>
                </div>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs font-semibold text-slate-500">
                      <th className="py-1.5">Receipt</th>
                      <th className="py-1.5">From</th>
                      <th className="py-1.5">For</th>
                      <th className="py-1.5">Mode</th>
                      <th className="py-1.5 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {x.receipts.map((r) => (
                      <tr key={r.id}>
                        <td className="py-1.5 font-mono text-xs">{r.receipt_no ?? "—"}</td>
                        <td className="py-1.5">{r.student ?? "—"}</td>
                        <td className="py-1.5">{r.for} <span className="text-xs text-slate-400">{SOURCE[r.source]}</span></td>
                        <td className="py-1.5 uppercase">{r.method}{r.reference && <span className="ml-1 normal-case text-xs text-slate-400">{r.reference}</span>}</td>
                        <td className="py-1.5 text-right tabular-nums">{money(r.amount)}</td>
                      </tr>
                    ))}
                    {x.refunds.map((r) => (
                      <tr key={r.id} className="text-rose-700">
                        <td className="py-1.5 font-mono text-xs">{r.refund_no ?? "Refund"}</td>
                        <td className="py-1.5">{r.student ?? "—"}</td>
                        <td className="py-1.5">{r.reason ?? "Refund"}</td>
                        <td className="py-1.5 uppercase">{r.method}</td>
                        <td className="py-1.5 text-right tabular-nums">−{money(r.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
            ))
          )}
        </div>
      )}
    </div>
  );
}
