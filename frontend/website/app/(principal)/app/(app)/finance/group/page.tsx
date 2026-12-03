"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { FileSpreadsheet } from "lucide-react";
import { btnGhost, downloadCsv, Failed, Field, fyStart, Heading, inp, Loading, money, Panel, today } from "@principal/lib/ledger-ui";

const month = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "2-digit" });

/**
 * Group fee analytics: every campus the signed-in owner or accountant runs, side by side — students, fees billed and
 * collected, the collection rate, what is owed and overdue, concessions, and collections month by month.
 */
export default function GroupFeesPage() {
  const [range, setRange] = useState({ from: fyStart(), to: today() });
  const q = useQuery({ queryKey: ["group-fees", range.from, range.to], queryFn: () => api.groupFees(range.from, range.to) });
  const d = q.data;
  const peak = d ? Math.max(1, ...d.by_month) : 1;
  return (
    <div className="w-full space-y-5">
      <Heading title="Group Fee Analytics"
        action={d?.campuses.length ? <button type="button" className={btnGhost} onClick={() => downloadCsv(`group-fees-${d.from}-${d.to}`, ["Campus", "Type", "Students", "Billed", "Collected", "Collection %", "Concessions", "Outstanding", "Overdue", "Overdue invoices"],
          d.campuses.map((c) => [c.name, c.kind, c.students, c.billed, c.collected, c.collection_rate ?? "", c.concession, c.outstanding, c.overdue, c.overdue_invoices]))}><FileSpreadsheet className="h-4 w-4" /> Excel</button> : undefined} />
      <Panel>
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_2fr]">
          <Field label="From"><input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} className={inp} /></Field>
          <Field label="To"><input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} className={inp} /></Field>
          {d && <p className="self-end pb-3 text-sm text-slate-600">{d.campuses.length} campus{d.campuses.length === 1 ? "" : "es"} where you are principal or accountant.</p>}
        </div>
      </Panel>
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <>
          {d.campuses.length === 1 && <p className="rounded-xl bg-slate-50 px-4 py-2.5 text-sm text-slate-600">Only one campus is linked to your sign-in. A trust&apos;s other campuses appear here once you are added to them as principal or accountant.</p>}
          <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {[["Students", String(d.total.students)], ["Billed", money(d.total.billed)], ["Collected", money(d.total.collected)], ["Collection rate", d.total.collection_rate !== null ? `${d.total.collection_rate}%` : "—"],
              ["Outstanding", money(d.total.outstanding)], ["Overdue", money(d.total.overdue)]].map(([k, v]) => (
              <div key={k} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"><p className="text-xs font-medium text-slate-500">{k}</p><p className={`mt-1 text-lg font-bold ${k === "Overdue" && d.total.overdue > 0 ? "text-rose-600" : "text-ink-900"}`}>{v}</p></div>
            ))}
          </div>
          <Panel title="By campus">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500"><th className="rounded-l-xl px-3 py-3">Campus</th><th className="px-2 py-3 text-right">Students</th><th className="px-2 py-3 text-right">Billed</th><th className="px-2 py-3 text-right">Collected</th><th className="px-2 py-3">Collection rate</th><th className="px-2 py-3 text-right">Concessions</th><th className="px-2 py-3 text-right">Outstanding</th><th className="rounded-r-xl px-3 py-3 text-right">Overdue</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {[...d.campuses].sort((a, b) => (b.collection_rate ?? -1) - (a.collection_rate ?? -1)).map((c) => (
                    <tr key={c.school_id}>
                      <td className="px-3 py-2"><span className="font-medium text-ink-900">{c.name}</span><span className="block text-xs text-slate-400">{c.kind === "college" ? "College" : "School"}{c.city ? ` · ${c.city}` : ""} · you are {c.role}</span></td>
                      <td className="px-2 py-2 text-right tabular-nums">{c.students}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{money(c.billed)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{money(c.collected)}</td>
                      <td className="px-2 py-2">{c.collection_rate !== null ? <div className="flex items-center gap-2"><div className="h-2 w-24 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-brand-600" style={{ width: `${Math.min(100, c.collection_rate)}%` }} /></div><span className="tabular-nums">{c.collection_rate}%</span></div> : <span className="text-slate-400">Nothing billed</span>}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{money(c.concession)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{money(c.outstanding)}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${c.overdue > 0 ? "font-semibold text-rose-600" : ""}`}>{money(c.overdue)}{c.overdue_invoices ? <span className="block text-xs font-normal text-slate-400">{c.overdue_invoices} invoice{c.overdue_invoices === 1 ? "" : "s"}</span> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <Panel title="Collected each month, all campuses">
            <div className="flex h-40 items-end gap-2">
              {d.months.map((m, i) => (
                <div key={m} className="flex flex-1 flex-col items-center gap-1" title={`${month(m)}: ${money(d.by_month[i] ?? 0)}`}>
                  <div className="w-full rounded-t-lg bg-brand-600/80" style={{ height: `${((d.by_month[i] ?? 0) / peak) * 100}%`, minHeight: (d.by_month[i] ?? 0) > 0 ? 4 : 0 }} />
                  <span className="text-[11px] text-slate-500">{month(m)}</span>
                </div>
              ))}
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}
