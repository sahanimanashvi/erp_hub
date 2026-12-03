"use client";

import { useEffect, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type BloomLevel } from "@skolar/api";
import { Plus, Save, Trash2 } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { btnGhost, btnPrimary, errText, Failed, Field, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

const BLOOM: BloomLevel[] = ["remember", "understand", "apply", "analyse", "evaluate", "create"];
type Row = { id?: string; code: string; statement: string; bloom: BloomLevel | null };

/** A course's outcomes, how strongly each serves the programme's outcomes (CO-PO), and which assessments test each one. */
export default function CourseOutcomesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const progs = useQuery({ queryKey: ["college", "programmes"], queryFn: api.collegeProgrammes });
  const [programme, setProgramme] = useState("");
  useEffect(() => { if (!programme && progs.data?.length) setProgramme(progs.data[0]!.id); }, [programme, progs.data]);
  const courses = useQuery({ queryKey: ["college", "courses", programme, undefined], queryFn: () => api.collegeCourses(programme), enabled: !!programme });
  const [courseId, setCourseId] = useState("");
  useEffect(() => { if (courses.data && !courses.data.some((c) => c.id === courseId)) setCourseId(courses.data[0]?.id ?? ""); }, [courseId, courses.data]);
  const q = useQuery({ queryKey: ["college", "course-obe", courseId], queryFn: () => api.courseObe(courseId), enabled: !!courseId });
  const [rows, setRows] = useState<Row[]>([]);
  const [matrix, setMatrix] = useState<Record<string, number>>({});
  const [tests, setTests] = useState<Record<string, string[]>>({});
  useEffect(() => {
    if (!q.data) return;
    setRows(q.data.outcomes.map((o) => ({ ...o })));
    setMatrix(Object.fromEntries(q.data.matrix.map((m) => [`${m.co_id}:${m.po_id}`, m.strength])));
    setTests(Object.fromEntries(q.data.components.map((c) => [c.id, c.co_ids])));
  }, [q.data]);
  const refresh = () => qc.invalidateQueries({ queryKey: ["college", "course-obe", courseId] });
  const saveCos = useMutation({ mutationFn: () => api.saveCourseOutcomes(courseId, rows.map((r) => ({ ...r, code: r.code.trim(), statement: r.statement.trim() }))),
    onSuccess: () => { refresh(); notify("Course outcomes saved"); }, onError: (e) => notify(errText(e, "Could not save")) });
  const saveMap = useMutation({
    mutationFn: () => api.saveCourseMapping(courseId, {
      matrix: Object.entries(matrix).filter(([, s]) => s > 0).map(([k, strength]) => { const [co_id, po_id] = k.split(":") as [string, string]; return { co_id, po_id, strength }; }),
      components: Object.entries(tests).map(([component_id, co_ids]) => ({ component_id, co_ids })),
    }),
    onSuccess: () => { refresh(); notify("Mapping saved"); }, onError: (e) => notify(errText(e, "Could not save")) });
  const d = q.data;
  const saved = (d?.outcomes ?? []);
  const cosDirty = JSON.stringify(rows.map((r) => [r.id, r.code, r.statement, r.bloom])) !== JSON.stringify(saved.map((r) => [r.id, r.code, r.statement, r.bloom]));

  return (
    <div className="w-full space-y-5">
      <Heading title="Course Outcomes & Mapping" />
      <Panel>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Programme"><select value={programme} onChange={(e) => setProgramme(e.target.value)} className={inp}>{(progs.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Course"><select value={courseId} onChange={(e) => setCourseId(e.target.value)} className={inp}>
            {!(courses.data ?? []).length && <option value="">No courses yet</option>}
            {(courses.data ?? []).map((c) => <option key={c.id} value={c.id}>Sem {c.semester_no} · {c.code} {c.title}</option>)}
          </select></Field>
        </div>
      </Panel>
      {!courseId ? null : q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <>
          <Panel title="Course outcomes" action={<div className="flex gap-2">
            <button type="button" onClick={() => setRows([...rows, { code: `CO${rows.length + 1}`, statement: "", bloom: null }])} className={btnGhost}><Plus className="h-4 w-4" /> Outcome</button>
            <button type="button" disabled={!cosDirty || rows.some((r) => !r.code.trim() || r.statement.trim().length < 5) || saveCos.isPending} onClick={() => saveCos.mutate()} className={btnPrimary}><Save className="h-4 w-4" /> Save</button>
          </div>}>
            {rows.length === 0 ? <p className="py-4 text-center text-sm text-slate-500">No outcomes yet.</p> : (
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-slate-400"><th className="w-24 py-1.5">Code</th><th className="py-1.5">Students will be able to…</th><th className="w-40 py-1.5">Bloom level</th><th className="w-10" /></tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={r.id ?? `new-${i}`}>
                      <td className="py-1 pr-2"><input value={r.code} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, code: e.target.value } : x)))} maxLength={12} aria-label="Code" className={`${inp} font-mono`} /></td>
                      <td className="py-1 pr-2"><input value={r.statement} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, statement: e.target.value } : x)))} maxLength={600} aria-label={`${r.code} statement`} className={inp} /></td>
                      <td className="py-1 pr-2"><select value={r.bloom ?? ""} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, bloom: (e.target.value || null) as BloomLevel | null } : x)))} aria-label={`${r.code} Bloom level`} className={inp}>
                        <option value="">—</option>{BLOOM.map((b) => <option key={b} value={b}>{b[0]!.toUpperCase() + b.slice(1)}</option>)}</select></td>
                      <td className="py-1"><button type="button" aria-label={`Remove ${r.code}`} onClick={() => setRows(rows.filter((_, j) => j !== i))} className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
          {cosDirty ? <p className="rounded-xl bg-amber-50 px-4 py-2.5 text-sm text-amber-800">Save the course outcomes before mapping them.</p> : saved.length > 0 && (
            <Panel title="Mapping" action={<button type="button" disabled={saveMap.isPending} onClick={() => saveMap.mutate()} className={btnPrimary}><Save className="h-4 w-4" /> Save mapping</button>}>
              {d.programme_outcomes.length === 0 ? (
                <p className="text-sm text-slate-500">This programme has no outcomes yet. Add them in <Link href="/college/outcomes" className="font-semibold text-brand-700 hover:underline">Programme Outcomes</Link>.</p>
              ) : (
                <div className="overflow-x-auto">
                  <p className="mb-2 text-sm font-semibold text-ink-900">CO-PO matrix <span className="font-normal text-slate-400">· 3 high, 2 medium, 1 low</span></p>
                  <table className="w-full min-w-[560px] text-sm">
                    <thead><tr className="bg-slate-50 text-xs font-semibold text-slate-500"><th className="rounded-l-xl px-3 py-2 text-left">Course outcome</th>
                      {d.programme_outcomes.map((p, i) => <th key={p.id} title={p.statement} className={`px-1 py-2 text-center font-mono ${i === d.programme_outcomes.length - 1 ? "rounded-r-xl" : ""}`}>{p.code}</th>)}</tr></thead>
                    <tbody>
                      {saved.map((co) => (
                        <tr key={co.id}>
                          <td className="px-3 py-1.5" title={co.statement}><b className="font-mono text-xs">{co.code}</b> <span className="text-slate-600">{co.statement.slice(0, 40)}{co.statement.length > 40 ? "…" : ""}</span></td>
                          {d.programme_outcomes.map((p) => {
                            const k = `${co.id}:${p.id}`;
                            return <td key={p.id} className="px-1 py-1.5 text-center">
                              <select value={matrix[k] ?? 0} onChange={(e) => setMatrix({ ...matrix, [k]: Number(e.target.value) })} aria-label={`${co.code} to ${p.code}`}
                                className={`h-8 w-12 rounded-lg border text-center text-xs ${matrix[k] ? "border-brand-300 bg-brand-50 font-semibold" : "border-slate-200 text-slate-400"}`}>
                                <option value={0}>–</option><option value={1}>1</option><option value={2}>2</option><option value={3}>3</option>
                              </select>
                            </td>;
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="mb-2 mt-5 text-sm font-semibold text-ink-900">What each assessment tests</p>
              {d.components.length === 0 ? <p className="text-sm text-slate-500">This course has no assessment components yet.</p> : (
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-slate-100">
                    {d.components.map((c) => (
                      <tr key={c.id}>
                        <td className="w-1/3 py-2"><span className="font-medium text-ink-900">{c.name}</span><span className="block text-xs text-slate-400">{c.part} · out of {c.max_marks}</span></td>
                        <td className="py-2"><div className="flex flex-wrap gap-3">
                          {saved.map((co) => (
                            <label key={co.id} className="flex items-center gap-1.5 text-xs font-medium text-ink-800">
                              <input type="checkbox" checked={(tests[c.id] ?? []).includes(co.id)}
                                onChange={(e) => setTests({ ...tests, [c.id]: e.target.checked ? [...(tests[c.id] ?? []), co.id] : (tests[c.id] ?? []).filter((x) => x !== co.id) })} />
                              <span className="font-mono">{co.code}</span>
                            </label>
                          ))}
                        </div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>
          )}
        </>
      )}
      <Toast message={toast} />
    </div>
  );
}
