"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type StudentResult } from "@skolar/api";
import { Loader2, Save } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";

const inp =
  "w-full rounded-xl border border-slate-200 px-2 py-1.5 text-center text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** cell key → what the office typed. "AB" (any case) means absent. */
type Cell = { value: string; absent: boolean };
const key = (studentId: string, paperId: string) => `${studentId}|${paperId}`;

function apiMessage(e: unknown, fallback: string): string {
  const err = (e as { error?: { message?: string; details?: { errors?: Array<{ msg?: string }> } } })?.error;
  const first = err?.details?.errors?.find((x) => x?.msg)?.msg;
  if (first) return first;
  return err?.message || (e instanceof Error ? e.message : fallback);
}

function sortRows(rows: StudentResult[], by: string): StudentResult[] {
  const arr = [...rows];
  const num = { numeric: true } as const;
  if (by === "Roll No") arr.sort((a, b) => (a.roll_no ?? "").localeCompare(b.roll_no ?? "", undefined, num));
  else if (by === "Admission No") arr.sort((a, b) => (a.admission_no ?? "").localeCompare(b.admission_no ?? "", undefined, num));
  else arr.sort((a, b) => (a.student_name ?? "").localeCompare(b.student_name ?? ""));
  return arr;
}

/**
 * Every paper of one exam on a single sheet, editable in place.
 *
 * Manage All Exam Result shows it with Subject on All; one subject opens
 * SubjectMarksSheet instead (Principal BUG-104). This is the whole exam at
 * once — the view the office actually works from when a mark sheet comes back
 * from several teachers. Totals and percentages recompute as you type, and the
 * save fans the changed cells out to one request per paper, sending only the
 * students whose cell changed so an untouched paper is never rewritten.
 */
