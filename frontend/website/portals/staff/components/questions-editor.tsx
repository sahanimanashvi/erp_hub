"use client";

import type { AiAssignmentQuestion, HomeworkQuestion } from "@skolar/api";
import { KeyRound, ListChecks, Plus, Trash2 } from "lucide-react";

const inp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** A blank question, ready to type into. */
export function blankQuestion(): HomeworkQuestion {
  return { text: "", marks: 1, answer: "", options: [] };
}

/** An AI draft's questions as the editor holds them — the answer guide becomes
 *  each question's expected answer, which only the teacher and the AI marker see. */
export function fromAiDraft(questions: AiAssignmentQuestion[]): HomeworkQuestion[] {
  return questions.map((q) => ({
    text: q.question,
    marks: q.marks,
    answer: q.answer_guide ?? "",
    options: q.type === "mcq" ? q.options : [],
  }));
}

/** The questions that will actually be saved: blank ones are left out. */
export function filledQuestions(questions: HomeworkQuestion[]): HomeworkQuestion[] {
  return questions
    .filter((q) => q.text.trim())
    .map((q) => ({ ...q, text: q.text.trim(), options: (q.options ?? []).map((o) => o.trim()).filter(Boolean) }));
}

/** What stops these questions being saved, if anything. */
export function questionsProblem(questions: HomeworkQuestion[]): string | null {
  const bad = filledQuestions(questions).findIndex((q) => !(Number(q.marks) >= 1));
  return bad >= 0 ? `Question ${bad + 1} needs marks of 1 or more.` : null;
}

/** The questions a class answers one by one, each with its marks and the
 *  expected answer the AI marks against.
 *
 *  Students answer and upload per question and hand the whole set in at once;
 *  the AI marks each answer on its own, and the teacher can change any
 *  question's mark afterwards. Leaving the list empty keeps the older shape —
 *  one piece of work, one overall mark. */
export function QuestionsEditor({ value, onChange }: { value: HomeworkQuestion[]; onChange: (q: HomeworkQuestion[]) => void }) {
  const total = filledQuestions(value).reduce((n, q) => n + (Number(q.marks) || 0), 0);
  const set = (i: number, patch: Partial<HomeworkQuestion>) =>
    onChange(value.map((q, j) => (j === i ? { ...q, ...patch } : q)));

  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
        <label className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
          <ListChecks className="h-4 w-4 text-brand-600" /> Questions
        </label>
        {value.length > 0 && <span className="text-xs font-semibold text-slate-500">{value.length} question{value.length === 1 ? "" : "s"} · {total} marks</span>}
      </div>
      {value.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-200 px-4 py-3 text-xs leading-relaxed text-slate-500">
          No questions — students hand in one piece of work and get one mark. Add questions to have them answer and upload
          each one separately, and to have the AI mark each answer on its own.
        </p>
      ) : (
        <ol className="space-y-3">
          {value.map((q, i) => (
            <li key={q.id ?? `new-${i}`} className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
              <div className="flex items-start gap-2">
                <span className="mt-2 w-6 shrink-0 text-sm font-bold text-slate-500">Q{i + 1}</span>
                <textarea
                  value={q.text}
                  onChange={(e) => set(i, { text: e.target.value })}
                  placeholder="The question, as the student reads it"
                  rows={2}
                  className={`${inp} bg-white`}
                />
                <div className="w-20 shrink-0">
                  <input
                    type="number" min={1} max={1000}
                    value={q.marks}
                    onChange={(e) => set(i, { marks: Number(e.target.value) })}
                    aria-label={`Marks for question ${i + 1}`}
                    className={`${inp} bg-white px-2.5 text-center tabular-nums`}
                  />
                  <p className="mt-0.5 text-center text-[11px] text-slate-400">marks</p>
                </div>
                <button
                  type="button"
                  onClick={() => onChange(value.filter((_, j) => j !== i))}
                  title="Remove this question"
                  aria-label={`Remove question ${i + 1}`}
                  className="mt-1.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <div className="ml-8 mr-[7.5rem] mt-2 space-y-2 max-sm:mr-0">
                {(q.options?.length ?? 0) > 0 && (
                  <textarea
                    value={(q.options ?? []).join("\n")}
                    onChange={(e) => set(i, { options: e.target.value.split("\n") })}
                    rows={Math.min(q.options?.length ?? 2, 6)}
                    aria-label={`Choices for question ${i + 1}, one per line`}
                    className={`${inp} bg-white text-[13px]`}
                  />
                )}
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-amber-500" />
                  <textarea
                    value={q.answer ?? ""}
                    onChange={(e) => set(i, { answer: e.target.value })}
                    placeholder="Expected answer — only you and the AI marker see this"
                    rows={2}
                    className={`${inp} bg-amber-50/40 pl-9 text-[13px]`}
                  />
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
      <button
        type="button"
        onClick={() => onChange([...value, blankQuestion()])}
        className="mt-2 inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:border-brand-300 hover:text-brand-700"
      >
        <Plus className="h-4 w-4" /> Add question
      </button>
    </div>
  );
}
