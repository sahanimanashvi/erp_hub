"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type HomeworkAttachment, type HomeworkSubmission, type HomeworkTask } from "@skolar/api";
import { AttachmentViewer } from "@skolar/ui";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Loader2,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { Card, EmptyState, ErrorState, Spinner } from "@staff/components/ui";
import { Toast, useToast } from "@staff/components/actions";
import { aiErrorText, btnGhost, btnPrimary, inp, useScopeNames } from "@staff/components/ai-kit";
import { QuestionMarking } from "@staff/components/question-marking";

type Filter = "to_mark" | "all";

const CONF_TONE: Record<string, string> = {
  high: "bg-emerald-100 text-emerald-700",
  medium: "bg-amber-100 text-amber-700",
  low: "bg-rose-100 text-rose-700",
};

function fmtDate(s?: string | null) {
  if (!s) return "";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

/**
 * AI Assignment Check — the marking pile across every assignment, with the AI
 * as a first reader.
 *
 * The AI's mark is a suggestion held beside the teacher's own grade. The student
 * and their family see nothing of it until the teacher accepts it here (or
 * gives their own mark), which makes it the teacher's reviewed grade (see
 * erp-service ai_grading); a teacher's grade is never overwritten by a re-check.
 */
export default function AiCheckPage() {
  const [toast, notify] = useToast();
  const names = useScopeNames();
  const [filter, setFilter] = useState<Filter>("to_mark");
  const [open, setOpen] = useState<string | null>(null);

  const tasksQ = useQuery({ queryKey: ["homework", "ai-check"], queryFn: () => api.homework({ limit: 100 }) });
  const tasks = useMemo(() => {
    const all = (tasksQ.data?.items ?? []).filter((t) => t.publish_status !== "draft");
    return filter === "all" ? all : all.filter((t) => t.submissions_count > t.reviewed_count);
  }, [tasksQ.data, filter]);

  const toMark = (tasksQ.data?.items ?? []).reduce((n, t) => n + Math.max(0, t.submissions_count - t.reviewed_count), 0);

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">AI Assignment Check</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-500">
          The AI reads every hand-in — typed answers, photos and PDFs — and suggests a mark with feedback, against your marking guide when the assignment has one. You accept, change or re-check each mark.
        </p>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
          {([["to_mark", `To mark (${toMark})`], ["all", "All assignments"]] as const).map(([k, label]) => (
            <button key={k} onClick={() => setFilter(k)} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${filter === k ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {tasksQ.isLoading ? (
        <Spinner />
      ) : tasksQ.isError ? (
        <ErrorState message="Couldn't load your assignments. Please refresh." />
      ) : !tasks.length ? (
        <EmptyState
          title={filter === "to_mark" ? "Nothing waiting to be marked" : "No published assignments"}
          hint={filter === "to_mark" ? "Hand-ins appear here as students submit." : "Send one from AI Assignments or Assignments."}
        />
      ) : (
        <div className="space-y-3">
          {tasks.map((t) => (
            <TaskRow
              key={t.id}
              task={t}
              label={`${names.classLabel(t.section_id)}${names.subjectName(t.subject_id) ? ` · ${names.subjectName(t.subject_id)}` : ""}`}
              open={open === t.id}
              onToggle={() => setOpen(open === t.id ? null : t.id)}
              notify={notify}
            />
          ))}
        </div>
      )}
      <Toast message={toast} />
    </>
  );
}

function TaskRow({
  task, label, open, onToggle, notify,
}: {
  task: HomeworkTask; label: string; open: boolean; onToggle: () => void; notify: (m: string) => void;
}) {
  const qc = useQueryClient();
  const subsQ = useQuery({
    queryKey: ["submissions", task.id],
    queryFn: () => api.homeworkSubmissions(task.id),
    enabled: open,
    // While the AI is reading, keep the rows fresh so marks fill in.
    refetchInterval: (q) => ((q.state.data ?? []).some((s) => s.ai_status === "pending") ? 4000 : false),
  });
  const subs = subsQ.data ?? [];
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["submissions", task.id] });
    qc.invalidateQueries({ queryKey: ["homework"] });
  };

  const checkMut = useMutation({
    mutationFn: () => api.aiCheckHomework(task.id),
    onSuccess: (r) => { refresh(); notify(`The AI is reading ${r.queued} hand-in${r.queued === 1 ? "" : "s"}. Marks appear as each is done.`); },
    onError: (e) => notify(aiErrorText(e)),
  });
  const acceptable = subs.filter((s) => s.status !== "reviewed" && s.ai_status === "graded" && s.ai_confidence === "high");
  const acceptAllMut = useMutation({
    mutationFn: async () => {
      for (const s of acceptable) await acceptAi(task, s);
      return acceptable.length;
    },
    onSuccess: (n) => { refresh(); notify(`Accepted ${n} high-confidence mark${n === 1 ? "" : "s"}.`); },
    onError: (e) => { refresh(); notify(aiErrorText(e)); },
  });

  const pending = task.submissions_count - task.reviewed_count;
  return (
    <Card className="p-0">
      <button onClick={onToggle} className="flex w-full items-center gap-3 px-5 py-4 text-left">
        {open ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-ink-900">{task.title}</p>
          <p className="truncate text-xs text-slate-500">{label}{task.due_date ? ` · due ${fmtDate(task.due_date)}` : ""}{task.max_marks ? ` · out of ${task.max_marks}` : ""}</p>
        </div>
        <span className="hidden text-xs text-slate-500 sm:block">{task.submissions_count} handed in</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${pending > 0 ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}>
          {pending > 0 ? `${pending} to mark` : "All marked"}
        </span>
      </button>

      {open && (
        <div className="border-t border-slate-100 px-5 py-4">
          <div className="mb-4 flex flex-wrap gap-2">
            <button onClick={() => checkMut.mutate()} disabled={checkMut.isPending || !task.submissions_count} className={btnPrimary}>
              {checkMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Check all with AI
            </button>
            {acceptable.length > 0 && (
              <button onClick={() => acceptAllMut.mutate()} disabled={acceptAllMut.isPending} className={btnGhost}>
                {acceptAllMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                Accept {acceptable.length} high-confidence mark{acceptable.length === 1 ? "" : "s"}
              </button>
            )}
          </div>
          {subsQ.isLoading ? (
            <Spinner />
          ) : !subs.length ? (
            <p className="py-6 text-center text-sm text-slate-500">Nobody has handed this in yet.</p>
          ) : (
            <ul className="space-y-3">
              {subs.map((s) => <SubmissionRow key={s.id} task={task} s={s} onDone={refresh} notify={notify} />)}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

/** Make the AI's mark the teacher's. Question by question, each question keeps
 *  the AI's mark and note, so the student sees the same breakdown either way. */
function acceptAi(task: HomeworkTask, s: HomeworkSubmission) {
  if ((task.questions?.length ?? 0) > 0) {
    return api.setHomeworkQuestionMarks(s.id, {
      questions: (s.question_results ?? []).map((r) => ({ question_id: r.question_id, marks: r.marks ?? 0, feedback: r.feedback })),
      feedback: s.ai_feedback ?? null,
    });
  }
  return api.reviewHomeworkSubmission(s.id, { grade: `${s.ai_marks}/${s.ai_max_marks}`, feedback: s.ai_feedback ?? "" });
}

function SubmissionRow({ task, s, onDone, notify }: { task: HomeworkTask; s: HomeworkSubmission; onDone: () => void; notify: (m: string) => void }) {
  const [grade, setGrade] = useState(s.grade ?? "");
  const [feedback, setFeedback] = useState(s.feedback ?? "");
  const [showWork, setShowWork] = useState(false);
  const [preview, setPreview] = useState<HomeworkAttachment | null>(null);
  // Set question by question: the answers and their marks are shown per question.
  const byQuestion = (task.questions?.length ?? 0) > 0;

  const saveMut = useMutation({
    mutationFn: (body: { grade: string; feedback: string }) => api.reviewHomeworkSubmission(s.id, body),
    onSuccess: () => { onDone(); notify("Mark saved — the student can see it."); },
    onError: (e) => notify(aiErrorText(e)),
  });
  const acceptMut = useMutation({
    mutationFn: () => acceptAi(task, s),
    onSuccess: () => { onDone(); notify("AI mark accepted — the student can see it."); },
    onError: (e) => notify(aiErrorText(e)),
  });
  const recheckMut = useMutation({
    mutationFn: () => api.aiGradeHomeworkSubmission(s.id),
    onSuccess: () => { onDone(); notify("Sent to the AI again."); },
    onError: (e) => notify(aiErrorText(e)),
  });

  const aiMark = s.ai_status === "graded" ? `${s.ai_marks}/${s.ai_max_marks}` : null;
  return (
    <li className="rounded-xl border border-slate-200 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-semibold text-ink-800">{s.student_name ?? "Student"}</p>
        {s.admission_no && <span className="text-xs text-slate-400">{s.admission_no}</span>}
        <span className="text-xs text-slate-400">· {fmtDate(s.submitted_at)}</span>
        {s.is_late && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700">Late</span>}
        {s.status === "reviewed" && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">Marked {s.grade}</span>}
        {!byQuestion && (
          <button onClick={() => setShowWork((v) => !v)} className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline">
            <FileText className="h-3.5 w-3.5" /> {showWork ? "Hide work" : "View work"}
          </button>
        )}
      </div>

      {!byQuestion && showWork && (
        <div className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-ink-700">
          {s.content ? <p className="whitespace-pre-wrap">{s.content}</p> : <p className="text-slate-400">No typed answer.</p>}
          {(s.attachments ?? []).length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {s.attachments.map((a, i) => (
                <a key={i} href={a.url} target="_blank" rel="noreferrer" download={a.name} className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">
                  {a.name || `File ${i + 1}`}
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {s.ai_status === "pending" && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> The AI is reading this hand-in…</p>
      )}
      {aiMark && (
        <div className="mt-3 rounded-lg border border-violet-100 bg-violet-50/60 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-sm font-bold text-violet-700"><Sparkles className="h-4 w-4" /> AI suggests {aiMark}</span>
            {s.ai_confidence && <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${CONF_TONE[s.ai_confidence] ?? ""}`}>{s.ai_confidence} confidence</span>}
          </div>
          {s.ai_feedback && <p className="mt-1.5 text-sm text-ink-700">{s.ai_feedback}</p>}
        </div>
      )}
      {(s.ai_status === "failed" || s.ai_status === "unreadable") && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-amber-700" title={s.ai_error ?? undefined}>
          <AlertTriangle className="h-3.5 w-3.5" /> {s.ai_status === "unreadable" ? "The AI couldn't read this hand-in." : "AI marking didn't finish."}
        </p>
      )}

      {byQuestion ? (
        <>
          <div className="mt-2 flex flex-wrap gap-2">
            {aiMark && s.status !== "reviewed" && (
              <button
                onClick={() => acceptMut.mutate()}
                disabled={acceptMut.isPending}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-violet-600 px-3 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
              >
                <Check className="h-4 w-4" /> Accept AI marks
              </button>
            )}
            <button onClick={() => recheckMut.mutate()} disabled={recheckMut.isPending || s.ai_status === "pending"} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
              <RefreshCw className={`h-4 w-4 ${recheckMut.isPending ? "animate-spin" : ""}`} /> Check again with AI
            </button>
          </div>
          <QuestionMarking
            key={`${s.id}-${s.ai_graded_at ?? ""}-${s.reviewed_at ?? ""}`}
            task={task} sub={s} onPreview={setPreview} onSaved={onDone} notify={notify}
          />
          {preview && <AttachmentViewer file={preview} onClose={() => setPreview(null)} />}
        </>
      ) : (
      <div className="mt-3 grid gap-2 sm:grid-cols-[140px_1fr_auto]">
        <input value={grade} onChange={(e) => setGrade(e.target.value)} placeholder="Mark e.g. 16/20" className={inp} aria-label="Mark" />
        <input value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="Feedback to the student" className={inp} aria-label="Feedback" />
        <div className="flex gap-2">
          {aiMark && (
            <button
              onClick={() => { setGrade(aiMark); setFeedback(s.ai_feedback ?? ""); acceptMut.mutate(); }}
              disabled={acceptMut.isPending}
              className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-violet-600 px-3 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
            >
              <Check className="h-4 w-4" /> Accept AI
            </button>
          )}
          <button onClick={() => saveMut.mutate({ grade: grade.trim(), feedback: feedback.trim() })} disabled={saveMut.isPending || !grade.trim()} className={btnGhost}>
            Save
          </button>
          <button onClick={() => recheckMut.mutate()} disabled={recheckMut.isPending || s.ai_status === "pending"} className="grid h-11 w-11 place-items-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-50" title="Check again with AI" aria-label="Check again with AI">
            <RefreshCw className={`h-4 w-4 ${recheckMut.isPending ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>
      )}
    </li>
  );
}
