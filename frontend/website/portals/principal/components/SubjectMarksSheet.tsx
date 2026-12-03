"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ExamMarkRow } from "@skolar/api";
import { Loader2, Save, UserX } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type Draft = { marks: string; absent: boolean; remarks: string };

/** A readable sentence out of an API failure — a 422's reason sits in details. */
function apiMessage(e: unknown, fallback: string): string {
  const err = (e as { error?: { message?: string; details?: { errors?: Array<{ msg?: string }> } } })?.error;
  const first = err?.details?.errors?.find((x) => x?.msg)?.msg;
  if (first) return first;
  return err?.message || (e instanceof Error ? e.message : fallback);
}

function sortRows(rows: ExamMarkRow[], by: string): ExamMarkRow[] {
  const arr = [...rows];
  const num = { numeric: true } as const;
  if (by === "Roll No") arr.sort((a, b) => (a.roll_no ?? "").localeCompare(b.roll_no ?? "", undefined, num));
  else if (by === "Admission No") arr.sort((a, b) => (a.admission_no ?? "").localeCompare(b.admission_no ?? "", undefined, num));
  else arr.sort((a, b) => (a.student_name ?? "").localeCompare(b.student_name ?? ""));
  return arr;
}

/**
 * The sheet for one exam + one subject: where a paper is marked the first time
 * and where a mistyped mark is put right. It loads what is stored, edits in
 * place and writes back through the same endpoint; the grade is re-derived from
 * the exam's grading scheme on save, never typed. It took over Add Exam Result,
 * which was the same sheet, with its "entered" count (Principal BUG-103).
 *
 * Shown by Manage All Exam Result when one subject is picked (BUG-104), and
 * read-only for anyone who cannot enter marks.
 */
