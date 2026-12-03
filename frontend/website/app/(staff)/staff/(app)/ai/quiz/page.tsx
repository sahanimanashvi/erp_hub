"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type AiQuizQuestion, type OnlineExam } from "@skolar/api";
import {
  BarChart3,
  CheckCircle2,
  Loader2,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { Card, EmptyState, Spinner } from "@staff/components/ui";
import { ConfirmModal, ModalShell, Toast, useToast } from "@staff/components/actions";
import {
  ClassSubjectPicker,
  Field,
  NotesPicker,
  aiErrorText,
  area,
  btnGhost,
  btnPrimary,
  inp,
  useScopeNames,
  type Scope,
} from "@staff/components/ai-kit";
import { useSectionSubjects, useMyClasses } from "@staff/lib/my-classes";

type Q = { text: string; options: string[]; correct_index: number; explanation: string };

const blank = (): Q => ({ text: "", options: ["", "", "", ""], correct_index: 0, explanation: "" });

function fmtWhen(s: string | null) {
  if (!s) return "Not scheduled";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

const STATUS_TONE: Record<string, string> = {
  draft: "bg-slate-100 text-slate-600",
  scheduled: "bg-blue-50 text-blue-700",
  live: "bg-emerald-50 text-emerald-700",
  completed: "bg-violet-50 text-violet-700",
  cancelled: "bg-rose-50 text-rose-700",
};

/**
 * AI Quiz Builder — a multiple-choice quiz for one class, written from the
 * teacher's own notes, edited here, and saved as a real online quiz the class
 * takes on its Quizzes page. Nothing reaches a student until the teacher
 * publishes it.
 */
export default function AiQuizPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const mine = useMyClasses();
  const names = useScopeNames();

  // ---- generate ----
  const [scope, setScope] = useState<Scope>({ sectionId: "", subjectId: "" });
  const option = mine.options.find((o) => o.sectionId === scope.sectionId);
  const { subjects } = useSectionSubjects(option, mine.subjectIdsBySection.get(scope.sectionId));
  const subjectName = subjects.find((s) => s.id === scope.subjectId)?.name ?? "";
  const [topic, setTopic] = useState("");
  const [notes, setNotes] = useState<string[]>([]);
  const [count, setCount] = useState(10);
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard" | "mixed">("mixed");
  const [extra, setExtra] = useState("");
  const [sources, setSources] = useState<string[]>([]);

  // ---- the draft being edited ----
  const [title, setTitle] = useState("");
  const [questions, setQuestions] = useState<Q[]>([]);
  const [duration, setDuration] = useState(20);
  const [when, setWhen] = useState("");
  const [instructions, setInstructions] = useState("");

  const genMut = useMutation({
    mutationFn: () =>
      api.aiTeacherGenerate({
        kind: "quiz", topic: topic.trim(), class_name: option?.label, subject: subjectName,
        section_id: scope.sectionId, subject_id: scope.subjectId || undefined,
        material_ids: notes, num_questions: count, difficulty, instructions: extra.trim() || undefined,
      }),
    onSuccess: (res) => {
      const d = res.draft as { title: string; questions: AiQuizQuestion[] };
      setTitle(d.title);
      setQuestions(d.questions.map((q) => ({ text: q.question, options: q.options, correct_index: q.correct_index, explanation: q.explanation })));
      setSources(res.sources.map((s) => s.title));
      notify(`Draft ready — ${d.questions.length} questions. Read them through before you save.`);
    },
    onError: (e) => notify(aiErrorText(e)),
  });

  function generate() {
    if (!scope.sectionId) return notify("Choose a class.");
    if (topic.trim().length < 2) return notify("Say what the quiz is about.");
    genMut.mutate();
  }

  const problems = useMemo(() => {
    const out: string[] = [];
    questions.forEach((q, i) => {
      if (!q.text.trim()) out.push(`Question ${i + 1} has no text.`);
      if (q.options.some((o) => !o.trim())) out.push(`Question ${i + 1} has a blank option.`);
    });
    return out;
  }, [questions]);

  const saveMut = useMutation({
    mutationFn: async (publish: boolean) => {
      const exam = await api.scheduleOnlineExam({
        section_id: scope.sectionId, subject_id: scope.subjectId || undefined, title: title.trim(),
        exam_type: "quiz", scheduled_at: when ? new Date(when).toISOString() : undefined,
        duration_mins: duration, total_marks: questions.length,
        pass_marks: Math.ceil(questions.length * 0.4), num_questions: questions.length,
        instructions: instructions.trim() || undefined, status: publish ? "scheduled" : "draft",
      });
      try {
        await api.addExamQuestionsBulk(exam.id, {
          questions: questions.map((q, i) => ({
            text: q.text.trim(), options: q.options.map((o) => o.trim()), correct_index: q.correct_index, marks: 1, position: i,
          })),
        });
      } catch (e) {
        // Never leave a quiz with no questions on the class's screen.
        await api.deleteOnlineExam(exam.id).catch(() => undefined);
        throw e;
      }
      return publish;
    },
    onSuccess: (publish) => {
      qc.invalidateQueries({ queryKey: ["my-quizzes"] });
      setQuestions([]); setTitle(""); setSources([]);
      notify(publish ? "Quiz published to the class." : "Quiz saved as a draft — publish it from the list below.");
    },
    onError: (e) => notify(aiErrorText(e)),
  });

  function save(publish: boolean) {
    if (!title.trim()) return notify("Give the quiz a title.");
    if (!questions.length) return notify("The quiz has no questions.");
    if (problems.length) return notify(problems[0]!);
    if (publish && !when) return notify("Choose when the quiz opens before publishing it.");
    saveMut.mutate(publish);
  }

  const setQ = (i: number, patch: Partial<Q>) =>
    setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));

  // ---- my quizzes ----
  const quizzesQ = useQuery({
    queryKey: ["my-quizzes"],
    queryFn: () => api.onlineExams({ exam_type: "quiz", mine_only: true }),
  });
  const [publishing, setPublishing] = useState<OnlineExam | null>(null);
  const [publishAt, setPublishAt] = useState("");
  const publishMut = useMutation({
    mutationFn: (e: OnlineExam) =>
      api.updateOnlineExam(e.id, {
        status: "scheduled",
        ...(publishAt ? { scheduled_at: new Date(publishAt).toISOString() } : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-quizzes"] });
      setPublishing(null); setPublishAt("");
      notify("Published — the class has been told.");
    },
    onError: (e) => notify(aiErrorText(e)),
  });
  const [delId, setDelId] = useState<string | null>(null);
  const delMut = useMutation({
    mutationFn: (id: string) => api.deleteOnlineExam(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["my-quizzes"] }); setDelId(null); notify("Quiz deleted."); },
    onError: (e) => notify(aiErrorText(e)),
  });
  const [resultsOf, setResultsOf] = useState<OnlineExam | null>(null);
  const resultsQ = useQuery({
    queryKey: ["quiz-results", resultsOf?.id],
    queryFn: () => api.onlineExamResults(resultsOf!.id),
    enabled: !!resultsOf,
  });

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">AI Quiz Builder</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-500">
          Draft a multiple-choice quiz from your notes, edit it, and publish it to the class&apos;s Quizzes page. Marks are worked out automatically when students submit.
        </p>
      </div>

      <div className="grid gap-6 xl:grid-cols-[380px_1fr]">
        <Card className="h-fit space-y-4">
          <h2 className="flex items-center gap-2 font-semibold text-ink-900"><Wand2 className="h-4 w-4 text-brand-600" /> Draft with AI</h2>
          <ClassSubjectPicker value={scope} onChange={(v) => { setScope(v); setNotes([]); }} requireSubject={false} />
          <Field label="Topic">
            <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Photosynthesis — light reactions" className={inp} />
          </Field>
          <NotesPicker scope={scope} selected={notes} onChange={setNotes} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Questions">
              <select className={inp} value={count} onChange={(e) => setCount(Number(e.target.value))}>
                {[5, 10, 15, 20, 25].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </Field>
            <Field label="Difficulty">
              <select className={inp} value={difficulty} onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}>
                <option value="mixed">Mixed</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option>
              </select>
            </Field>
          </div>
          <Field label="Anything else? (optional)">
            <textarea rows={2} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="e.g. Focus on diagrams; avoid trick questions." className={area} />
          </Field>
          <button onClick={generate} disabled={genMut.isPending} className={`${btnPrimary} w-full`}>
            {genMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {genMut.isPending ? "Writing the quiz…" : questions.length ? "Write a new draft" : "Generate quiz"}
          </button>
        </Card>

        <Card className="min-w-0">
          {!questions.length ? (
            <EmptyState title="No draft yet" hint="Choose a class and topic, then generate — or start from a blank question." />
          ) : (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-[1fr_140px_220px]">
                <Field label="Quiz title"><input value={title} onChange={(e) => setTitle(e.target.value)} className={inp} /></Field>
                <Field label="Minutes"><input type="number" min={1} max={600} value={duration} onChange={(e) => setDuration(Math.max(1, Number(e.target.value) || 1))} className={inp} /></Field>
                <Field label="Opens at"><input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className={inp} /></Field>
              </div>
              <Field label="Instructions for students (optional)">
                <input value={instructions} onChange={(e) => setInstructions(e.target.value)} className={inp} placeholder="e.g. One mark each. No negative marking." />
              </Field>
              {sources.length > 0 && (
                <p className="text-xs text-slate-500">Written from your notes: {sources.join(", ")}</p>
              )}
              <ol className="space-y-4">
                {questions.map((q, i) => (
                  <li key={i} className="rounded-xl border border-slate-200 p-4">
                    <div className="flex items-start gap-2">
                      <span className="mt-2.5 text-sm font-bold text-slate-400">{i + 1}.</span>
                      <textarea rows={2} value={q.text} onChange={(e) => setQ(i, { text: e.target.value })} className={area} />
                      <button onClick={() => setQuestions((qs) => qs.filter((_, j) => j !== i))} className="mt-1.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600" aria-label={`Remove question ${i + 1}`}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {q.options.map((o, k) => (
                        <label key={k} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 ${q.correct_index === k ? "border-emerald-300 bg-emerald-50" : "border-slate-200"}`}>
                          <input type="radio" name={`correct-${i}`} checked={q.correct_index === k} onChange={() => setQ(i, { correct_index: k })} className="accent-emerald-600" aria-label={`Option ${k + 1} is correct`} />
                          <input value={o} onChange={(e) => setQ(i, { options: q.options.map((x, m) => (m === k ? e.target.value : x)) })} className="min-w-0 flex-1 bg-transparent text-sm text-ink-800 outline-none" />
                        </label>
                      ))}
                    </div>
                    {q.explanation && <p className="mt-2 text-xs text-slate-500"><span className="font-semibold">Why:</span> {q.explanation}</p>}
                  </li>
                ))}
              </ol>
              <button onClick={() => setQuestions((qs) => [...qs, blank()])} className={btnGhost}><Plus className="h-4 w-4" /> Add a question</button>
              <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
                <button onClick={() => save(false)} disabled={saveMut.isPending} className={btnGhost}>Save as draft</button>
                <button onClick={() => save(true)} disabled={saveMut.isPending} className={btnPrimary}>
                  {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Publish to class
                </button>
              </div>
            </div>
          )}
          {!questions.length && (
            <div className="mt-4 flex justify-center">
              <button onClick={() => { setQuestions([blank()]); if (!title) setTitle(topic.trim() || "Quiz"); }} className={btnGhost} disabled={!scope.sectionId}>
                <Plus className="h-4 w-4" /> Start from a blank question
              </button>
            </div>
          )}
        </Card>
      </div>

      <h2 className="mb-3 mt-10 text-lg font-bold text-ink-900">My quizzes</h2>
      {quizzesQ.isLoading ? (
        <Spinner />
      ) : !(quizzesQ.data?.items ?? []).length ? (
        <EmptyState title="No quizzes yet" hint="Quizzes you save appear here." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="py-3 pl-5 pr-4">Quiz</th><th className="py-3 pr-4">Class</th><th className="py-3 pr-4">Opens</th>
                <th className="py-3 pr-4">Taken</th><th className="py-3 pr-4">Status</th><th className="py-3 pr-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(quizzesQ.data?.items ?? []).map((e) => (
                <tr key={e.id} className="border-b border-slate-50 last:border-0">
                  <td className="py-3 pl-5 pr-4"><p className="font-semibold text-ink-800">{e.title}</p><p className="text-xs text-slate-400">{e.num_questions} questions · {e.duration_mins} min</p></td>
                  <td className="py-3 pr-4 text-ink-700">{names.classLabel(e.section_id)}{names.subjectName(e.subject_id) ? ` · ${names.subjectName(e.subject_id)}` : ""}</td>
                  <td className="py-3 pr-4 text-ink-700">{fmtWhen(e.scheduled_at)}</td>
                  <td className="py-3 pr-4 text-ink-700">{e.participants}/{e.total_students}</td>
                  <td className="py-3 pr-4"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_TONE[e.status] ?? "bg-slate-100 text-slate-600"}`}>{e.status}</span></td>
                  <td className="py-3 pr-5">
                    <div className="flex justify-end gap-1">
                      {e.status === "draft" && (
                        <button
                          onClick={() => (e.scheduled_at ? publishMut.mutate(e) : setPublishing(e))}
                          disabled={publishMut.isPending}
                          className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-brand-700 hover:bg-brand-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Publish
                        </button>
                      )}
                      <button onClick={() => setResultsOf(e)} className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-ink-700 hover:bg-slate-50">
                        <BarChart3 className="h-3.5 w-3.5" /> Results
                      </button>
                      <button onClick={() => setDelId(e.id)} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600" aria-label="Delete quiz">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {resultsOf && (
        <ModalShell title={resultsOf.title} subtitle="Results" onClose={() => setResultsOf(null)}>
          <div className="px-6 py-5">
            {resultsQ.isLoading ? <Spinner /> : !(resultsQ.data ?? []).length ? (
              <p className="py-8 text-center text-sm text-slate-500">Nobody has taken this quiz yet.</p>
            ) : (
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs font-semibold uppercase text-slate-400"><th className="py-2">Student</th><th className="py-2">Score</th><th className="py-2">Result</th></tr></thead>
                <tbody>
                  {(resultsQ.data ?? []).map((r) => (
                    <tr key={r.attempt_id} className="border-t border-slate-100">
                      <td className="py-2 text-ink-800">{r.student_name ?? "Student"}{r.roll_no ? ` · ${r.roll_no}` : ""}</td>
                      <td className="py-2 text-ink-700">{r.status === "submitted" ? `${r.score}/${r.max_score}` : "In progress"}</td>
                      <td className="py-2">{r.status === "submitted" && <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${r.passed ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{r.passed ? "Pass" : "Below pass mark"}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </ModalShell>
      )}

      {publishing && (
        <ModalShell compact title="Publish quiz" subtitle={publishing.title} onClose={() => setPublishing(null)}>
          <div className="space-y-4 px-6 py-5">
            <Field label="When does it open?" hint="The class is told as soon as you publish.">
              <input type="datetime-local" value={publishAt} onChange={(ev) => setPublishAt(ev.target.value)} className={inp} />
            </Field>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">
            <button onClick={() => setPublishing(null)} className={btnGhost}>Cancel</button>
            <button onClick={() => publishMut.mutate(publishing)} disabled={!publishAt || publishMut.isPending} className={btnPrimary}>
              {publishMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Publish
            </button>
          </div>
        </ModalShell>
      )}

      {delId && (
        <ConfirmModal title="Delete quiz" message="Delete this quiz and every attempt at it? This cannot be undone." confirmLabel="Delete" tone="danger" onClose={() => setDelId(null)} onConfirm={() => delMut.mutate(delId)} />
      )}
      <Toast message={toast} />
    </>
  );
}