export function AllMarksSheet({ examId, sortBy, readOnly = false }: { examId: string; sortBy: string; readOnly?: boolean }) {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [draft, setDraft] = useState<Record<string, Cell>>({});
  const [dirty, setDirty] = useState<Set<string>>(new Set());

  const resultsQ = useQuery({ queryKey: ["exam-results", examId], queryFn: () => api.formalExamResults(examId), enabled: !!examId });
  const rows = useMemo(() => sortRows(resultsQ.data ?? [], sortBy), [resultsQ.data, sortBy]);
  const papers = resultsQ.data?.[0]?.subjects ?? [];
  const maxByPaper = useMemo(() => Object.fromEntries(papers.map((p) => [p.paper_id, Number(p.max_marks) || 0])), [papers]);

  // Re-seed from the server whenever the sheet reloads, so a save never carries
  // a stale cell forward.
  useEffect(() => {
    if (!resultsQ.data) return;
    const next: Record<string, Cell> = {};
    for (const r of resultsQ.data) {
      for (const s of r.subjects) {
        next[key(r.student_id, s.paper_id)] = {
          value: s.is_absent ? "AB" : s.marks_obtained === null ? "" : String(s.marks_obtained),
          absent: s.is_absent,
        };
      }
    }
    setDraft(next);
    setDirty(new Set());
  }, [resultsQ.data]);

  function edit(studentId: string, paperId: string, raw: string) {
    const k = key(studentId, paperId);
    const absent = raw.trim().toUpperCase() === "AB";
    setDraft((s) => ({ ...s, [k]: { value: raw, absent } }));
    setDirty((s) => new Set(s).add(k));
  }

  const bad = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [k, c] of Object.entries(draft)) {
      if (c.absent || c.value.trim() === "") continue;
      const paperId = k.split("|")[1]!;
      const n = Number(c.value);
      const max = maxByPaper[paperId] ?? 0;
      if (Number.isNaN(n)) out[k] = "Enter a number or AB";
      else if (n < 0) out[k] = "Can't be negative";
      else if (n > max) out[k] = `Max is ${max}`;
    }
    return out;
  }, [draft, maxByPaper]);
  const invalid = Object.keys(bad).length > 0;

  /** Live totals from the draft, so the row updates while the cell is typed. */
  function totals(r: StudentResult) {
    let obtained = 0;
    let max = 0;
    let scored = 0;
    for (const s of r.subjects) {
      const c = draft[key(r.student_id, s.paper_id)];
      if (!c) continue;
      if (c.absent) { max += Number(s.max_marks) || 0; scored += 1; continue; }
      if (c.value.trim() === "") continue;
      const n = Number(c.value);
      if (Number.isNaN(n)) continue;
      obtained += n; max += Number(s.max_marks) || 0; scored += 1;
    }
    const pct = scored && max ? Math.round((obtained / max) * 1000) / 10 : null;
    return { obtained: Math.round(obtained * 100) / 100, max, pct };
  }

  const saveMut = useMutation({
    mutationFn: async () => {
      const byPaper = new Map<string, Array<{ student_id: string; marks_obtained: number | null; is_absent: boolean }>>();
      for (const k of dirty) {
        const [studentId, paperId] = k.split("|") as [string, string];
        const c = draft[k];
        if (!c) continue;
        const list = byPaper.get(paperId) ?? [];
        list.push({
          student_id: studentId,
          marks_obtained: c.absent || c.value.trim() === "" ? null : Number(c.value),
          is_absent: c.absent,
        });
        byPaper.set(paperId, list);
      }
      for (const [paperId, marks] of byPaper) await api.savePaperMarks(paperId, marks);
      return byPaper.size;
    },
    onSuccess: (n) => {
      qc.invalidateQueries({ queryKey: ["exam-results", examId] });
      qc.invalidateQueries({ queryKey: ["paper-marks"] });
      qc.invalidateQueries({ queryKey: ["exams"] });
      notify(`Saved ✓ — ${n} paper${n === 1 ? "" : "s"} updated, grades re-derived from the grading scheme`);
    },
    onError: (e) => notify(apiMessage(e, "Couldn't save the results")),
  });

  if (resultsQ.isLoading) {
    return (
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading the exam&apos;s results…</p>
      </section>
    );
  }
  if (rows.length === 0 || papers.length === 0) {
    return (
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <p className="px-4 py-10 text-center text-sm text-slate-400">
          {rows.length === 0 ? "No students in this section." : "This exam has no datesheet yet, so there is nothing to mark."}
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-slate-100 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
        <h2 className="font-semibold text-ink-900">All subjects<span className="ml-2 text-sm font-normal text-slate-400">{papers.length} paper{papers.length === 1 ? "" : "s"} · {rows.length} students</span></h2>
        {!readOnly && <span className="text-xs text-slate-400">Type a mark, or <span className="font-semibold">AB</span> for an absentee.</span>}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" style={{ minWidth: 520 + papers.length * 110 }}>
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th className="px-4 py-3">Roll</th>
              <th className="px-4 py-3">Student</th>
              {papers.map((p) => (
                <th key={p.paper_id} className="px-3 py-3 text-center">
                  {p.subject}<span className="block font-normal normal-case text-slate-300">/{p.max_marks}</span>
                </th>
              ))}
              <th className="px-4 py-3 text-center">Total</th>
              <th className="px-4 py-3 text-center">%</th>
              <th className="px-4 py-3 text-center">Grade</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {rows.map((r) => {
              const t = totals(r);
              return (
                <tr key={r.student_id} className="hover:bg-slate-50/50">
                  <td className="px-4 py-2 text-slate-500">{r.roll_no ?? r.admission_no ?? "—"}</td>
                  <td className="px-4 py-2 font-medium text-ink-800">{r.student_name ?? "—"}</td>
                  {r.subjects.map((s) => {
                    const k = key(r.student_id, s.paper_id);
                    const c = draft[k] ?? { value: "", absent: false };
                    return (
                      <td key={s.paper_id} className="px-2 py-2">
                        <input
                          value={c.value}
                          onChange={(e) => edit(r.student_id, s.paper_id, e.target.value)}
                          disabled={readOnly}
                          aria-label={`${r.student_name} — ${s.subject}`}
                          aria-invalid={bad[k] ? true : undefined}
                          className={`${inp} ${bad[k] ? "border-rose-400 bg-rose-50" : c.absent ? "bg-rose-50 text-rose-600" : ""}`}
                        />
                        {bad[k] && <p role="alert" className="mt-0.5 text-[11px] font-medium leading-tight text-rose-600">{bad[k]}</p>}
                      </td>
                    );
                  })}
                  <td className="px-4 py-2 text-center font-semibold text-ink-800">{t.obtained}<span className="text-xs font-normal text-slate-400">/{t.max}</span></td>
                  <td className="px-4 py-2 text-center text-slate-700">{t.pct === null ? "—" : `${t.pct}%`}</td>
                  <td className="px-4 py-2 text-center">{r.grade_letter ? <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-semibold text-brand-700">{r.grade_letter}</span> : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!readOnly && <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 p-5">
        {invalid ? (
          <p role="alert" className="mr-auto text-sm font-medium text-rose-600">A mark is outside its paper&apos;s range. Nothing was saved.</p>
        ) : (
          <p className="mr-auto text-xs text-slate-400">{dirty.size ? `${dirty.size} cell${dirty.size === 1 ? "" : "s"} changed` : "No changes yet."}</p>
        )}
        <button
          onClick={() => saveMut.mutate()}
          disabled={invalid || dirty.size === 0 || saveMut.isPending}
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
        >
          {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save all results
        </button>
      </div>}
      <Toast message={toast} />
    </section>
  );
}
