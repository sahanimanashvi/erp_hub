"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, BookOpen, CalendarClock, CheckCircle2, ChevronDown, ClipboardList, Clock, Eye, FileText, ImageIcon, Loader2, Lock, Paperclip, RefreshCw, Sparkles, Trash2, Trophy, Upload, X } from "lucide-react";
import { api, type HomeworkAnswer, type HomeworkAttachment, type HomeworkQuestion, type MyHomeworkTask } from "@skolar/api";
import { Card } from "@student/components/ui";
import { AttachmentViewer, FilterTile } from "@skolar/ui";

// `tile` colours the row's leading icon, `badge` the pill beside the date —
// both from the one status, so a row cannot say two different things.
const STATUS: Record<string, { label: string; badge: string; tile: string }> = {
  active: { label: "Active", badge: "bg-blue-50 text-blue-700", tile: "bg-blue-50 text-blue-600" },
  due_soon: { label: "Due soon", badge: "bg-amber-50 text-amber-700", tile: "bg-amber-50 text-amber-600" },
  overdue: { label: "Overdue", badge: "bg-rose-50 text-rose-700", tile: "bg-rose-50 text-rose-600" },
  completed: { label: "Done", badge: "bg-emerald-50 text-emerald-700", tile: "bg-emerald-50 text-emerald-600" },
};
// The same words the server answers with when a change is refused.
const LOCK_MESSAGES: Record<"checked" | "due_passed", string> = {
  checked: "Checked by your teacher. It can no longer be changed.",
  due_passed: "The due date has passed.",
};
function fmt(d: string | null) { if (!d) return "No due date"; try { return new Date(d).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short" }); } catch { return d; } }

/** What this student scored, and who marked it.
 *
 *  A grade box is free text, so it arrives in whatever shape the teacher typed:
 *  "16", "16/20", or a letter like "A+". Only the first of those needs the task
 *  total appending; the second already carries it and the third has no number
 *  to put a total on. The AI's mark comes as two numbers instead and never
 *  needs parsing.
 */
function scoreOf(
  sub: NonNullable<MyHomeworkTask["my_submission"]>,
  maxMarks: number | null | undefined,
): { value: string; outOf: string | null; source: string; ai: boolean } | null {
  // The AI's marking also fills in `grade`, so that alone does not mean a teacher
  // gave it. Until the teacher reviews the work, the mark stays provisional.
  const teacherGrade = (sub.grade ?? "").trim();
  const provisional = sub.status !== "reviewed" && sub.ai_status === "graded" && sub.ai_marks != null;
  if (teacherGrade && !provisional) {
    const source = sub.status === "reviewed" ? "Marked by your teacher" : "Marked";
    // Already written as a fraction — leave the teacher's own wording alone.
    if (teacherGrade.includes("/")) {
      const [got, out] = teacherGrade.split("/");
      return { value: (got ?? "").trim(), outOf: (out ?? "").trim(), source, ai: false };
    }
    const numeric = /^\d+(?:\.\d+)?$/.test(teacherGrade);
    return {
      value: teacherGrade,
      outOf: numeric && maxMarks != null ? String(maxMarks) : null,
      source, ai: false,
    };
  }
  if (sub.ai_status === "graded" && sub.ai_marks != null) {
    return {
      value: String(sub.ai_marks),
      outOf: sub.ai_max_marks != null ? String(sub.ai_max_marks) : maxMarks != null ? String(maxMarks) : null,
      source: "Marked automatically — your teacher may still change it",
      ai: true,
    };
  }
  return null;
}

// Matches what the teacher's attachment panel accepts.
const MAX_BYTES = 2 * 1024 * 1024;
const ACCEPTED = ["image/jpeg", "image/png", "application/pdf"];

/** Read picked or dropped files as data URLs, with the same type and size
 *  checks whichever way they came in. */
function readFiles(list: FileList | null, onAdd: (f: HomeworkAttachment) => void, onError: (m: string) => void) {
  for (const f of Array.from(list ?? [])) {
    if (!ACCEPTED.includes(f.type)) { onError(`${f.name}: only jpg, png and pdf are accepted`); continue; }
    if (f.size > MAX_BYTES) { onError(`${f.name} is larger than 2MB`); continue; }
    const reader = new FileReader();
    reader.onload = () => onAdd({ name: f.name, type: f.type, url: String(reader.result) });
    reader.readAsDataURL(f);
  }
}

/** The upload area for one question's written pages: click or drop. */
function PageDrop({ files, onAdd, onRemove, onError, label }: {
  files: HomeworkAttachment[];
  onAdd: (f: HomeworkAttachment) => void;
  onRemove: (i: number) => void;
  onError: (m: string) => void;
  label: string;
}) {
  const [dragging, setDragging] = useState(false);
  return (
    <div>
      <label
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragEnter={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
        onDrop={(e) => { e.preventDefault(); setDragging(false); readFiles(e.dataTransfer.files, onAdd, onError); }}
        className={`flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-2.5 text-center text-sm font-medium transition ${
          dragging ? "border-brand-400 bg-brand-50 text-brand-700" : "border-slate-300 text-slate-600 hover:border-brand-400 hover:bg-brand-50/40"
        }`}
      >
        <Upload className="h-4 w-4 shrink-0" />
        {dragging ? "Drop to attach" : label}
        <span className="text-xs font-normal text-slate-400">jpg, png, pdf · 2MB</span>
        <input
          type="file" accept="image/jpeg,image/png,application/pdf" multiple className="hidden"
          onChange={(e) => { readFiles(e.target.files, onAdd, onError); e.target.value = ""; }}
        />
      </label>
      {files.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-lg bg-white px-3 py-1.5 text-sm">
              {f.type.startsWith("image/") ? <ImageIcon className="h-4 w-4 text-slate-400" /> : <FileText className="h-4 w-4 text-slate-400" />}
              <span className="min-w-0 flex-1 truncate text-slate-700">{f.name}</span>
              <button type="button" onClick={() => onRemove(i)} aria-label={`Remove ${f.name}`} className="text-rose-500 transition hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Answer a task question by question, then hand every answer in at once.
 *
 *  Each question has its own answer box and its own upload for the written
 *  pages, so the AI marks each answer against the question it belongs to. A
 *  question can be left blank — it is then recorded as not answered and scores
 *  nothing — but the student is told which ones before they submit. */
function QuestionsSubmitModal({ task, onClose }: { task: MyHomeworkTask; onClose: () => void }) {
  const qc = useQueryClient();
  const questions: HomeworkQuestion[] = task.questions ?? [];
  const [answers, setAnswers] = useState<Record<string, HomeworkAnswer>>(() => {
    const had = new Map((task.my_submission?.answers ?? []).map((a) => [a.question_id, a]));
    return Object.fromEntries(questions.map((q) => [q.id!, had.get(q.id!) ?? { question_id: q.id!, text: "", attachments: [] }]));
  });
  const [error, setError] = useState("");
  // Pressing Submit with questions still blank asks once before sending.
  const [confirmBlank, setConfirmBlank] = useState(false);

  const patch = (id: string, change: Partial<HomeworkAnswer>) => {
    setConfirmBlank(false);
    setAnswers((a) => ({ ...a, [id]: { ...a[id]!, ...change } }));
  };
  const answered = (id: string) => {
    const a = answers[id];
    return !!a && (!!a.text.trim() || a.attachments.length > 0);
  };
  const blank = questions.map((q, i) => (answered(q.id!) ? null : i + 1)).filter((n): n is number => n !== null);
  const outOf = questions.reduce((n, q) => n + q.marks, 0);

  const mut = useMutation({
    mutationFn: () => api.submitHomework(task.id, { answers: questions.map((q) => answers[q.id!]!) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["my-homework"] }); onClose(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't submit — try again."),
  });

  function submit() {
    if (blank.length === questions.length) return;
    if (blank.length > 0 && !confirmBlank) { setConfirmBlank(true); return; }
    mut.mutate();
  }

  const sub = task.my_submission;
  const marked = !!sub && (sub.status === "reviewed" || !!sub.grade || sub.ai_status === "graded");

  return (
    <div
      className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40"
      onClick={onClose}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      <div className="flex h-full w-full flex-col overflow-hidden bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-100 p-5">
          <div className="min-w-0">
            <h3 className="truncate text-lg font-bold text-ink-900">{task.title}</h3>
            <p className="mt-0.5 text-sm text-slate-500">
              {questions.length} question{questions.length === 1 ? "" : "s"} · {outOf} marks · {task.due_date ? `Due ${fmt(task.due_date)}` : "No due date"}
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {task.description && (
            <p className="whitespace-pre-wrap rounded-xl bg-slate-50 p-3.5 text-sm text-slate-700">{task.description}</p>
          )}
          {marked && (
            <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm leading-relaxed text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                These answers have already been marked{sub?.grade ? ` (${sub.grade})` : ""}. If you hand in again, those marks and
                your teacher&apos;s feedback are cleared and every answer is marked again.
              </span>
            </p>
          )}

          <ol className="space-y-4">
            {questions.map((q, i) => {
              const a = answers[q.id!]!;
              return (
                <li key={q.id} className={`rounded-xl border p-4 ${answered(q.id!) ? "border-emerald-200 bg-emerald-50/30" : "border-slate-200 bg-slate-50/40"}`}>
                  <div className="flex items-start gap-3">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-brand-50 text-xs font-bold text-brand-700">{i + 1}</span>
                    <p className="min-w-0 flex-1 whitespace-pre-wrap text-sm font-medium text-ink-900">{q.text}</p>
                    <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-slate-500 ring-1 ring-slate-200">
                      {q.marks} mark{q.marks === 1 ? "" : "s"}
                    </span>
                  </div>
                  {(q.options?.length ?? 0) > 0 && (
                    <ul className="ml-10 mt-2 space-y-0.5 text-sm text-slate-600">
                      {q.options!.map((o, j) => <li key={j}>{String.fromCharCode(97 + j)}) {o}</li>)}
                    </ul>
                  )}
                  <div className="ml-10 mt-3 space-y-2">
                    <textarea
                      value={a.text}
                      onChange={(e) => patch(q.id!, { text: e.target.value })}
                      placeholder="Type your answer, or upload your written page below"
                      aria-label={`Answer to question ${i + 1}`}
                      className="min-h-[80px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                    />
                    <PageDrop
                      files={a.attachments}
                      label="Upload your written answer"
                      onAdd={(f) => setAnswers((all) => ({ ...all, [q.id!]: { ...all[q.id!]!, attachments: [...all[q.id!]!.attachments, f] } }))}
                      onRemove={(j) => patch(q.id!, { attachments: a.attachments.filter((_, k) => k !== j) })}
                      onError={setError}
                    />
                  </div>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="shrink-0 border-t border-slate-100 px-5 py-4">
          {error && <p className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
          {confirmBlank && (
            <p className="mb-3 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Question{blank.length === 1 ? "" : "s"} {blank.join(", ")} {blank.length === 1 ? "has" : "have"} no answer and will
                score 0. Press Submit again to hand in anyway.
              </span>
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-3">
            <span className="mr-auto text-sm font-medium text-slate-500">
              {questions.length - blank.length} of {questions.length} answered
            </span>
            <button onClick={onClose} className="h-11 rounded-xl border border-slate-200 px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
            <button
              onClick={submit}
              disabled={blank.length === questions.length || mut.isPending}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
            >
              {mut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {sub ? "Replace all answers" : "Submit all answers"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Each question's mark and note, for work marked question by question. */
function QuestionBreakdown({ task }: { task: MyHomeworkTask }) {
  const [open, setOpen] = useState(false);
  const results = task.my_submission?.question_results ?? [];
  if (!results.some((r) => r.marks != null)) return null;
  const questions = task.questions ?? [];
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 transition hover:underline"
      >
        <ChevronDown className={`h-3.5 w-3.5 transition ${open ? "rotate-180" : ""}`} /> {open ? "Hide" : "See"} marks for each question
      </button>
      {open && (
        <ol className="mt-2 space-y-1.5">
          {questions.map((q, i) => {
            const r = results.find((x) => x.question_id === q.id);
            return (
              <li key={q.id} className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
                <div className="flex items-start gap-2">
                  <span className="min-w-0 flex-1 truncate text-slate-700"><span className="font-semibold">Q{i + 1}.</span> {q.text}</span>
                  <span className="shrink-0 font-bold tabular-nums text-ink-800">
                    {r?.marks != null ? r.marks : "–"}<span className="font-medium text-slate-400"> / {q.marks}</span>
                  </span>
                </div>
                {r?.feedback && <p className="mt-0.5 text-xs text-slate-500">{r.feedback}</p>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/** Hand work in for one task. Re-submitting before the cutoff replaces it. */
function SubmitModal({ task, onClose }: { task: MyHomeworkTask; onClose: () => void }) {
  const qc = useQueryClient();
  const [content, setContent] = useState(task.my_submission?.content ?? "");
  const [files, setFiles] = useState<HomeworkAttachment[]>(task.my_submission?.attachments ?? []);
  const [error, setError] = useState("");
  // Highlights the drop zone while a file is over it.
  const [dragging, setDragging] = useState(false);

  /** The one path files take in, whether picked or dropped — so a dropped file
   *  gets the same type and size checks as a chosen one. */
  function addFiles(list: FileList | null) {
    for (const f of Array.from(list ?? [])) {
      if (!ACCEPTED.includes(f.type)) { setError(`${f.name}: only jpg, png and pdf are accepted`); continue; }
      if (f.size > MAX_BYTES) { setError(`${f.name} is larger than 2MB`); continue; }
      const reader = new FileReader();
      reader.onload = () => setFiles((prev) => [...prev, { name: f.name, type: f.type, url: String(reader.result) }]);
      reader.readAsDataURL(f);
    }
  }

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    addFiles(e.target.files);
    e.target.value = "";
  }

  const mut = useMutation({
    mutationFn: () => api.submitHomework(task.id, { content, attachments: files }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["my-homework"] }); onClose(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't submit — try again."),
  });

  const empty = !content.trim() && files.length === 0;
  // Carries a mark from either source — a teacher's review or the AI's reading.
  const sub = task.my_submission;
  const marked = !!sub && (sub.status === "reviewed" || !!sub.grade || sub.ai_status === "graded");

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4"
      onClick={onClose}
      // A file dropped anywhere but the zone would otherwise be opened by the
      // browser, navigating away and losing the typed answer. Swallowing it over
      // the whole modal makes a near miss do nothing instead.
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="truncate text-lg font-bold text-ink-900">{task.title}</h3>
            <p className="mt-0.5 text-sm text-slate-500">{task.due_date ? `Due ${fmt(task.due_date)}` : "No due date"}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>

        {task.description && (
          <p className="mt-4 whitespace-pre-wrap rounded-xl bg-slate-50 p-3.5 text-sm text-slate-700">{task.description}</p>
        )}

        {/* Replacing is a fresh attempt: the server drops the grade, the teacher's
            feedback and any AI mark, because they belonged to the work being
            replaced. Said before the student presses it, not after. */}
        {marked && (
          <p className="mt-4 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm leading-relaxed text-amber-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              This work has already been marked{task.my_submission?.grade ? ` (${task.my_submission.grade})` : ""}. If you
              hand in something new, that mark and your teacher&apos;s feedback are cleared and the work is marked again.
            </span>
          </p>
        )}

        <label className="mt-4 block text-sm font-semibold text-slate-700">Your answer</label>
        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Type your answer, or just attach your work below."
          className="mt-1.5 min-h-[120px] w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
        />

        <div className="mt-4">
          {/* Click *or* drop. Still a <label> wrapping the hidden input, so the
              click path and keyboard focus are unchanged; the drag handlers sit
              on top and hand off to the same addFiles. */}
          <label
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragEnter={(e) => { e.preventDefault(); setDragging(true); }}
            // Fires when the pointer crosses onto a child element too, which would
            // flicker the highlight off mid-drag — so only clear it once the
            // cursor has actually left the zone.
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
            onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
            className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed px-4 py-5 text-center transition ${
              dragging
                ? "border-brand-400 bg-brand-50 text-brand-700"
                : "border-slate-300 text-slate-600 hover:border-brand-400 hover:bg-brand-50/40"
            }`}
          >
            <span className="inline-flex items-center gap-2 text-sm font-semibold">
              <Paperclip className="h-4 w-4" />
              {dragging ? "Drop to attach" : "Attach a file, or drag it here"}
            </span>
            <span className="text-xs text-slate-400">jpg, png or pdf · max 2MB each</span>
            <input type="file" accept="image/jpeg,image/png,application/pdf" multiple onChange={onPick} className="hidden" />
          </label>
          {files.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                  {f.type.startsWith("image/") ? <ImageIcon className="h-4 w-4 text-slate-400" /> : <FileText className="h-4 w-4 text-slate-400" />}
                  <span className="min-w-0 flex-1 truncate text-slate-700">{f.name}</span>
                  <button onClick={() => setFiles((p) => p.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`} className="text-rose-500 transition hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {error && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

        <div className="mt-5 flex justify-end gap-3">
          <button onClick={onClose} className="h-11 rounded-xl border border-slate-200 px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button
            onClick={() => mut.mutate()}
            disabled={empty || mut.isPending}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
          >
            {mut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {task.my_submission ? "Replace submission" : "Submit"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The four tiles double as the list's filter. Each names the statuses it
 *  covers, so the count on a tile and the rows it reveals can never disagree —
 *  they are derived from the same predicate. */
type Filter = "all" | "todo" | "overdue" | "done";
const MATCHES: Record<Filter, (s: string) => boolean> = {
  all: () => true,
  todo: (s) => s === "due_soon" || s === "active",
  overdue: (s) => s === "overdue",
  done: (s) => s === "completed",
};
const FILTER_LABEL: Record<Filter, string> = {
  all: "All", todo: "To do", overdue: "Overdue", done: "Done",
};
const EMPTY: Record<Filter, { title: string; body: string }> = {
  all: { title: "Nothing assigned yet", body: "When your teachers give homework or assignments, they'll show up here." },
  todo: { title: "Nothing to do", body: "You're all caught up — no assignments are waiting on you right now." },
  overdue: { title: "Nothing overdue", body: "You haven't missed any deadlines. Keep it up." },
  done: { title: "Nothing submitted yet", body: "Work you hand in will be listed here once you've submitted it." },
};

export default function AssignmentsPage() {
  const q = useQuery({ queryKey: ["my-homework"], queryFn: () => api.myHomework() });
  const tasks = q.data ?? [];
  const [open, setOpen] = useState<MyHomeworkTask | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  // The attachment being read in place — the teacher's question paper, or the
  // student's own hand-in. Downloading was the only way to see either.
  const [preview, setPreview] = useState<HomeworkAttachment | null>(null);

  const kpis = useMemo(() => ({
    total: tasks.length,
    dueSoon: tasks.filter((t) => MATCHES.todo(t.status)).length,
    overdue: tasks.filter((t) => MATCHES.overdue(t.status)).length,
    done: tasks.filter((t) => MATCHES.done(t.status)).length,
  }), [tasks]);

  const shown = useMemo(() => tasks.filter((t) => MATCHES[filter](t.status)), [tasks, filter]);

  /** Clicking the tile that is already on clears the filter, so the tiles can
   *  be used to look and then get back without hunting for a reset control. */
  const toggle = (f: Filter) => setFilter((cur) => (cur === f && f !== "all" ? "all" : f));

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Assignments</h1>
        <p className="mt-1 text-sm text-slate-500">Homework and assignments given to your class.</p>
      </div>

      {q.isLoading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading your assignments…</p></Card>
      ) : (
        <>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <FilterTile value="all" active={filter} onPick={toggle} count={kpis.total} label="Total"
              tile="bg-brand-50 text-brand-600" ring="ring-brand-400" icon={<ClipboardList className="h-6 w-6" />} />
            <FilterTile value="todo" active={filter} onPick={toggle} count={kpis.dueSoon} label="To do"
              tile="bg-amber-50 text-amber-600" ring="ring-amber-400" icon={<CalendarClock className="h-6 w-6" />} />
            <FilterTile value="overdue" active={filter} onPick={toggle} count={kpis.overdue} label="Overdue"
              tile="bg-rose-50 text-rose-600" ring="ring-rose-400" icon={<AlertTriangle className="h-6 w-6" />} />
            <FilterTile value="done" active={filter} onPick={toggle} count={kpis.done} label="Done"
              tile="bg-emerald-50 text-emerald-600" ring="ring-emerald-400" icon={<CheckCircle2 className="h-6 w-6" />} />
          </div>

          <Card className="mt-6 p-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-4">
              <h2 className="font-semibold text-ink-900">
                My Assignments
                {filter !== "all" && <span className="ml-2 text-sm font-medium text-slate-500">· {FILTER_LABEL[filter]}</span>}
              </h2>
              {filter !== "all" && (
                <button onClick={() => setFilter("all")} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 transition hover:text-brand-700">
                  <X className="h-3.5 w-3.5" /> Clear filter
                </button>
              )}
            </div>
            {shown.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-16 text-center">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><BookOpen className="h-6 w-6" /></span>
                <p className="text-sm font-semibold text-slate-700">{EMPTY[filter].title}</p>
                <p className="max-w-sm text-sm text-slate-500">{EMPTY[filter].body}</p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {shown.map((t) => {
                  const s = STATUS[t.status] ?? STATUS.active!;
                  const sub = t.my_submission;
                  const files = t.attachments ?? [];
                  const score = sub ? scoreOf(sub, t.max_marks) : null;
                  // A cutoff worth printing is one that is not simply the due
                  // date said twice — the teacher's form writes both from a
                  // single field, so most tasks carry them identical.
                  const cutoff = t.last_submission_date && t.last_submission_date !== t.due_date
                    ? t.last_submission_date : null;
                  return (
                    <li
                      key={t.id}
                      className="grid gap-x-5 gap-y-3 px-5 py-4 transition hover:bg-slate-50/70 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start"
                    >
                      {/* Column 1 — what the work is */}
                      <div className="flex min-w-0 gap-3.5">
                        {/* Tinted by status rather than the same grey five times:
                            the colour is the one thing scanning the list needs. */}
                        <span className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg ${s.tile}`}>
                          <ClipboardList className="h-[18px] w-[18px]" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-ink-900">{t.title}</p>
                          <p className="mt-0.5 truncate text-xs text-slate-500">
                            {t.subject ?? (t.task_type === "assignment" ? "Assignment" : "Homework")}{t.teacher ? ` · ${t.teacher}` : ""}
                            {(t.questions?.length ?? 0) > 0 && ` · ${t.questions!.length} question${t.questions!.length === 1 ? "" : "s"}`}
                          </p>
                          {t.description && (
                            <p className="mt-1.5 line-clamp-4 whitespace-pre-line text-sm leading-relaxed text-slate-600">{t.description}</p>
                          )}
                          {files.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {files.map((a, i) => (
                                <button
                                  key={i}
                                  type="button"
                                  onClick={() => setPreview(a)}
                                  title={`Open ${a.name}`}
                                  className="inline-flex max-w-[16rem] items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-600 transition hover:border-brand-300 hover:bg-brand-50/50 hover:text-brand-700"
                                >
                                  {a.type.startsWith("image/") ? <ImageIcon className="h-3.5 w-3.5 shrink-0" /> : <FileText className="h-3.5 w-3.5 shrink-0 text-rose-500" />}
                                  <span className="truncate">{a.name}</span>
                                  <Eye className="h-3.5 w-3.5 shrink-0 opacity-60" />
                                </button>
                              ))}
                            </div>
                          )}
                          {/* What happened to the work this student handed in. */}
                          {sub && (
                            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs">
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">
                                <CheckCircle2 className="h-3 w-3" /> Submitted{sub.is_late ? " · late" : ""}
                              </span>
                              {[...sub.attachments, ...(sub.answers ?? []).flatMap((a) => a.attachments)].map((a, i) => (
                                <button
                                  key={`${a.name}-${i}`}
                                  type="button"
                                  onClick={() => setPreview(a)}
                                  title={`Open ${a.name}`}
                                  className="inline-flex max-w-[16rem] items-center gap-1 font-medium text-brand-700 transition hover:underline"
                                >
                                  <Eye className="h-3 w-3 shrink-0" />
                                  <span className="truncate">{a.name}</span>
                                </button>
                              ))}
                              {sub.ai_status === "pending" && !score && (
                                <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-500">Being marked…</span>
                              )}
                              {sub.feedback && <span className="w-full truncate italic text-slate-600">“{sub.feedback}”</span>}
                            </div>
                          )}

                          {/* The score, as its own block rather than a chip in a
                              row of chips. This is the answer to the question the
                              student opened the page to ask, so it is the biggest
                              thing on the row once it exists. */}
                          {score && (
                            <div className={`mt-2 inline-flex items-center gap-2.5 rounded-lg border px-3 py-2 ${
                              score.ai ? "border-violet-100 bg-violet-50/70" : "border-emerald-100 bg-emerald-50/70"
                            }`}>
                              {score.ai
                                ? <Sparkles className="h-4 w-4 shrink-0 text-violet-600" />
                                : <Trophy className="h-4 w-4 shrink-0 text-emerald-600" />}
                              <span className="flex items-baseline gap-1">
                                <span className={`text-xl font-bold leading-none tabular-nums ${score.ai ? "text-violet-800" : "text-emerald-800"}`}>
                                  {score.value}
                                </span>
                                {score.outOf && (
                                  <span className={`text-sm font-semibold ${score.ai ? "text-violet-500" : "text-emerald-600"}`}>
                                    / {score.outOf}
                                  </span>
                                )}
                              </span>
                              <span className="text-xs leading-tight text-slate-500">{score.source}</span>
                            </div>
                          )}

                          {sub && <QuestionBreakdown task={t} />}

                          {/* Nothing back yet — said plainly, with what it is
                              worth, so the row is not silent about marking. */}
                          {sub && !score && sub.ai_status !== "pending" && (
                            <p className="mt-2 text-xs text-slate-400">
                              Not marked yet{t.max_marks != null ? ` · worth ${t.max_marks} marks` : ""}
                            </p>
                          )}

                          {/* Why there is no Change button (Student BUG-007): the
                              server locks a hand-in once a teacher has checked it,
                              or once the due date has gone with no late window. */}
                          {sub && !t.can_submit && t.locked_reason && (
                            <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-slate-500">
                              <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              {LOCK_MESSAGES[t.locked_reason]}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Date and action travel together, centred on each other,
                          and the pair sits at the top of a tall row. Aligned
                          independently they drifted apart: a 36px button next to
                          a two-line date stack lined up with neither line of it. */}
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5 sm:pt-0.5">
                      <div className="flex flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-sm sm:w-44 sm:flex-none sm:flex-col sm:items-end sm:gap-1">
                        {t.due_date ? (
                          <span className="inline-flex items-center gap-1.5 text-slate-600">
                            <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" /> Due {fmt(t.due_date)}
                          </span>
                        ) : (
                          <span className="text-slate-400">No due date</span>
                        )}
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.badge}`}>{s.label}</span>
                        {cutoff && <span className="text-xs text-rose-500">Closes {fmt(cutoff)}</span>}
                      </div>

                      {/* Column 3 — the action. Always occupied, even when there
                          is nothing to press: an empty cell left a hole in the
                          row and made the column above it look misaligned. */}
                      <div className="sm:flex sm:w-28 sm:justify-end">
                        {t.can_submit ? (
                          /* Work already handed in can still be changed until a
                             teacher checks it or the due date passes — the backend
                             treats a re-submission as a fresh attempt. Quieter than the first Submit, because the
                             student has already done the thing this row asked for. */
                          <button
                            onClick={() => setOpen(t)}
                            title={sub ? "Change what you handed in" : "Hand in your work"}
                            className={`inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold shadow-sm transition sm:w-auto ${
                              sub
                                ? "border border-slate-200 bg-white text-slate-700 hover:border-brand-300 hover:text-brand-700"
                                : "bg-gradient-to-r from-accent-400 to-accent-500 text-white hover:brightness-95"
                            }`}
                          >
                            {sub ? <><RefreshCw className="h-3.5 w-3.5" /> Change</> : (t.questions?.length ?? 0) > 0 ? <><Upload className="h-4 w-4" /> Answer</> : <><Upload className="h-4 w-4" /> Submit</>}
                          </button>
                        ) : (
                          <span className="text-xs font-medium text-slate-400">
                            {sub
                              ? t.locked_reason === "checked" ? "Checked" : t.locked_reason === "due_passed" ? "Closed" : "Handed in"
                              : "Closed"}
                          </span>
                        )}
                      </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      )}

      {open && ((open.questions?.length ?? 0) > 0
        ? <QuestionsSubmitModal task={open} onClose={() => setOpen(null)} />
        : <SubmitModal task={open} onClose={() => setOpen(null)} />)}
      {preview && <AttachmentViewer file={preview} onClose={() => setPreview(null)} />}
    </>
  );
}

