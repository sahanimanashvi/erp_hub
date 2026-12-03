"use client";

import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { FileSpreadsheet } from "lucide-react";
import { BatchSemesterPicker } from "@principal/components/college/BatchSemesterPicker";
import { btnGhost, downloadCsv, Failed, Heading, Loading, Panel } from "@principal/lib/ledger-ui";

const LEVEL_TONE = ["bg-rose-50 text-rose-700", "bg-amber-50 text-amber-700", "bg-sky-50 text-sky-700", "bg-emerald-50 text-emerald-700"];

/** How far a batch attained each course outcome, from its marks, and the programme outcomes those add up to. */
export default function AttainmentPage() {
  const [batchId, setBatchId] = useState("");
  const [sem, setSem] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const pick = useCallback((b: string, s: number | null) => { setBatchId(b); setSem(s); }, []);
  const q = useQuery({ queryKey: ["college", "attainment", batchId, all ? null : sem], queryFn: () => api.obeAttainment(batchId, all ? null : sem), enabled: !!batchId });
  const d = q.data;
  return (
    <div className="w-full space-y-5">
      <Heading title="Outcome Attainment"
        action={d?.courses.length ? <button type="button" className={btnGhost} onClick={() => downloadCsv(`attainment-${d.batch}`, ["Course", "Outcome", "Statement", "Assessed by", "Students", "Reached", "% reached", "Level"],
          d.courses.flatMap((c) => c.outcomes.map((o) => [c.code, o.code, o.statement, o.assessed_by.join(" + "), o.students, o.achieved, o.percent ?? "", o.level ?? ""])))}><FileSpreadsheet className="h-4 w-4" /> Excel</button> : undefined} />
      <Panel>
        <BatchSemesterPicker batchId={batchId} semester={sem} onChange={pick} allowGraduated />
        <label className="mt-3 flex items-center gap-2 text-sm text-ink-800"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Every semester so far</label>
      </Panel>
      {!batchId ? null : q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <>
          <p className="text-sm text-slate-600">A student reaches an outcome at {d.settings.target_pct}% of the marks that test it. Level 1, 2, 3 when {d.settings.levels.join("%, ")}% of students reach it.</p>
          <Panel title="Programme outcomes">
            {d.programme_outcomes.length === 0 ? <p className="py-4 text-center text-sm text-slate-500">This programme has no outcomes yet.</p> : (
              <ul className="space-y-2.5">
                {d.programme_outcomes.map((p) => (
                  <li key={p.id}>
                    <div className="flex items-baseline justify-between gap-3 text-sm"><span className="min-w-0 truncate"><b className="font-mono">{p.code}</b> <span className="text-slate-600">{p.statement}</span></span>
                      <span className="shrink-0 tabular-nums">{p.attainment !== null ? <b className="text-ink-900">{p.attainment.toFixed(2)}</b> : <span className="text-slate-400">Not assessed</span>}<span className="text-xs text-slate-400"> / 3 · {p.courses} course{p.courses === 1 ? "" : "s"}</span></span></div>
                    <div className="mt-1 h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-brand-600" style={{ width: `${((p.attainment ?? 0) / 3) * 100}%` }} /></div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          {d.courses.length === 0 ? <Panel><p className="py-6 text-center text-sm text-slate-500">Nobody in {d.batch} is registered for these semesters.</p></Panel> : d.courses.map((c) => (
            <Panel key={c.course_id} title={`${c.code} ${c.title}`} action={<span className="text-sm text-slate-500">Semester {c.semester_no} · {c.students} students · course level <b className="text-ink-900">{c.course_level?.toFixed(2) ?? "—"}</b></span>}>
              {c.outcomes.length === 0 ? <p className="text-sm text-slate-500">No course outcomes yet.</p> : (
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-slate-400"><th className="py-1.5">Outcome</th><th className="py-1.5">Assessed by</th><th className="py-1.5 text-right">Reached</th><th className="py-1.5 text-right">Level</th></tr></thead>
                  <tbody className="divide-y divide-slate-50">
                    {c.outcomes.map((o) => (
                      <tr key={o.id}>
                        <td className="py-1.5"><b className="font-mono text-xs">{o.code}</b> <span className="text-slate-700">{o.statement}</span></td>
                        <td className="py-1.5 text-xs text-slate-500">{o.assessed_by.join(" + ") || "Not tested by any assessment"}</td>
                        <td className="py-1.5 text-right tabular-nums">{o.percent !== null ? `${o.achieved}/${o.students} (${o.percent}%)` : "—"}</td>
                        <td className="py-1.5 text-right">{o.level !== null ? <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${LEVEL_TONE[o.level]}`}>{o.level}</span> : <span className="text-slate-300">—</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>
          ))}
        </>
      )}
    </div>
  );
}
