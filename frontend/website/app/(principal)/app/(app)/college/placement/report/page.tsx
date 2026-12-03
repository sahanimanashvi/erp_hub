"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { FileSpreadsheet } from "lucide-react";
import { btnGhost, downloadCsv, Failed, Heading, Loading, Panel } from "@principal/lib/ledger-ui";

/** How each batch was placed: students, placed, and the offers (a student counts once, at their best offer). */
export default function PlacementReportPage() {
  const q = useQuery({ queryKey: ["college", "placement-report"], queryFn: api.placementReport });
  const d = q.data;
  return (
    <div className="w-full space-y-5">
      <Heading title="Placement Report"
        action={d?.batches.length ? <button type="button" className={btnGhost} onClick={() => downloadCsv("placement-report", ["Batch", "Programme", "Students", "Placed", "Placed %", "Offers", "Highest LPA", "Average LPA", "Median LPA"],
          d.batches.map((b) => [b.batch, b.programme, b.students, b.placed, b.placed_pct ?? "", b.offers, b.highest_lpa ?? "", b.average_lpa ?? "", b.median_lpa ?? ""]))}><FileSpreadsheet className="h-4 w-4" /> Excel</button> : undefined} />
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <>
          <Panel title="By batch">
            {d.batches.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">No batches yet.</p> : (
              <table className="w-full text-sm">
                <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500"><th className="rounded-l-xl px-3 py-3">Batch</th><th className="px-3 py-3 text-right">Students</th><th className="px-3 py-3 text-right">Placed</th><th className="px-3 py-3 text-right">Offers</th><th className="px-3 py-3 text-right">Highest</th><th className="px-3 py-3 text-right">Average</th><th className="rounded-r-xl px-3 py-3 text-right">Median</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {d.batches.map((b) => (
                    <tr key={b.batch_id}>
                      <td className="px-3 py-2"><span className="font-medium text-ink-900">{b.batch}</span><span className="block text-xs text-slate-400">{b.programme}</span></td>
                      <td className="px-3 py-2 text-right tabular-nums">{b.students}</td>
                      <td className="px-3 py-2 text-right tabular-nums"><b>{b.placed}</b>{b.placed_pct !== null ? <span className="text-slate-400"> ({b.placed_pct}%)</span> : null}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{b.offers}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{b.highest_lpa !== null ? `${b.highest_lpa} LPA` : "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{b.average_lpa !== null ? `${b.average_lpa} LPA` : "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{b.median_lpa !== null ? `${b.median_lpa} LPA` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
          {d.companies.length > 0 && (
            <Panel title="Recruiters">
              <ul className="flex flex-wrap gap-2">{d.companies.map((c) => <li key={c.company} className="rounded-full bg-slate-50 px-3 py-1 text-sm text-slate-700">{c.company} <b className="text-ink-900">{c.offers}</b></li>)}</ul>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}
