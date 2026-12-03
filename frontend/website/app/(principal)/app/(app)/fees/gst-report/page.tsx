"use client";

import { useState } from "react";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Download, Info } from "lucide-react";
import { btnGhost, btnPrimary, downloadCsv, Failed, Field, fmtDay, Heading, inp, Loading, money, Panel } from "@principal/lib/ledger-ui";

/**
 * GST Report: the GST on fee invoices issued in a period, for the return. Totals by rate and by HSN / SAC, and every
 * taxed line with its taxable value and CGST / SGST (the school charges within its own state, so half each).
 */

const firstOfMonth = () => new Date().toISOString().slice(0, 8) + "01";
const todayIso = () => new Date().toISOString().slice(0, 10);

export default function GstReportPage() {
  const [f, setF] = useState({ from: firstOfMonth(), to: todayIso() });
  const [shown, setShown] = useState(f);
  const q = useQuery({ queryKey: ["gst-report", shown], queryFn: () => api.gstReport(shown.from, shown.to) });
  const gstQ = useQuery({ queryKey: ["setting", "gst_settings"], queryFn: () => api.getSetting("gst_settings").catch(() => null) });
  const g = (gstQ.data?.value ?? {}) as { enabled?: boolean; gstin?: string };
  const d = q.data;
  const Summary = ({ title, rows, keyLabel }: { title: string; rows: NonNullable<typeof d>["by_rate"]; keyLabel: (k: string) => string }) => (
    <Panel title={title}>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs font-semibold text-slate-500">
            <th className="py-1.5" />
            <th className="py-1.5 text-right">Lines</th>
            <th className="py-1.5 text-right">Taxable value</th>
            <th className="py-1.5 text-right">CGST</th>
            <th className="py-1.5 text-right">SGST</th>
            <th className="py-1.5 text-right">Invoice value</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 tabular-nums">
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="py-1.5 font-medium text-ink-900">{keyLabel(r.key)}</td>
              <td className="py-1.5 text-right">{r.lines}</td>
              <td className="py-1.5 text-right">{money(r.taxable_value)}</td>
              <td className="py-1.5 text-right">{money(r.cgst)}</td>
              <td className="py-1.5 text-right">{money(r.sgst)}</td>
              <td className="py-1.5 text-right">{money(r.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
  return (
    <div className="w-full space-y-5">
      <Heading title="GST Report" />
      {!g.enabled && (
        <p className="flex gap-2 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            GST is not switched on for the school. Add the GSTIN in{" "}
            <Link href="/fees/settings" className="font-semibold text-brand-700 underline">Fee Settings</Link> and mark taxable fee heads (with rate and HSN / SAC) in Fee Structure.
          </span>
        </p>
      )}
      <Panel>
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); setShown(f); }}>
          <Field label="Invoices from"><input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} className={inp} /></Field>
          <Field label="To"><input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} className={inp} /></Field>
          <button type="submit" className={btnPrimary}>Show</button>
          {d && d.lines.length > 0 && (
            <button
              type="button"
              onClick={() => downloadCsv(`gst-${shown.from}-to-${shown.to}`, ["Invoice No", "Date", "Student", "Item", "HSN/SAC", "Rate %", "Taxable Value", "CGST", "SGST", "Invoice Value"],
                d.lines.map((x) => [x.invoice_no, x.date, x.student, x.item, x.hsn_sac, x.rate, x.taxable_value, x.cgst, x.sgst, x.total]))}
              className={btnGhost}
            >
              <Download className="h-4 w-4" /> Export lines
            </button>
          )}
        </form>
        {g.gstin && <p className="mt-3 text-xs text-slate-500">GSTIN {g.gstin}</p>}
      </Panel>
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        d.lines.length === 0 ? (
          <Panel><p className="py-6 text-center text-sm text-slate-500">No taxed fee lines on invoices issued in this period.</p></Panel>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-4">
              {[["Taxable value", d.total.taxable_value], ["CGST", d.total.cgst], ["SGST", d.total.sgst], ["Invoice value", d.total.total]].map(([k, v]) => (
                <div key={k as string} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
                  <p className="text-xs font-medium text-slate-500">{k as string}</p>
                  <p className="mt-1 text-xl font-bold tabular-nums text-ink-900">{money(v as number)}</p>
                </div>
              ))}
            </div>
            {d.missing_hsn > 0 && <p className="rounded-xl bg-amber-50 px-4 py-2.5 text-sm text-amber-800">{d.missing_hsn} taxed line(s) have no HSN / SAC code; set it on the fee head in Fee Structure.</p>}
            <div className="grid gap-5 xl:grid-cols-2">
              <Summary title="By rate" rows={d.by_rate} keyLabel={(k) => `${k}%`} />
              <Summary title="By HSN / SAC" rows={d.by_hsn} keyLabel={(k) => k} />
            </div>
            <Panel title={`${d.lines.length} taxed line${d.lines.length === 1 ? "" : "s"}`}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-2.5">Invoice</th>
                      <th className="px-3 py-2.5">Student</th>
                      <th className="px-3 py-2.5">Item</th>
                      <th className="px-3 py-2.5">HSN/SAC</th>
                      <th className="px-3 py-2.5 text-right">Rate</th>
                      <th className="px-3 py-2.5 text-right">Taxable</th>
                      <th className="px-3 py-2.5 text-right">CGST</th>
                      <th className="rounded-r-xl px-3 py-2.5 text-right">SGST</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {d.lines.map((x, i) => (
                      <tr key={`${x.invoice_no}-${i}`}>
                        <td className="px-3 py-2"><span className="font-mono text-xs">{x.invoice_no ?? "—"}</span><span className="block text-xs text-slate-400">{fmtDay(x.date)}</span></td>
                        <td className="px-3 py-2">{x.student ?? "—"}</td>
                        <td className="px-3 py-2">{x.item}</td>
                        <td className="px-3 py-2">{x.hsn_sac ?? <span className="text-amber-600">not set</span>}</td>
                        <td className="px-3 py-2 text-right">{x.rate}%</td>
                        <td className="px-3 py-2 text-right">{money(x.taxable_value)}</td>
                        <td className="px-3 py-2 text-right">{money(x.cgst)}</td>
                        <td className="px-3 py-2 text-right">{money(x.sgst)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </>
        )
      )}
    </div>
  );
}
