"use client";

import Link from "@staff/link";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, schoolToday, type AiAssignmentQuestion, type HomeworkQuestion } from "@skolar/api";
import { ArrowUpRight, Loader2, Send, Sparkles, Wand2 } from "lucide-react";
import { Card, EmptyState } from "@staff/components/ui";
import { Toast, useToast } from "@staff/components/actions";
import {
  ClassSubjectPicker,
  Field,
  NotesPicker,
  aiErrorText,
  area,
  btnGhost,
  btnPrimary,
  inp,
  type Scope,
} from "@staff/components/ai-kit";
import { useMyClasses, useSectionSubjects } from "@staff/lib/my-classes";
import { QuestionsEditor, filledQuestions, fromAiDraft, questionsProblem } from "@staff/components/questions-editor";

/**
 * AI Assignments — write an assignment with AI and send it to a class.
 *
 * The AI drafts the questions from the teacher's notes, each with its marks and
 * an expected answer. The class receives them as ordinary homework (Assignments
 * page, bell and guardians) and answers and uploads each question separately.
 * The expected answers stay with the teacher and the AI marker, which marks each
 * answer against the one the teacher approved here.
 */
export default function AiAssignmentsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const mine = useMyClasses();

  const [scope, setScope] = useState<Scope>({ sectionId: "", subjectId: "" });
  const option = mine.options.find((o) => o.sectionId === scope.sectionId);
  const { subjects } = useSectionSubjects(option, mine.subjectIdsBySection.get(scope.sectionId));
  const subjectName = subjects.find((s) => s.id === scope.subjectId)?.name ?? "";
  const [topic, setTopic] = useState("");
  const [notes, setNotes] = useState<string[]>([]);
  const [count, setCount] = useState(5);
  const [qtype, setQtype] = useState<"mixed" | "short" | "long" | "mcq">("mixed");
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard" | "mixed">("mixed");
  const [totalMarks, setTotalMarks] = useState("");
  const [extra, setExtra] = useState("");

  // The draft, as it will be sent.
  const [drafted, setDrafted] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [questions, setQuestions] = useState<HomeworkQuestion[]>([]);
  const [due, setDue] = useState("");
  const [allowUpload, setAllowUpload] = useState(true);
  const [notifyClass, setNotifyClass] = useState(true);
  const [sources, setSources] = useState<string[]>([]);
  const [sent, setSent] = useState<string | null>(null);

  const genMut = useMutation({
    mutationFn: () =>
      api.aiTeacherGenerate({
        kind: "assignment", topic: topic.trim(), class_name: option?.label, subject: subjectName,
        section_id: scope.sectionId, subject_id: scope.subjectId || undefined, material_ids: notes,
        num_questions: count, question_type: qtype, difficulty,
        total_marks: Number(totalMarks) > 0 ? Number(totalMarks) : undefined,
        instructions: extra.trim() || undefined,
      }),
    onSuccess: (res) => {
      const d = res.draft as { title: string; instructions?: string; questions: AiAssignmentQuestion[]; max_marks: number };
      setTitle(d.title);
      setDescription(d.instructions ?? "");
      setQuestions(fromAiDraft(d.questions ?? []));
      setSources(res.sources.map((s) => s.title));
      setDrafted(true);
      setSent(null);
      notify("Draft ready — read it through before you send it.");
    },
    onError: (e) => notify(aiErrorText(e)),
  });

  function generate() {
    if (!scope.sectionId) return notify("Choose a class.");
    if (topic.trim().length < 2) return notify("Say what the assignment is about.");
    genMut.mutate();
  }

  const sendMut = useMutation({
    mutationFn: (publish: boolean) =>
      api.createHomework({
        section_id: scope.sectionId, subject_id: scope.subjectId || undefined, title: title.trim(),
        description, task_type: "assignment",
        // Out of the questions' sum — the server works it out from them.
        questions: filledQuestions(questions),
        due_date: due || undefined, last_submission_date: due || undefined,
        allow_upload: allowUpload, notify: notifyClass,
        publish_status: publish ? "published" : "draft",
      }),
    onSuccess: (task, publish) => {
      qc.invalidateQueries({ queryKey: ["homework"] });
      setSent(publish ? `“${task.title}” was sent to ${option?.label ?? "the class"}.` : `“${task.title}” was saved as a draft.`);
      setDrafted(false);
      notify(publish ? "Assignment sent to the class." : "Saved as a draft.");
    },
    onError: (e) => notify(aiErrorText(e)),
  });

  function send(publish: boolean) {
    if (!title.trim()) return notify("Give the assignment a title.");
    if (filledQuestions(questions).length === 0) return notify("The assignment has no questions.");
    const problem = questionsProblem(questions);
    if (problem) return notify(problem);
    sendMut.mutate(publish);
  }

  return (
    <>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">AI Assignments</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            Draft an assignment from your notes and send it to a class. The marking guide stays with you, and the AI uses it to check what students hand in.
          </p>
        </div>
        <Link href="/ai/check" className={btnGhost}>AI Assignment Check <ArrowUpRight className="h-4 w-4" /></Link>
      </div>

      <div className="grid gap-6 xl:grid-cols-[380px_1fr]">
        <Card className="h-fit space-y-4">
          <h2 className="flex items-center gap-2 font-semibold text-ink-900"><Wand2 className="h-4 w-4 text-brand-600" /> Draft with AI</h2>
          <ClassSubjectPicker value={scope} onChange={(v) => { setScope(v); setNotes([]); }} requireSubject={false} />
          <Field label="Topic">
            <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Fractions — adding unlike denominators" className={inp} />
          </Field>
          <NotesPicker scope={scope} selected={notes} onChange={setNotes} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Questions">
              <select className={inp} value={count} onChange={(e) => setCount(Number(e.target.value))}>
                {[3, 5, 8, 10, 15].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </Field>
            <Field label="Type">
              <select className={inp} value={qtype} onChange={(e) => setQtype(e.target.value as typeof qtype)}>
                <option value="mixed">Short + long</option><option value="short">Short answer</option><option value="long">Long answer</option><option value="mcq">Multiple choice</option>
              </select>
            </Field>
            <Field label="Difficulty">
              <select className={inp} value={difficulty} onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}>
                <option value="mixed">Mixed</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option>
              </select>
            </Field>
            <Field label="Total marks (optional)">
              <input type="number" min={1} max={500} value={totalMarks} onChange={(e) => setTotalMarks(e.target.value)} className={inp} placeholder="e.g. 20" />
            </Field>
          </div>
          <Field label="Anything else? (optional)">
            <textarea rows={2} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="e.g. Include one real-life word problem." className={area} />
          </Field>
          <button onClick={generate} disabled={genMut.isPending} className={`${btnPrimary} w-full`}>
            {genMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {genMut.isPending ? "Writing the assignment…" : drafted ? "Write a new draft" : "Generate assignment"}
          </button>
        </Card>

        <Card className="min-w-0">
          {sent && !drafted && (
            <div className="mb-4 rounded-xl border border-emerald-100 bg-emerald-50 p-4 text-sm text-emerald-800">
              {sent} Students see it on their Assignments page. <Link href="/assignments" className="font-semibold underline">Open Assignments</Link>
            </div>
          )}
          {!drafted ? (
            <EmptyState title="No draft yet" hint="Choose a class and topic, then generate." />
          ) : (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
                <Field label="Title"><input value={title} onChange={(e) => setTitle(e.target.value)} className={inp} /></Field>
                <Field label="Due date"><input type="date" value={due} min={schoolToday()} onChange={(e) => setDue(e.target.value)} className={inp} /></Field>
              </div>
              <Field label="Instructions" hint="Shown above the questions. Optional.">
                <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} className={area} />
              </Field>
              <QuestionsEditor value={questions} onChange={setQuestions} />
              {sources.length > 0 && <p className="text-xs text-slate-500">Written from your notes: {sources.join(", ")}</p>}
              <div className="flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={allowUpload} onChange={(e) => setAllowUpload(e.target.checked)} /> Students hand in online</label>
                <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={notifyClass} onChange={(e) => setNotifyClass(e.target.checked)} /> Notify students and parents</label>
              </div>
              <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
                <button onClick={() => send(false)} disabled={sendMut.isPending} className={btnGhost}>Save as draft</button>
                <button onClick={() => send(true)} disabled={sendMut.isPending} className={btnPrimary}>
                  {sendMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send to class
                </button>
              </div>
            </div>
          )}
        </Card>
      </div>
      <Toast message={toast} />
    </>
  );
}
