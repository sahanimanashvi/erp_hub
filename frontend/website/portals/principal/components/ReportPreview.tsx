"use client";

import { Download, FileSpreadsheet } from "lucide-react";
import type { Cell } from "@principal/lib/exports";

/**
 * The on-screen preview every report shows beside its file: the same columns
 * and rows the export was built from, so what was downloaded can be checked
 * against what is on screen. Empty results render an explicit empty state
 * rather than a blank table.
 */
export function ReportPreview({
  title, columns, rows, totals, note, onDownload, downloadLabel = "Download again",
}: {
  title: string;
  columns: string[];
  rows: Cell[][];
  totals?: Cell[];
  note?: string;
  onDownload?: () => void;
  downloadLabel?: string;
}) {
  const shown = rows.slice(0, 300);
  return (
    <section data-testid="report-preview" className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-base font-bold text-ink-900">{title}</h2>
          <p className="text-xs text-slate-500">
            <FileSpreadsheet className="mr-1 inline h-3.5 w-3.5" />
            <span data-testid="report-count">{rows.length}</span> {rows.length === 1 ? "row" : "rows"}{note ? ` · ${note}` : ""}
          </p>
        </div>
        {onDownload && (
          <button onClick={onDownload} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 print:hidden">
            <Download className="h-4 w-4" /> {downloadLabel}
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <div data-testid="report-empty" className="rounded-xl bg-slate-50 px-4 py-8 text-center">
          <p className="text-sm font-semibold text-ink-800">No records match these filters</p>
          <p className="mt-1 text-xs text-slate-500">The exported file contains only the header row. Widen the date range or clear a filter and submit again.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                {columns.map((c) => <th key={c} className="px-3 py-2 font-semibold">{c}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => <td key={j} className={`px-3 py-2 text-ink-800 ${typeof c === "number" ? "text-right tabular-nums" : ""}`}>{c == null ? "" : typeof c === "number" ? c.toLocaleString("en-IN") : String(c)}</td>)}
                </tr>
              ))}
            </tbody>
            {totals && (
              <tfoot>
                <tr className="border-t border-slate-200 font-semibold">
                  {totals.map((c, j) => <td key={j} className={`px-3 py-2 ${typeof c === "number" ? "text-right tabular-nums" : ""}`}>{c == null ? "" : typeof c === "number" ? c.toLocaleString("en-IN") : String(c)}</td>)}
                </tr>
              </tfoot>
            )}
          </table>
          {rows.length > shown.length && <p className="mt-2 text-xs text-slate-400">Showing the first {shown.length} of {rows.length} rows — the file has them all.</p>}
        </div>
      )}
    </section>
  );
}
