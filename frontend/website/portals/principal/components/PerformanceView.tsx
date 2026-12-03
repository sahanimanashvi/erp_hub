"use client";

import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Printer } from "lucide-react";
import { printIsolated } from "@principal/lib/print";
import { btnGhost, Failed, Loading, Panel } from "@principal/lib/ledger-ui";

/**
 * The Performance tab of Exam Analysis (Principal BUG-114): how a class did in an exam (all its sections together). The spread of percentages, each
 * subject's average, range and pass rate, how the sections compare, the top five, and who failed which subjects.
 */

const pct = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${n}%`);
const tone = (n: number | null) => (n === null ? "text-ink-900" : n >= 75 ? "text-emerald-600" : n >= 50 ? "text-ink-900" : "text-rose-600");

export function PerformanceView({ examId }: { examId: string }) {
  const q = useQuery({ queryKey: ["exam-analysis", examId], queryFn: () => api.examAnalysis(examId), enabled: !!examId });
  const d = q.data;
  const maxBand = Math.max(1, ...(d?.distribution ?? []).map((x) => x.count));

  return (
    <div className="w-full space-y-5">
      {d && (
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <p className="text-sm font-semibold text-ink-900">{d.exam_name} · {d.class_name ?? ""} · {d.with_result} of {d.students} students with a result</p>
          {/* Only the analysis prints (Principal BUG-113). */}
          <button type="button" onClick={() => printIsolated()} className={btnGhost}><Printer className="h-4 w-4" /> Print</button>
        </div>
      )}
      {!examId ? null : q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <div className="print-root perf-print space-y-5">
          <style>{`@media print { @page { size: A4; margin: 10mm; } .perf-print table { min-width: 0 !important; font-size: 11px; } .perf-print .grid { display: grid !important; } }`}</style>
          <h2 className="hidden text-lg font-bold text-ink-900 print:block">Performance analysis · {d.exam_name} · {d.class_name ?? ""} · {d.with_result} of {d.students} with a result</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              ["Class average", d.average_pct],
              ["Passed", d.pass_pct],
              ["Highest", d.highest_pct],
              ["Lowest", d.lowest_pct],
            ].map(([k, v]) => (
              <div key={k as string} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
                <p className="text-xs font-medium text-slate-500">{k}</p>
                <p className={`mt-1 text-2xl font-bold ${tone(v as number | null)}`}>{pct(v as number | null)}</p>
              </div>
            ))}
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="Spread of percentages">
              <ul className="space-y-2">
                {d.distribution.map((b) => (
                  <li key={b.band} className="flex items-center gap-3 text-sm">
                    <span className="w-20 shrink-0 text-slate-600">{b.band}</span>
                    <span className="h-5 flex-1 rounded bg-slate-50">
                      <span className={`block h-5 rounded ${b.band === "Below 33" ? "bg-rose-400" : "bg-brand-500"}`} style={{ width: `${(b.count / maxBand) * 100}%` }} />
                    </span>
                    <span className="w-8 text-right font-semibold tabular-nums">{b.count}</span>
                  </li>
                ))}
              </ul>
            </Panel>
            <Panel title="Sections">
              {d.sections.length === 0 ? <p className="text-sm text-slate-500">No results yet.</p> : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-400">
                      <th className="py-1">Section</th><th className="py-1 text-right">Students</th><th className="py-1 text-right">Average</th><th className="py-1 text-right">Passed</th><th className="py-1 pl-4">Topper</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {d.sections.map((s) => (
                      <tr key={s.section}>
                        <td className="py-2 font-semibold text-ink-900">{s.section}</td>
                        <td className="py-2 text-right tabular-nums">{s.students}</td>
                        <td className={`py-2 text-right font-semibold tabular-nums ${tone(s.average_pct)}`}>{pct(s.average_pct)}</td>
                        <td className="py-2 text-right tabular-nums">{pct(s.pass_pct)}</td>
                        <td className="py-2 pl-4">{s.topper} <span className="text-xs text-slate-400">{s.topper_pct}%</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>
          </div>
          <Panel title="Subjects">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                    <th className="rounded-l-xl px-3 py-3">Subject</th>
                    <th className="px-3 py-3 text-right">Sat</th>
                    <th className="px-3 py-3 text-right">Absent</th>
                    <th className="px-3 py-3 text-right">Average</th>
                    <th className="px-3 py-3 text-right">Highest</th>
                    <th className="px-3 py-3 text-right">Lowest</th>
                    <th className="px-3 py-3 text-right">Passed</th>
                    <th className="rounded-r-xl px-3 py-3">Grades</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {d.subjects.map((s) => (
                    <tr key={s.subject}>
                      <td className="px-3 py-2.5 font-medium text-ink-900">{s.subject} <span className="text-xs text-slate-400">/ {s.max}</span></td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{s.appeared}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{s.absent}</td>
                      <td className={`px-3 py-2.5 text-right font-semibold tabular-nums ${tone(s.average_pct)}`}>{s.average ?? "—"} <span className="text-xs font-normal text-slate-400">({pct(s.average_pct)})</span></td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{s.highest ?? "—"}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{s.lowest ?? "—"}</td>
                      <td className={`px-3 py-2.5 text-right tabular-nums ${tone(s.pass_pct)}`}>{pct(s.pass_pct)}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-500">{Object.entries(s.grades).sort().map(([g, n]) => `${g}: ${n}`).join(" · ") || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="Top five">
              <ol className="space-y-2 text-sm">
                {d.top.map((t, i) => (
                  <li key={t.student_id} className="flex justify-between gap-3">
                    <span><b className="mr-2 text-slate-400">{i + 1}</b><Link href={`/students/${t.student_id}/portfolio`} className="font-medium text-ink-900 hover:text-brand-700 hover:underline">{t.name}</Link> <span className="text-xs text-slate-400">{t.section}</span></span>
                    <span className="font-semibold tabular-nums">{t.percentage}% {t.grade}</span>
                  </li>
                ))}
              </ol>
            </Panel>
            <Panel title="Need help">
              {d.need_help.length === 0 ? <p className="text-sm text-slate-500">Everyone passed every subject.</p> : (
                <ul className="space-y-2 text-sm">
                  {d.need_help.map((t) => (
                    <li key={t.student_id} className="flex justify-between gap-3">
                      <span>
                        <Link href={`/students/${t.student_id}/portfolio`} className="font-medium text-ink-900 hover:text-brand-700 hover:underline">{t.name}</Link> <span className="text-xs text-slate-400">{t.section}</span>
                        <span className="block text-xs text-rose-600">{t.failed_in.length ? `Below the pass mark in ${t.failed_in.join(", ")}` : "Result incomplete"}</span>
                      </span>
                      <span className="font-semibold tabular-nums text-rose-600">{t.percentage}%</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
