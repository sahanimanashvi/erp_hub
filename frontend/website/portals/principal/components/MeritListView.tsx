"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, type ExamAwardsResult } from "@skolar/api";
import { Award, FileSpreadsheet, Printer, Trophy, X } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { printIsolated } from "@principal/lib/print";
import { btnGhost, btnPrimary, downloadCsv, errText, Failed, Field, inp, Loading, Panel, Select } from "@principal/lib/ledger-ui";

/**
 * The Merit list tab of Exam Analysis (Principal BUG-114): an exam ranked across the whole class (every section that sat it), with each student's rank in their
 * own section beside it, and the topper of every subject. Awards turn the result into achievements on the students'
 * records: the top places, subject toppers and distinctions.
 */

export function MeritListView({ examId }: { examId: string }) {
  const [toast, notify] = useToast();
  const [section, setSection] = useState("");
  const [top, setTop] = useState("");
  const [awarding, setAwarding] = useState(false);
  const q = useQuery({ queryKey: ["merit-list", examId], queryFn: () => api.meritList(examId), enabled: !!examId });
  const d = q.data;
  const rows = (d?.rows ?? []).filter((r) => (!section || r.section === section) && (!top || (r.class_rank ?? 9999) <= Number(top)));

  return (
    <div className="w-full space-y-5">
      {d && (
        <Panel>
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] print:hidden">
          <Field label="Section">
            <Select value={section} onChange={setSection}>
              <option value="">Whole class</option>
              {(d?.sections ?? []).map((s) => <option key={s} value={s}>{s}</option>)}
            </Select>
          </Field>
          <Field label="Show">
            <Select value={top} onChange={setTop}>
              <option value="">Everyone</option>
              <option value="3">Top 3</option>
              <option value="10">Top 10</option>
              <option value="25">Top 25</option>
            </Select>
          </Field>
          {rows.length > 0 && (
            <div className="flex items-end">
              <button
                type="button"
                className={btnGhost}
                onClick={() => downloadCsv(`merit-list-${d!.exam_name}-${d!.class_name ?? ""}`, ["Class rank", "Section rank", "Student", "Adm no", "Section", ...d!.subjects, "Total", "Out of", "%", "Grade", "Result"],
                  rows.map((r) => [r.class_rank, r.section_rank, r.name, r.admission_no, r.section, ...d!.subjects.map((s) => r.subjects[s] ?? (s in r.subjects ? "AB" : "")), r.total, r.max, r.percentage, r.grade, r.passed ? "Pass" : "Fail"]))}
              >
                <FileSpreadsheet className="h-4 w-4" /> Excel
              </button>
              {/* Only the list prints, the whole width of the page (Principal BUG-113). */}
              <button type="button" onClick={() => printIsolated()} className={`${btnGhost} ml-2`}><Printer className="h-4 w-4" /> Print</button>
              <button type="button" onClick={() => setAwarding(true)} className={`${btnPrimary} ml-2`}><Award className="h-4 w-4" /> Give awards</button>
            </div>
          )}
        </div>
        </Panel>
      )}
      {!examId ? null : q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <div className="print-root merit-print space-y-5">
          <style>{`@media print { @page { size: A4 landscape; margin: 10mm; } .merit-print table { min-width: 0 !important; font-size: 10px; } .merit-print th, .merit-print td { padding: 3px 5px !important; } }`}</style>
          <div>
            <h2 className="text-lg font-bold text-ink-900">Merit list · {d.exam_name} · {d.class_name ?? ""}</h2>
            <p className="text-sm text-slate-500">
              {d.sections.length > 1 ? `Sections ${d.sections.join(", ")} ranked together` : d.sections.length ? `Section ${d.sections[0]}` : ""}
              {!d.published && " · results not yet published to families"}
            </p>
          </div>
          {d.subject_toppers.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {d.subject_toppers.map((t) => (
                <div key={t.subject} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-slate-500"><Trophy className="h-3.5 w-3.5 text-accent-500" /> {t.subject}</p>
                  <p className="mt-1 font-bold text-ink-900">{t.students.join(", ")}</p>
                  <p className="text-xs text-slate-400">{t.marks} / {t.max}</p>
                </div>
              ))}
            </div>
          )}
          <Panel>
            {rows.length === 0 ? <p className="py-8 text-center text-sm text-slate-500">No results yet.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500" style={{ printColorAdjust: "exact" }}>
                      <th className="rounded-l-xl px-3 py-3">Rank</th>
                      <th className="px-3 py-3">Student</th>
                      <th className="px-3 py-3">Section</th>
                      {d.subjects.map((s) => <th key={s} className="px-3 py-3 text-right">{s}</th>)}
                      <th className="px-3 py-3 text-right">Total</th>
                      <th className="px-3 py-3 text-right">%</th>
                      <th className="px-3 py-3">Grade</th>
                      <th className="rounded-r-xl px-3 py-3">Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((r) => (
                      <tr key={r.student_id} className={r.class_rank && r.class_rank <= 3 ? "bg-amber-50/40" : ""}>
                        <td className="px-3 py-2.5">
                          <span className="font-bold text-ink-900">{r.class_rank ?? "—"}</span>
                          {d.sections.length > 1 && r.section_rank && <span className="block text-[11px] text-slate-400">{r.section_rank} in {r.section}</span>}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="font-medium text-ink-900">{r.name}</span>
                          <span className="block text-xs text-slate-400">{r.admission_no}</span>
                        </td>
                        <td className="px-3 py-2.5">{r.section ?? "—"}</td>
                        {d.subjects.map((s) => (
                          <td key={s} className="px-3 py-2.5 text-right tabular-nums">{s in r.subjects ? r.subjects[s] ?? <span className="text-xs text-rose-600">AB</span> : "—"}</td>
                        ))}
                        <td className="px-3 py-2.5 text-right tabular-nums">{r.total} / {r.max}</td>
                        <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{r.percentage ?? "—"}</td>
                        <td className="px-3 py-2.5">
                          {r.grade ?? "—"}
                        </td>
                        <td className={`px-3 py-2.5 text-xs font-semibold ${r.percentage === null ? "text-slate-400" : r.passed ? "text-emerald-600" : "text-rose-600"}`}>{r.percentage === null ? "—" : r.passed ? "Pass" : "Fail"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}
      {awarding && d && <Awards examId={examId} title={`${d.exam_name} · ${d.class_name ?? ""}`} onClose={() => setAwarding(false)} onDone={(m) => { setAwarding(false); notify(m); }} />}
      <Toast message={toast} />
    </div>
  );
}

function Awards({ examId, title, onClose, onDone }: { examId: string; title: string; onClose: () => void; onDone: (m: string) => void }) {
  const [topN, setTopN] = useState(3);
  const [toppers, setToppers] = useState(true);
  const [dist, setDist] = useState("90");
  const [preview, setPreview] = useState<ExamAwardsResult | null>(null);
  const [err, setErr] = useState("");
  const body = (dry: boolean) => ({ exam_id: examId, top_n: topN, subject_toppers: toppers, distinction_pct: dist ? Number(dist) : null, dry_run: dry });
  const check = useMutation({ mutationFn: () => api.examAwards(body(true)), onSuccess: (r) => { setPreview(r); setErr(""); }, onError: (e) => setErr(errText(e, "Could not work out the awards")) });
  const save = useMutation({
    mutationFn: () => api.examAwards(body(false)),
    onSuccess: (r) => onDone(r.saved ? `${r.awards.length} awards recorded as achievements` : "Every award was already recorded"),
    onError: (e) => setErr(errText(e, "Could not record the awards")),
  });
  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40" role="dialog" aria-modal="true" aria-label="Give awards">
      <div className="h-full w-full overflow-y-auto bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-bold text-ink-900">Give awards</h2>
            <p className="text-sm text-slate-500">{title}. Recorded as achievements on each student&apos;s record and portfolio.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <Field label="Top places">
            <select value={topN} onChange={(e) => { setTopN(Number(e.target.value)); setPreview(null); }} className={inp}>
              {[0, 1, 2, 3, 5, 10].map((n) => <option key={n} value={n}>{n === 0 ? "None" : `Top ${n}`}</option>)}
            </select>
          </Field>
          <Field label="Distinction at (%)" hint="Blank for none">
            <input type="number" min={50} max={100} value={dist} onChange={(e) => { setDist(e.target.value); setPreview(null); }} className={inp} />
          </Field>
          <label className="flex items-center gap-2 self-end pb-3 text-sm text-ink-800">
            <input type="checkbox" checked={toppers} onChange={(e) => { setToppers(e.target.checked); setPreview(null); }} /> Subject toppers
          </label>
        </div>
        {preview && (
          <div className="mt-4 rounded-xl bg-slate-50 p-3">
            {preview.awards.length === 0 ? (
              <p className="text-sm text-slate-500">Nothing new to award{preview.already ? ` (${preview.already} already recorded)` : ""}.</p>
            ) : (
              <ul className="max-h-60 space-y-1 overflow-y-auto text-sm">
                {preview.awards.map((a, i) => (
                  <li key={i} className="flex justify-between gap-3"><span><b className="text-ink-900">{a.name}</b> · {a.title}</span><span className="shrink-0 text-xs text-slate-500">{a.note}</span></li>
                ))}
              </ul>
            )}
            {preview.already > 0 && preview.awards.length > 0 && <p className="mt-2 text-xs text-slate-500">{preview.already} already recorded and skipped.</p>}
          </div>
        )}
        {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          {!preview ? (
            <button type="button" disabled={check.isPending} onClick={() => check.mutate()} className={btnPrimary}>Show the awards</button>
          ) : (
            <button type="button" disabled={save.isPending || !preview.awards.length} onClick={() => save.mutate()} className={btnPrimary}>Record {preview.awards.length} awards</button>
          )}
        </div>
      </div>
    </div>
  );
}
