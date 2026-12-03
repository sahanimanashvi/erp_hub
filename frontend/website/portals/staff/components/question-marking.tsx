"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api, type HomeworkAttachment, type HomeworkSubmission, type HomeworkTask } from "@skolar/api";
import { CheckCircle2, FileText, ImageIcon, Loader2, Sparkles } from "lucide-react";

/** One hand-in marked question by question.
 *
 *  Each question shows the student's answer beside it — typed text and the
 *  pages uploaded for that question — with its mark in an editable box. The box
 *  starts at the mark as it stands (the AI's, or the teacher's own if they have
 *  saved one), so checking the AI's work is reading down the list and changing
 *  only what is wrong. Saving recomputes the total, marks the hand-in reviewed
 *  and tells the student.
 *
 *  Keyed by the parent on the AI and review timestamps, so a mark that lands
 *  while the drawer is open refills the boxes rather than leaving them blank. */
export function QuestionMarking({
  task, sub, onPreview, onSaved, notify,
}: {
  task: HomeworkTask;
  sub: HomeworkSubmission;
  onPreview: (f: HomeworkAttachment) => void;
  /** Refresh whatever lists this hand-in appears in. */
  onSaved: () => void;
  notify: (m: string) => void;
}) {
  const questions = task.questions ?? [];
  const results = new Map((sub.question_results ?? []).map((r) => [r.question_id, r]));
  const answers = new Map((sub.answers ?? []).map((a) => [a.question_id, a]));
  const [marks, setMarks] = useState<Record<string, string>>(() =>
    Object.fromEntries(questions.map((q) => {
      const m = results.get(q.id!)?.marks;
      return [q.id!, m == null ? "" : String(m)];
    })));
  const [notes, setNotes] = useState<Record<string, string>>(() =>
    Object.fromEntries(questions.map((q) => [q.id!, results.get(q.id!)?.feedback ?? ""])));
  const [overall, setOverall] = useState(sub.feedback ?? sub.ai_feedback ?? "");

  // A box is wrong when it is empty, not a number, or above that question's marks.
  const invalid = questions.findIndex((q) => {
    const v = marks[q.id!]?.trim() ?? "";
    const n = Number(v);
    return v === "" || Number.isNaN(n) || n < 0 || n > q.marks;
  });
  const total = questions.reduce((n, q) => n + (Number(marks[q.id!]) || 0), 0);
  const outOf = questions.reduce((n, q) => n + q.marks, 0);

  const saveMut = useMutation({
    mutationFn: () => api.setHomeworkQuestionMarks(sub.id, {
      questions: questions.map((q) => ({ question_id: q.id!, marks: Number(marks[q.id!]), feedback: notes[q.id!]?.trim() || null })),
      feedback: overall.trim() || null,
    }),
    onSuccess: (r) => {
      onSaved();
      notify(`Saved — ${sub.student_name ?? "the student"} now has ${r.grade}.`);
    },
    onError: (e: Error) => notify(e.message || "Couldn't save the marks — try again."),
  });

  return (
    <div className="mt-3">
      <ol className="space-y-2.5">
        {questions.map((q, i) => {
          const a = answers.get(q.id!);
          const r = results.get(q.id!);
          const edited = r?.by === "teacher" && r.ai_marks != null && r.ai_marks !== r.marks;
          return (
            <li key={q.id} className="rounded-lg border border-slate-100 bg-slate-50/60 p-3">
              <div className="flex items-start gap-3">
                <p className="min-w-0 flex-1 text-sm font-medium text-ink-800">
                  <span className="mr-1.5 font-bold text-slate-500">Q{i + 1}.</span>{q.text}
                </p>
                <span className="inline-flex h-8 shrink-0 items-center rounded-lg border border-slate-200 bg-white focus-within:border-brand-500">
                  <input
                    value={marks[q.id!] ?? ""}
                    onChange={(e) => setMarks((m) => ({ ...m, [q.id!]: e.target.value }))}
                    inputMode="decimal"
                    aria-label={`Marks for question ${i + 1}`}
                    className="h-full w-12 rounded-l-lg bg-transparent px-2 text-right text-sm font-semibold tabular-nums outline-none"
                  />
                  <span className="pr-2 text-sm text-slate-400">/ {q.marks}</span>
                </span>
              </div>
              {a && (a.text || a.attachments.length > 0) ? (
                <div className="mt-2 rounded-md bg-white px-2.5 py-2">
                  {a.text && <p className="whitespace-pre-wrap text-sm text-ink-700">{a.text}</p>}
                  {a.attachments.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-2">
                      {a.attachments.map((f, j) => (
                        <button
                          key={`${f.name}-${j}`}
                          onClick={() => onPreview(f)}
                          title={`Preview ${f.name}`}
                          className="inline-flex items-center gap-1.5 rounded-md px-1 text-sm font-medium text-brand-700 transition hover:bg-brand-50 hover:underline"
                        >
                          {f.type.startsWith("image/") ? <ImageIcon className="h-4 w-4" /> : <FileText className="h-4 w-4" />} {f.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <p className="mt-1.5 text-xs italic text-slate-400">Not answered</p>
              )}
              {r?.ai_marks != null && (
                <p className="mt-1.5 flex items-center gap-1 text-xs text-violet-700">
                  <Sparkles className="h-3 w-3 shrink-0" />
                  AI gave {r.ai_marks}/{q.marks}{edited ? " — you changed it" : ""}
                </p>
              )}
              <input
                value={notes[q.id!] ?? ""}
                onChange={(e) => setNotes((n) => ({ ...n, [q.id!]: e.target.value }))}
                placeholder="Note on this answer (optional)"
                className="mt-1.5 h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-brand-500"
              />
            </li>
          );
        })}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="inline-flex h-9 items-center rounded-lg bg-ink-900/5 px-3 text-sm font-bold tabular-nums text-ink-800">
          Total {Number(total.toFixed(2))}/{outOf}
        </span>
        <input
          value={overall}
          onChange={(e) => setOverall(e.target.value)}
          placeholder="Overall feedback for the student"
          className="h-9 min-w-[12rem] flex-1 rounded-lg border border-slate-200 px-2.5 text-sm outline-none focus:border-brand-500"
        />
        <button
          onClick={() => saveMut.mutate()}
          disabled={saveMut.isPending || invalid >= 0}
          title={invalid >= 0 ? `Question ${invalid + 1} needs a mark from 0 to ${questions[invalid]!.marks}` : undefined}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-3 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"
        >
          {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
          {sub.status === "reviewed" ? "Update marks" : "Save marks"}
        </button>
      </div>
      {invalid >= 0 && (
        <p className="mt-1.5 text-xs text-slate-500">Question {invalid + 1} needs a mark from 0 to {questions[invalid]!.marks} before saving.</p>
      )}
    </div>
  );
}
