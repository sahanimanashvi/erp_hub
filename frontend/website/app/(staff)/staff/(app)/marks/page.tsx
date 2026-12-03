"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Info, Loader2, Lock, Save } from "lucide-react";
import { api, type ExamMarkRow, type ExamRecord } from "@skolar/api";
import { Card } from "@staff/components/ui";
import { Toast, useToast } from "@staff/components/actions";
import { useMyClasses } from "@staff/lib/my-classes";

/**
 * Marks Entry — the formal exam marks for the subjects you teach.
 *
 * The exams of your classes (set for one of your sections, or for its whole
 * class), then a paper, then its mark sheet. The server decides whose marks you
 * may enter: the students of the sections where you teach that subject, or the
 * ones you are class teacher of. An exam whose marks are locked, or whose
 * results are published, opens read-only — the principal unlocks it for a
 * correction. Grades come from the school's grading scheme when you save.
 */

const inp =
  "rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type Draft = { marks: string; absent: boolean; remarks: string };

const errText = (e: unknown, fallback: string) =>
  (e as { error?: { message?: string } })?.error?.message ?? (e instanceof Error && e.message ? e.message : fallback);

export default function MarksEntryPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const mine = useMyClasses();

  // Every exam of my sections and of their classes, once each.
  const examQs = useQueries({
    queries: [
      ...mine.options.map((o) => ({ queryKey: ["formal-exams", "section", o.sectionId], queryFn: () => api.formalExams({ section_id: o.sectionId }) })),
      ...mine.classes.map((c) => ({ queryKey: ["formal-exams", "class", c.id], queryFn: () => api.formalExams({ class_id: c.id }) })),
    ],
  });
  const examsLoading = examQs.some((q) => q.isLoading);
  const exams = useMemo(() => {
    const seen = new Map<string, ExamRecord>();
    for (const q of examQs) for (const e of q.data?.items ?? []) if (e.is_enabled !== false) seen.set(e.id, e);
    return [...seen.values()].sort((a, b) => (b.start_date ?? "").localeCompare(a.start_date ?? "") || a.name.localeCompare(b.name));
  }, [examQs]);

  const [examId, setExamId] = useState("");
  const exam = exams.find((e) => e.id === examId) ?? null;
  const papersQ = useQuery({ queryKey: ["exam-papers", examId], queryFn: () => api.examPapers(examId), enabled: !!examId });
  const [paperId, setPaperId] = useState("");
  const paper = (papersQ.data ?? []).find((p) => p.id === paperId) ?? null;
  const sheetQ = useQuery({ queryKey: ["paper-marks", paperId], queryFn: () => api.paperMarks(paperId), enabled: !!paperId });

  const locked = !!exam && (!!exam.marks_locked_at || exam.result_status === "published");
  const max = paper?.max_marks ?? 0;

  const [draft, setDraft] = useState<Record<string, Draft>>({});
  useEffect(() => {
    const next: Record<string, Draft> = {};
    for (const r of sheetQ.data?.rows ?? []) {
      next[r.student_id] = { marks: r.marks_obtained == null ? "" : String(r.marks_obtained), absent: r.is_absent, remarks: r.remarks ?? "" };
    }
    setDraft(next);
  }, [sheetQ.data]);

  const rows: ExamMarkRow[] = sheetQ.data?.rows ?? [];
  const changed = rows.filter((r) => {
    const d = draft[r.student_id];
    if (!d) return false;
    const was = r.marks_obtained == null ? "" : String(r.marks_obtained);
    return d.marks.trim() !== was || d.absent !== r.is_absent || d.remarks.trim() !== (r.remarks ?? "");
  });
  const invalid = rows.find((r) => {
    const d = draft[r.student_id];
    if (!d || d.absent || d.marks.trim() === "") return false;
    const n = Number(d.marks);
    return !Number.isFinite(n) || n < 0 || n > max;
  });

  const save = useMutation({
    mutationFn: () => api.savePaperMarks(paperId, changed.map((r) => {
      const d = draft[r.student_id]!;
      return {
        student_id: r.student_id,
        is_absent: d.absent,
        marks_obtained: d.absent || d.marks.trim() === "" ? null : Number(d.marks),
        remarks: d.remarks.trim() || null,
      };
    })),
    onSuccess: (sheet) => {
      qc.setQueryData(["paper-marks", paperId], sheet);
      qc.invalidateQueries({ queryKey: ["formal-exams"] });
      notify(`Saved ${changed.length} mark${changed.length === 1 ? "" : "s"}`);
    },
    onError: (e) => notify(errText(e, "Couldn't save the marks")),
  });

  const set = (id: string, patch: Partial<Draft>) => setDraft((d) => ({ ...d, [id]: { ...d[id]!, ...patch } }));

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Marks Entry</h1>
        <p className="mt-1 text-sm text-slate-500">Enter exam marks for the subjects you teach. Grades follow the school&apos;s grading scheme.</p>
      </div>

      {mine.notLinked ? (
        <Card><p className="text-sm text-slate-500">Your login isn&apos;t linked to a staff record yet. Ask the school office to link it.</p></Card>
      ) : (
        <>
          <Card className="mb-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="exam" className="text-xs font-semibold text-slate-500">Exam</label>
                <select id="exam" value={examId} onChange={(e) => { setExamId(e.target.value); setPaperId(""); }} className={inp} disabled={mine.isLoading || examsLoading}>
                  <option value="">{mine.isLoading || examsLoading ? "Loading exams…" : exams.length ? "Select an exam…" : "No exams for your classes yet"}</option>
                  {exams.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="paper" className="text-xs font-semibold text-slate-500">Subject paper</label>
                <select id="paper" value={paperId} onChange={(e) => setPaperId(e.target.value)} className={inp} disabled={!examId || papersQ.isLoading}>
                  <option value="">{!examId ? "Select an exam first" : papersQ.isLoading ? "Loading…" : (papersQ.data ?? []).length ? "Select a subject…" : "This exam has no papers yet"}</option>
                  {(papersQ.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.subject_name} · out of {p.max_marks}</option>)}
                </select>
              </div>
            </div>
          </Card>

          {paperId && (
            <Card className="p-0">
              {sheetQ.isLoading ? (
                <p className="flex items-center justify-center gap-2 py-14 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading the mark sheet…</p>
              ) : sheetQ.isError ? (
                <p className="py-12 text-center text-sm text-rose-600">{errText(sheetQ.error, "Couldn't load the mark sheet.")}</p>
              ) : rows.length === 0 ? (
                <p className="py-12 text-center text-sm text-slate-500">You don&apos;t mark {paper?.subject_name ?? "this subject"} for any section sitting this exam.</p>
              ) : (
                <>
                  {locked && (
                    <p className="flex items-center gap-2 border-b border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                      <Lock className="h-4 w-4" />
                      {exam?.result_status === "published" ? "Results are published, so these marks are final." : "The principal has locked these marks."} Ask the principal to unlock them for a correction.
                    </p>
                  )}
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                          <th className="px-4 py-3 font-semibold">Student</th>
                          <th className="px-3 py-3 font-semibold">Marks (/{max})</th>
                          <th className="px-3 py-3 font-semibold">Absent</th>
                          <th className="px-3 py-3 font-semibold">Grade</th>
                          <th className="px-4 py-3 font-semibold">Remarks</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-50">
                        {rows.map((r) => {
                          const d = draft[r.student_id] ?? { marks: "", absent: false, remarks: "" };
                          const n = Number(d.marks);
                          const bad = !d.absent && d.marks.trim() !== "" && (!Number.isFinite(n) || n < 0 || n > max);
                          return (
                            <tr key={r.student_id}>
                              <td className="px-4 py-2.5">
                                <p className="font-medium text-ink-800">{r.student_name}</p>
                                <p className="text-xs text-slate-400">{r.roll_no ? `Roll ${r.roll_no}` : r.admission_no}</p>
                              </td>
                              <td className="px-3 py-2.5">
                                <input
                                  aria-label={`Marks for ${r.student_name}`}
                                  inputMode="decimal"
                                  value={d.absent ? "" : d.marks}
                                  disabled={locked || d.absent}
                                  onChange={(e) => set(r.student_id, { marks: e.target.value.replace(/[^\d.]/g, "") })}
                                  className={`${inp} w-24 py-1.5 ${bad ? "border-rose-400" : ""}`}
                                />
                              </td>
                              <td className="px-3 py-2.5">
                                <input type="checkbox" aria-label={`${r.student_name} absent`} checked={d.absent} disabled={locked} onChange={(e) => set(r.student_id, { absent: e.target.checked })} />
                              </td>
                              <td className="px-3 py-2.5 font-semibold text-ink-700">{r.grade_letter ?? "—"}</td>
                              <td className="px-4 py-2.5">
                                <input aria-label={`Remarks for ${r.student_name}`} value={d.remarks} disabled={locked} maxLength={255} onChange={(e) => set(r.student_id, { remarks: e.target.value })} className={`${inp} w-full min-w-[10rem] py-1.5`} />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex flex-col-reverse items-center gap-3 border-t border-slate-100 p-4 sm:flex-row sm:justify-between">
                    <p className="flex items-center gap-1.5 text-xs text-slate-500">
                      <Info className="h-3.5 w-3.5" />
                      {invalid ? `${invalid.student_name}: marks must be between 0 and ${max}.` : "A blank mark is “not marked yet”, not zero."}
                    </p>
                    <button
                      type="button"
                      onClick={() => save.mutate()}
                      disabled={locked || save.isPending || changed.length === 0 || !!invalid}
                      className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50 sm:w-auto"
                    >
                      {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                      {changed.length ? `Save ${changed.length} change${changed.length === 1 ? "" : "s"}` : "Save"}
                    </button>
                  </div>
                </>
              )}
            </Card>
          )}
        </>
      )}
      <Toast message={toast} />
    </>
  );
}