export function SubjectMarksSheet({ examId, subjectValue, sortBy, readOnly = false }: { examId: string; subjectValue: string; sortBy: string; readOnly?: boolean }) {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [draft, setDraft] = useState<Record<string, Draft>>({});

  const papersQ = useQuery({ queryKey: ["exam-papers", examId], queryFn: () => api.examPapers(examId), enabled: !!examId });
  // The subject select carries the subject id where the paper has one and the
  // paper id where it does not, so match on either.
  const paperId = useMemo(() => {
    const papers = papersQ.data ?? [];
    return papers.find((p) => p.subject_id === subjectValue || p.id === subjectValue)?.id ?? "";
  }, [papersQ.data, subjectValue]);

  const marksQ = useQuery({ queryKey: ["paper-marks", paperId], queryFn: () => api.paperMarks(paperId), enabled: !!paperId });

  useEffect(() => {
    if (!marksQ.data) return;
    const next: Record<string, Draft> = {};
    for (const r of marksQ.data.rows) {
      next[r.student_id] = {
        marks: r.marks_obtained === null ? "" : String(r.marks_obtained),
        absent: r.is_absent,
        remarks: r.remarks ?? "",
      };
    }
    setDraft(next);
  }, [marksQ.data]);

  const paper = marksQ.data?.paper;
  const max = paper ? Number(paper.max_marks) : 0;
  const pass = paper ? Number(paper.pass_marks) : 0;
  const rows = useMemo(() => sortRows(marksQ.data?.rows ?? [], sortBy), [marksQ.data, sortBy]);

  const bad = useMemo(() => {
    const out: Record<string, "over" | "under" | "nan"> = {};
    for (const r of rows) {
      const d = draft[r.student_id];
      if (!d || d.absent || d.marks === "") continue;
      const n = Number(d.marks);
      if (Number.isNaN(n)) out[r.student_id] = "nan";
      else if (n > max) out[r.student_id] = "over";
      else if (n < 0) out[r.student_id] = "under";
    }
    return out;
  }, [rows, draft, max]);
  const invalid = Object.keys(bad).length > 0;
  const entered = rows.filter((r) => draft[r.student_id]?.marks || draft[r.student_id]?.absent).length;

  const saveMut = useMutation({
    mutationFn: () => api.savePaperMarks(paperId, rows.map((r) => {
      const d = draft[r.student_id];
      return {
        student_id: r.student_id,
        marks_obtained: d?.absent || !d?.marks ? null : Number(d.marks),
        is_absent: !!d?.absent,
        remarks: d?.remarks || null,
      };
    })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["paper-marks", paperId] });
      qc.invalidateQueries({ queryKey: ["exam-results", examId] });
      qc.invalidateQueries({ queryKey: ["exams"] });
      notify("Marks saved. Grades follow the grading scheme");
    },
    onError: (e) => notify(apiMessage(e, "Couldn't update the result")),
  });

  if (!paperId) {
    return (
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <p className="px-4 py-10 text-center text-sm text-slate-400">
          {papersQ.isLoading ? "Loading the datesheet…" : "That subject is not on this exam's datesheet."}
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-slate-100 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
        <h2 className="font-semibold text-ink-900">
          {paper?.subject_name || "Subject"}
          <span className="ml-2 text-sm font-normal text-slate-400">max {max} · pass {pass}</span>
        </h2>
        <span className={`text-sm ${rows.length && entered === rows.length ? "font-semibold text-emerald-600" : "text-slate-500"}`} data-testid="marks-entered">{entered}/{rows.length} entered</span>
      </div>

      {marksQ.isLoading ? (
        <p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading the result…</p>
      ) : rows.length === 0 ? (
        <p className="px-5 py-12 text-center text-sm text-slate-400">No students in this section.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-5 py-3">#</th>
                  <th className="px-5 py-3">Student</th>
                  <th className="px-5 py-3">Roll No</th>
                  <th className="px-5 py-3">Marks</th>
                  <th className="px-5 py-3">Absent</th>
                  <th className="px-5 py-3">Grade</th>
                  <th className="px-5 py-3">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {rows.map((r, i) => {
                  const d = draft[r.student_id] ?? { marks: "", absent: false, remarks: "" };
                  const n = d.marks === "" ? null : Number(d.marks);
                  const failing = !d.absent && n !== null && n < pass;
                  return (
                    <tr key={r.student_id} className="hover:bg-slate-50/50">
                      <td className="px-5 py-2.5 text-slate-500">{i + 1}</td>
                      <td className="px-5 py-2.5 font-medium text-ink-800">{r.student_name ?? "—"}</td>
                      <td className="px-5 py-2.5 text-ink-700">{r.roll_no ?? r.admission_no ?? "—"}</td>
                      <td className="px-5 py-2.5">
                        <input
                          type="number" min={0} max={max} step="0.5"
                          value={d.marks}
                          disabled={readOnly || d.absent}
                          onChange={(e) => setDraft((s) => ({ ...s, [r.student_id]: { ...d, marks: e.target.value } }))}
                          aria-invalid={bad[r.student_id] ? true : undefined}
                          className={`${inp} w-24 disabled:bg-slate-50 ${bad[r.student_id] ? "border-rose-400 bg-rose-50" : ""}`}
                        />
                        {bad[r.student_id] && (
                          <p role="alert" className="mt-1 w-24 text-[11px] font-medium leading-tight text-rose-600">
                            {bad[r.student_id] === "over" ? `Max is ${max}` : bad[r.student_id] === "under" ? "Can't be negative" : "Enter a number"}
                          </p>
                        )}
                      </td>
                      <td className="px-5 py-2.5">
                        <button
                          onClick={() => setDraft((s) => ({ ...s, [r.student_id]: { ...d, absent: !d.absent, marks: "" } }))}
                          disabled={readOnly}
                          title="Mark absent"
                          className={`grid h-8 w-8 place-items-center rounded-lg border transition ${d.absent ? "border-rose-300 bg-rose-50 text-rose-600" : "border-slate-200 text-slate-400 hover:bg-slate-50"}`}
                        >
                          <UserX className="h-4 w-4" />
                        </button>
                      </td>
                      <td className="px-5 py-2.5">
                        {d.absent ? (
                          <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700">Absent</span>
                        ) : r.grade_letter ? (
                          <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${failing ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}>{r.grade_letter}</span>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-5 py-2.5">
                        <input
                          value={d.remarks}
                          onChange={(e) => setDraft((s) => ({ ...s, [r.student_id]: { ...d, remarks: e.target.value } }))}
                          placeholder={readOnly ? "" : "Optional"}
                          disabled={readOnly}
                          className={inp}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {!readOnly && <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 p-5">
            {invalid ? (
              <p role="alert" className="mr-auto text-sm font-medium text-rose-600">
                A mark is outside 0–{max}. Nothing was saved.
              </p>
            ) : (
              <p className="mr-auto text-xs text-slate-400">Grades are re-derived from the exam&apos;s grading scheme when you save.</p>
            )}
            <button
              onClick={() => saveMut.mutate()}
              disabled={invalid || saveMut.isPending}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
            >
              {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Update result
            </button>
          </div>}
        </>
      )}
      <Toast message={toast} />
    </section>
  );
}
