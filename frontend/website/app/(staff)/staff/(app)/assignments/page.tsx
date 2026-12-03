"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiFetch, fetchAllPages, schoolToday, type AiAssignmentQuestion, type HomeworkAttachment, type HomeworkQuestion, type HomeworkTask, type Page } from "@skolar/api";
import { AttachmentViewer, BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, FilterTile, Pager, SelectCheckbox, useBulkSelection } from "@skolar/ui";
import { AlertTriangle, Check, CheckCircle2, ClipboardCheck, ClipboardList, Clock, Download, FileText, ImageIcon, Loader2, Paperclip, Pencil, Plus, Sparkles, Trash2, Trophy, X } from "lucide-react";
import { Card } from "@staff/components/ui";
import { ConfirmModal, Toast, useToast } from "@staff/components/actions";
import { useAiAccess, useSchoolHours, useStaff } from "@staff/lib/hooks";
import { useMyClasses } from "@staff/lib/my-classes";
import { bulkMessage, deleteEach } from "@staff/lib/bulk";
import { DateFilter, inDateRange } from "@staff/lib/list-filters";
import { QuestionsEditor, filledQuestions, fromAiDraft, questionsProblem } from "@staff/components/questions-editor";
import { QuestionMarking } from "@staff/components/question-marking";

const STATUS: Record<string, { label: string; badge: string }> = {
  active: { label: "Active", badge: "bg-blue-50 text-blue-700" },
  due_soon: { label: "Due soon", badge: "bg-amber-50 text-amber-700" },
  overdue: { label: "Overdue", badge: "bg-rose-50 text-rose-700" },
  completed: { label: "Completed", badge: "bg-emerald-50 text-emerald-700" },
};
const inp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
function fmt(d: string | null) { if (!d) return "No due date"; try { return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }); } catch { return d; } }

/** Sends one hand-in (back) to the AI marker. Offered wherever a row has no
 *  usable AI mark — a run that failed, one that never finished, or work that
 *  was never queued for marking at all — and beside a mark the teacher doubts.
 *
 *  Declared here rather than inside the drawer: a component defined in a render
 *  body is a new type on every render, so React unmounts and remounts it each
 *  time the polling query returns. */
function RerunButton({ onClick, pending, label }: { onClick: () => void; pending: boolean; label: string }) {
  return (
    <button
      onClick={onClick}
      disabled={pending}
      className="inline-flex items-center gap-1 text-xs font-semibold text-violet-700 transition hover:underline disabled:opacity-50"
    >
      <Sparkles className="h-3.5 w-3.5" /> {label}
    </button>
  );
}

/** The marking pile for one task: who handed in, what they handed in, grading it. */
function SubmissionsDrawer({ task, onClose, notify }: { task: HomeworkTask; onClose: () => void; notify: (m: string) => void }) {
  const qc = useQueryClient();
  // AI marking only when the school's plan includes it; manual review always works.
  const aiMarking = useAiAccess().allows("grading");
  const subsQ = useQuery({
    queryKey: ["hw-submissions", task.id],
    queryFn: () => api.homeworkSubmissions(task.id),
    // Marking runs in the background, after the request that opened this drawer
    // has already answered — so nothing would ever replace "AI is reading this…"
    // on its own. Poll while at least one row is pending, and stop as soon as
    // the pile has settled rather than holding an open timer on a quiet screen.
    refetchInterval: (q) =>
      (q.state.data ?? []).some((s) => s.ai_status === "pending") ? 5000 : false,
  });
  const [grades, setGrades] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  // The attachment currently open in the inline viewer, if any.
  const [preview, setPreview] = useState<HomeworkAttachment | null>(null);

  const regradeMut = useMutation({
    mutationFn: (id: string) => api.aiGradeHomeworkSubmission(id),
    // Straight back to the server rather than patching the row here: the reply
    // is only "queued", and the refetch it triggers is what starts the polling.
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hw-submissions", task.id] });
      notify("Sent to the AI marker — the result appears here shortly.");
    },
    // The server's own reason, when it gave one: "AI marking is switched off",
    // "nothing to mark". A flat "couldn't" sends the teacher looking at the
    // submission when the answer is in the reply.
    onError: (e: Error) => notify(e.message || "Couldn't start AI marking for that one."),
  });

  /** Hand this assignment's whole pile to the AI marker in one press.
   *
   *  The per-row "Mark this with AI" takes one hand-in; this takes all of them,
   *  so a teacher opens the assignment once rather than clicking down the list.
   *  The server queues every gradable row as `pending` and works through them,
   *  and the poll above fills each card in as its mark lands — which is what
   *  the progress line below counts.
   *
   *  It marks against what the teacher already decided: this task's total marks
   *  and its description, which the grader reads as the rubric. Nothing here
   *  sets a grade — each mark arrives as a suggestion the teacher accepts with
   *  "Use this", or ignores.
   */
  const checkAllMut = useMutation({
    mutationFn: () => api.aiCheckHomework(task.id),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["hw-submissions", task.id] });
      notify(`Marking ${r.queued} hand-in${r.queued === 1 ? "" : "s"} — each appears here as it is read.`);
    },
    // The server's own reason: "AI marking is switched off", "nobody has handed
    // anything in yet". More use than a flat "couldn't".
    onError: (e: Error) => notify(e.message || "Couldn't start AI marking for this assignment."),
  });

  const reviewMut = useMutation({
    mutationFn: (id: string) => api.reviewHomeworkSubmission(id, { grade: grades[id], feedback: feedback[id] }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hw-submissions", task.id] });
      qc.invalidateQueries({ queryKey: ["homework"] });
      notify("Marked as reviewed ✓");
    },
    onError: () => notify("Couldn't save the review"),
  });

  const subs = subsQ.data ?? [];
  // Set question by question: each hand-in is marked per question below.
  const byQuestion = (task.questions?.length ?? 0) > 0;

  /** The number out of a grade box, whatever shape it was written in: "16",
   *  "16/20", "16 / 20". Letter grades ("A+") have no number and are skipped
   *  rather than counted as zero, which would drag an average down. */
  function markOf(grade: string | null | undefined): number | null {
    if (!grade) return null;
    const m = /^\s*(\d+(?:\.\d+)?)/.exec(grade);
    return m ? Number(m[1]) : null;
  }

  // What the class scored so far. Read from the grade actually saved on each
  // row — the teacher's own, or the AI's once accepted — so this can never
  // disagree with the marks printed beside the names.
  const outOf = task.max_marks ?? null;
  const scored = subs.map((s) => markOf(s.grade)).filter((n): n is number => n !== null);
  const average = scored.length ? scored.reduce((a, b) => a + b, 0) / scored.length : null;

  // What the AI can actually be asked to read: an empty row has nothing to mark
  // and the server skips it, so counting it would leave the progress line one
  // short forever.
  const gradable = subs.filter((s) => (s.content ?? "").trim() || s.attachments.length > 0);
  const marking = gradable.filter((s) => s.ai_status === "pending").length;
  const marked = gradable.filter((s) => s.ai_status && s.ai_status !== "pending").length;
  // isFetching too, not just the two states either side of it: the mutation
  // answers "queued" before the refetch it triggers has turned the rows
  // pending, and without it the button flicks back to enabled in that gap
  // and invites a second press that would re-queue the whole class.
  const running = checkAllMut.isPending || subsQ.isFetching || marking > 0;
  // "unreadable" is the grader's own word for a page it could not make out.
  // Named below, so a run that half-worked says which pages still need a
  // teacher rather than reporting nothing.
  const unreadable = gradable.filter((s) => s.ai_status === "unreadable");

  // Centred, not a right-hand drawer: marking is the task you opened this
  // screen to do, so it takes the middle rather than sitting beside a list
  // you are no longer reading. Capped at 88vh so the hand-ins scroll inside
  // it instead of the page moving underneath.
  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40" onClick={onClose}>
      <div className="flex h-full w-full flex-col overflow-hidden bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 p-5">
          <div className="min-w-0">
            <h3 className="truncate text-lg font-bold text-ink-900">{task.title}</h3>
            <p className="mt-0.5 text-sm text-slate-500">
              {task.submissions_count}/{task.total_students} submitted
              {task.late_count > 0 && <span className="text-amber-600"> · {task.late_count} late</span>}
              {task.reviewed_count > 0 && <span className="text-emerald-600"> · {task.reviewed_count} reviewed</span>}
            </p>
            {/* The marks so far, at a glance — otherwise the only way to know
                what the class scored was to read every row and add up. */}
            {scored.length > 0 && (
              <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="inline-flex items-center gap-1.5 font-semibold text-ink-800">
                  <Trophy className="h-4 w-4 text-amber-500" />
                  Average {Number(average!.toFixed(1))}{outOf ? `/${outOf}` : ""}
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-slate-500">{scored.length} of {subs.length} marked</span>
                {outOf != null && (
                  <>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-500">
                      highest {Math.max(...scored)}/{outOf} · lowest {Math.min(...scored)}/{outOf}
                    </span>
                  </>
                )}
              </p>
            )}
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>

        {/* Check the whole class in one press.
            Sits directly under the title rather than in the page header behind
            this drawer: marking is per-assignment, and the control that starts
            it belongs beside the pile it is about to read.

            Laid out as a labelled tool rather than a coloured banner — an icon,
            a name, one line of supporting text and the action on the right.
            The colour is carried by the icon alone, so this reads as part of
            the drawer rather than as an advert sitting on top of it. */}
        {aiMarking && gradable.length > 0 && (
          <div className="shrink-0 border-b border-slate-100 bg-slate-50/70 px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-violet-50 text-violet-600">
                <Sparkles className="h-[18px] w-[18px]" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink-900">
                  {running ? `Marking ${marked} of ${gradable.length}` : "AI marking"}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
                  {running
                    ? "Reading each hand-in in turn. Marks appear below as they land — you can leave this open."
                    : byQuestion
                      ? <>Marks every answer question by question, against the expected answers you wrote. You can change any question&apos;s mark afterwards.</>
                      : <>Marks every hand-in out of {task.max_marks ?? 100}, against your description as the rubric. Each mark is a suggestion for you to accept.</>}
                </p>
              </div>
              <button
                onClick={() => checkAllMut.mutate()}
                disabled={running}
                className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg bg-violet-600 px-3.5 text-[13px] font-semibold text-white shadow-sm transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-55"
              >
                {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {running ? "Marking…" : `Check all ${gradable.length}`}
              </button>
            </div>

            {/* A determinate bar, because the total is known: the teacher can see
                how much of the class is left rather than watching a spinner. */}
            {running && (
              <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full rounded-full bg-violet-500 transition-all duration-500"
                  style={{ width: `${Math.round((marked / gradable.length) * 100)}%` }}
                />
              </div>
            )}

            {/* Its own line, and only when it applies. Folded into the sentence
                above it read as a wall of warning on a screen that is usually
                fine. */}
            {!running && !task.max_marks && (
              <p className="mt-2.5 flex items-start gap-1.5 text-xs leading-relaxed text-amber-700">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>This assignment has no <span className="font-semibold">Total marks</span> — set it to have the class marked out of your own number.</span>
              </p>
            )}
            {!running && unreadable.length > 0 && (
              <p className="mt-2.5 flex items-start gap-1.5 text-xs font-medium leading-relaxed text-rose-600">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>Couldn&apos;t read {unreadable.length}: {unreadable.map((s) => s.student_name ?? "a student").join(", ")}. Mark these yourself.</span>
              </p>
            )}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {subsQ.isLoading ? (
            <p className="flex items-center gap-2 py-8 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
          ) : subs.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-400">Nobody has handed this in yet.</p>
          ) : (
            <ul className="space-y-3">
              {subs.map((s) => (
                <li key={s.id} className="rounded-xl border border-slate-100 p-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-ink-800">{s.student_name ?? "Student"}</span>
                    {s.admission_no && <span className="text-xs text-slate-400">#{s.admission_no}</span>}
                    {s.is_late && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700">Late</span>}
                    {s.status === "reviewed" && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">Reviewed</span>}
                    {/* The mark itself, in the row header where a teacher
                        scanning the pile looks — not buried in the input below,
                        which reads as a box to fill rather than a result. */}
                    {s.grade && (
                      <span className="rounded-md bg-ink-900/5 px-2 py-0.5 text-xs font-bold tabular-nums text-ink-800">
                        {s.grade}{outOf != null && !s.grade.includes("/") ? `/${outOf}` : ""}
                      </span>
                    )}
                    <span className="ml-auto text-xs text-slate-400">{fmt(s.submitted_at)}</span>
                  </div>
                  {!byQuestion && s.content && <p className="mt-2 whitespace-pre-wrap text-sm text-ink-700">{s.content}</p>}
                  {!byQuestion && s.attachments.length > 0 && (
                    <ul className="mt-2 flex flex-wrap gap-3">
                      {s.attachments.map((f, i) => (
                        <li key={`${f.name}-${i}`}>
                          {/* Opens in-place rather than downloading or spawning a tab,
                              so marking isn't interrupted by a context switch. */}
                          <button
                            onClick={() => setPreview(f)}
                            title={`Preview ${f.name}`}
                            className="inline-flex items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-sm font-medium text-brand-700 transition hover:bg-brand-50 hover:underline"
                          >
                            {f.type.startsWith("image/") ? <ImageIcon className="h-4 w-4" /> : <FileText className="h-4 w-4" />} {f.name}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {/* What the AI made of this, before the teacher decides.
                      Its mark is offered, never silently applied to the boxes
                      below — the teacher accepts it with a click or ignores it. */}
                  {s.ai_status === "pending" && (
                    <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-500">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> AI is reading this submission…
                    </p>
                  )}
                  {s.ai_status === "graded" && (
                    <div className="mt-2 rounded-lg border border-violet-100 bg-violet-50/60 p-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-violet-700">
                          <Sparkles className="h-3.5 w-3.5" /> AI suggests {s.ai_marks}/{s.ai_max_marks}
                        </span>
                        {s.ai_confidence && (
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            s.ai_confidence === "high" ? "bg-emerald-100 text-emerald-700"
                            : s.ai_confidence === "medium" ? "bg-amber-100 text-amber-700"
                            : "bg-rose-100 text-rose-700"}`}>
                            {s.ai_confidence} confidence
                          </span>
                        )}
                        {/* Question by question the AI's marks are already in the
                            boxes below, so there is nothing to copy across. */}
                        {!byQuestion && (
                          <button
                            onClick={() => {
                              setGrades((g) => ({ ...g, [s.id]: `${s.ai_marks}/${s.ai_max_marks}` }));
                              setFeedback((f) => ({ ...f, [s.id]: s.ai_feedback ?? "" }));
                            }}
                            className="ml-auto text-xs font-semibold text-violet-700 hover:underline"
                          >
                            Use this
                          </button>
                        )}
                      </div>
                      {s.ai_feedback && <p className="mt-1.5 text-xs leading-relaxed text-ink-700">{s.ai_feedback}</p>}
                      {/* A second opinion, for a mark the teacher doubts. It
                          replaces the AI's reading only — the boxes below, and
                          any grade already saved there, are untouched. */}
                      {aiMarking && <div className="mt-1.5"><RerunButton onClick={() => regradeMut.mutate(s.id)} pending={regradeMut.isPending && regradeMut.variables === s.id} label="Read it again" /></div>}
                    </div>
                  )}
                  {/* The two failure states, kept to one quiet line each. Both
                      say the same thing to a teacher — no mark came back, grade
                      it yourself or ask again — so neither earns a box.

                      The underlying reason moves to the tooltip. It is always a
                      deployment problem (a missing key, a service down) rather
                      than anything about the student's work, so it is noise on
                      the card and only wanted when someone goes looking. */}
                  {(s.ai_status === "failed" || s.ai_status === "unreadable") && (
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span
                        title={s.ai_error || undefined}
                        className={`text-xs ${s.ai_status === "unreadable" ? "text-amber-700" : "text-slate-500"}`}
                      >
                        {s.ai_status === "unreadable" ? "The AI couldn't read this one." : "AI marking didn't run."}
                      </span>
                      {aiMarking && <RerunButton onClick={() => regradeMut.mutate(s.id)} pending={regradeMut.isPending && regradeMut.variables === s.id} label="Try again" />}
                    </div>
                  )}
                  {/* No status at all: submitted before AI marking was switched
                      on, or recorded by hand from a paper register. Nothing is
                      wrong, so this stays a quiet offer rather than a warning. */}
                  {aiMarking && !s.ai_status && (
                    <div className="mt-2"><RerunButton onClick={() => regradeMut.mutate(s.id)} pending={regradeMut.isPending && regradeMut.variables === s.id} label="Mark this with AI" /></div>
                  )}

                  {byQuestion ? (
                    <QuestionMarking
                      key={`${s.id}-${s.ai_graded_at ?? ""}-${s.reviewed_at ?? ""}`}
                      task={task} sub={s} onPreview={setPreview} notify={notify}
                      onSaved={() => {
                        qc.invalidateQueries({ queryKey: ["hw-submissions", task.id] });
                        qc.invalidateQueries({ queryKey: ["homework"] });
                      }}
                    />
                  ) : (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {/* Kept a free text box — a grade here may be "16", "16/20"
                        or "A+", and forcing a number would lose the last of
                        those. The suffix just says what the work is out of, so
                        the teacher is not marking against a remembered number. */}
                    <span className="inline-flex h-9 items-center rounded-lg border border-slate-200 focus-within:border-brand-500">
                      <input
                        value={grades[s.id] ?? s.grade ?? ""}
                        onChange={(e) => setGrades((g) => ({ ...g, [s.id]: e.target.value }))}
                        placeholder="Marks"
                        maxLength={32}
                        className="h-full w-20 rounded-l-lg bg-transparent px-2.5 text-sm tabular-nums outline-none"
                      />
                      {outOf != null && <span className="pr-2.5 text-sm font-medium text-slate-400">/ {outOf}</span>}
                    </span>
                    <input value={feedback[s.id] ?? s.feedback ?? ""} onChange={(e) => setFeedback((f) => ({ ...f, [s.id]: e.target.value }))} placeholder="Feedback for the student" className="h-9 flex-1 rounded-lg border border-slate-200 px-2.5 text-sm outline-none focus:border-brand-500" />
                    <button onClick={() => reviewMut.mutate(s.id)} disabled={reviewMut.isPending} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-3 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
                      <CheckCircle2 className="h-4 w-4" /> {s.status === "reviewed" ? "Update" : "Mark reviewed"}
                    </button>
                  </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {preview && <AttachmentViewer file={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}

/** The four tiles double as the list filter. Each names the assignments it
 *  covers, so a tile's count and the rows it reveals come from one predicate.
 *
 *  `subs` is the exception and deliberately so: that tile counts *submissions*
 *  across every assignment, while the list it filters is *assignments*. 5
 *  submissions can live in 2 assignments, so the number and the row count are
 *  answering different questions — the tile's tooltip and the list heading both
 *  say which. */
type Tile = "all" | "active" | "overdue" | "subs";
const TILE_MATCHES: Record<Tile, (h: HomeworkTask) => boolean> = {
  all: () => true,
  active: (h) => h.status === "active" || h.status === "due_soon",
  overdue: (h) => h.status === "overdue",
  subs: (h) => (h.submissions_count ?? 0) > 0,
};
const TILE_LABEL: Record<Tile, string> = {
  all: "All", active: "Active", overdue: "Overdue", subs: "With submissions",
};

export default function AssignmentsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const staffQ = useStaff();
  const teacherId = staffQ.data?.id ?? null;
  // "Generate with AI" only when the school's plan includes the assignment writer.
  const aiDraft = useAiAccess().allows("assignment");

  // Every task, not the first 100: a teacher who has set more than a page of
  // work would otherwise find the older ones missing from the list and from
  // every filter below. The API pages at 100, so the pages are read together.
  const hwQ = useQuery({
    queryKey: ["homework", "all"],
    queryFn: () => fetchAllPages((limit, offset) => apiFetch<Page<HomeworkTask>>(`/api/erp/homework?limit=${limit}&offset=${offset}`)),
  });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });

  const className = useMemo(() => Object.fromEntries((classesQ.data?.items ?? []).map((c) => [c.id, c.name])), [classesQ.data]);
  const subjectName = useMemo(() => Object.fromEntries((subjectsQ.data?.items ?? []).map((s) => [s.id, s.name])), [subjectsQ.data]);
  const sectionLabel = useMemo(() => Object.fromEntries((sectionsQ.data?.items ?? []).map((s) => [s.id, `${className[s.class_id] ?? "Class"} ${s.name}`.trim()])), [sectionsQ.data, className]);

  // A teacher assigns homework only to their OWN sections (class-teacher of, or taught
  // in the timetable). Falls back to all if nothing is assigned yet.
  const ttQ = useQuery({ queryKey: ["my-timetable", teacherId], queryFn: () => api.timetableByTeacher(teacherId!), enabled: !!teacherId });
  const mySections = useMemo(() => {
    const all = sectionsQ.data?.items ?? [];
    const ids = new Set<string>();
    (ttQ.data?.items ?? []).forEach((s) => { if (s.section_id) ids.add(s.section_id); });
    all.forEach((s) => { if (teacherId && (s.class_teacher_id === teacherId || s.assistant_teacher_id === teacherId)) ids.add(s.id); });
    return ids.size ? all.filter((s) => ids.has(s.id)) : all;
  }, [sectionsQ.data, ttQ.data, teacherId]);
  const myClassIds = useMemo(() => new Set(mySections.map((s) => s.class_id)), [mySections]);
  const myClasses = useMemo(() => (classesQ.data?.items ?? []).filter((c) => myClassIds.has(c.id)), [classesQ.data, myClassIds]);

  // Only assignments this teacher created, plus the ones the principal or the
  // office set for a class they are class teacher of — nobody else marks those
  // (XP-021). Falls back to all if the record isn't linked yet.
  const isMine = useCallback(
    (h: HomeworkTask) => h.teacher_id === teacherId || h.looked_after_by === teacherId,
    [teacherId],
  );
  const mine = useMemo(() => {
    const all = hwQ.data?.items ?? [];
    return teacherId ? all.filter(isMine) : all;
  }, [hwQ.data, teacherId, isMine]);
  // Edit and Delete are the owner's (the API refuses anyone else); a task with
  // no owner is open to the teachers of its class.
  const canEdit = (h: HomeworkTask) => !teacherId || !h.teacher_id || h.teacher_id === teacherId;

  const [query, setQuery] = useState("");
  const [fClass, setFClass] = useState("");
  const [fSection, setFSection] = useState("");
  const [fSubject, setFSubject] = useState("");
  const [fStatus, setFStatus] = useState("");
  const [fType, setFType] = useState("");
  const [fPublish, setFPublish] = useState("");
  const [dueFrom, setDueFrom] = useState("");
  const [dueTo, setDueTo] = useState("");
  const [tile, setTile] = useState<Tile>("all");
  const [offset, setOffset] = useState(0);

  // The filters offer the teacher's OWN classes, sections and subjects only.
  const my = useMyClasses();
  const classOptions = my.classes.map((c) => ({ value: c.id, label: c.name }));
  const sectionOptions = my.sectionsOf(fClass).map((o) => ({ value: o.sectionId, label: o.sectionName }));
  const sectionsInClass = useMemo(
    () => new Set(my.options.filter((o) => o.classId === fClass).map((o) => o.sectionId)),
    [my.options, fClass],
  );
  // Subjects: the ones the teacher's tasks in the picked class (and section) are set in,
  // so every choice narrows the list rather than emptying it.
  const subjectOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const h of hwQ.data?.items ?? []) {
      if (!h.subject_id || !sectionsInClass.has(h.section_id)) continue;
      if (fSection && h.section_id !== fSection) continue;
      if (teacherId && !isMine(h)) continue;
      ids.add(h.subject_id);
    }
    return [...ids].map((id) => ({ value: id, label: subjectName[id] ?? "Subject" })).sort((a, b) => a.label.localeCompare(b.label));
  }, [hwQ.data, sectionsInClass, fSection, teacherId, subjectName, isMine]);
  const pickClass = (v: string) => { setFClass(v); setFSection(""); setFSubject(""); };
  const pickSection = (v: string) => { setFSection(v); setFSubject(""); };
  const clearFilters = () => {
    setQuery(""); pickClass(""); setFStatus(""); setFType(""); setFPublish(""); setDueFrom(""); setDueTo(""); setTile("all");
  };
  const activeFilters = [query, fClass, fSection, fSubject, fStatus, fType, fPublish, dueFrom, dueTo].filter(Boolean).length + (tile !== "all" ? 1 : 0);

  const kpis = useMemo(() => ({
    total: mine.length,
    active: mine.filter(TILE_MATCHES.active).length,
    overdue: mine.filter(TILE_MATCHES.overdue).length,
    // A sum of submissions across assignments, not a count of assignments —
    // see TILE_MATCHES.subs for why this tile's number and its row count differ.
    subs: mine.reduce((n, h) => n + (h.submissions_count ?? 0), 0),
  }), [mine]);

  const filtered = useMemo(() => mine.filter(
    (h) =>
      TILE_MATCHES[tile](h) &&
      (!query.trim() || h.title.toLowerCase().includes(query.toLowerCase())) &&
      (!fClass || sectionsInClass.has(h.section_id)) &&
      (!fSection || h.section_id === fSection) &&
      (!fSubject || h.subject_id === fSubject) &&
      (!fStatus || h.status === fStatus) &&
      (!fType || h.task_type === fType) &&
      (!fPublish || (h.publish_status ?? "published") === fPublish) &&
      inDateRange(h.due_date, dueFrom, dueTo),
  ), [mine, tile, query, fClass, sectionsInClass, fSection, fSubject, fStatus, fType, fPublish, dueFrom, dueTo]);

  // Paged on screen; selection and "all matching" reach across every page.
  const PER = 25;
  const filterKey = [tile, query, fClass, fSection, fSubject, fStatus, fType, fPublish, dueFrom, dueTo].join("|");
  useEffect(() => setOffset(0), [filterKey]);
  const visible = filtered.slice(offset, offset + PER);
  const selection = useBulkSelection(visible.filter(canEdit).map((h) => h.id), filterKey);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  async function runBulkDelete() {
    const ids = selection.allMatching ? filtered.map((h) => h.id) : selection.ids;
    setBulkBusy(true);
    const r = await deleteEach(ids, (id) => api.deleteHomework(id));
    setBulkBusy(false); setBulkOpen(false); selection.clear();
    qc.invalidateQueries({ queryKey: ["homework"] });
    notify(bulkMessage(r.done === 1 ? "assignment" : "assignments", r));
  }

  /** Clicking the tile that is already on clears it. */
  const pickTile = (t: Tile) => setTile((cur) => (cur === t && t !== "all" ? "all" : t));

  /** Hand every assignment on this page to the AI marker.
   *
   * The per-assignment "Check" opens one pile; this is the whole desk. It walks
   * the filtered list and queues each task, so a teacher returning after a week
   * presses one button rather than one per assignment.
   *
   * The marker reads what was handed in — typed answers, photographed pages
   * (JPEG/PNG/GIF/WebP) and PDFs — and marks against that task's own title,
   * description and max marks. Every task type goes the same way.
   *
   * Sequential on purpose: each call queues a whole class, and firing thirty at
   * once would rate-limit the model. One task that cannot be read does not stop
   * the rest.
   */
  const [aiAll, setAiAll] = useState({ running: false, done: 0, total: 0 });

  async function checkEverythingWithAi() {
    const tasks = filtered.filter((h) => (h.submissions_count ?? 0) > 0);
    if (!tasks.length) { notify("Nothing to check yet — no assignment has a hand-in."); return; }
    setAiAll({ running: true, done: 0, total: tasks.length });
    let queued = 0, failed = 0;
    for (const [i, h] of tasks.entries()) {
      try { queued += (await api.aiCheckHomework(h.id)).queued ?? 0; }
      catch { failed++; }
      setAiAll({ running: true, done: i + 1, total: tasks.length });
    }
    setAiAll({ running: false, done: tasks.length, total: tasks.length });
    qc.invalidateQueries({ queryKey: ["homework"] });
    notify(failed
      ? `Queued ${queued} hand-in(s); ${failed} assignment(s) could not be sent.`
      : `Marking ${queued} hand-in(s) across ${tasks.length} assignment(s) — grades appear as each is read.`);
  }


  // ---- Create ----
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ classId: "", sectionId: "", subjectId: "", title: "", description: "", taskType: "assignment", maxMarks: "", homeworkDate: "", lastDate: "" });
  const [allowUpload, setAllowUpload] = useState(true);
  const [notifyClass, setNotifyClass] = useState(true);
  /*  Draft or published. The form had no such control and the payload
   *  hard-coded "published", so every one of the school's 71 tasks was live the
   *  moment it was saved — a teacher writing next week's assignment had no way
   *  to keep it off the class's screen while they finished it.  */
  const [isDraft, setIsDraft] = useState(false);
  const [files, setFiles] = useState<Array<{ name: string; type: string; url: string }>>([]);
  // Answered, uploaded and marked one by one. Empty keeps the one-piece shape.
  const [questions, setQuestions] = useState<HomeworkQuestion[]>([]);
  const qTotal = filledQuestions(questions).reduce((n, q) => n + (Number(q.marks) || 0), 0);
  const sectionsForClass = mySections.filter((s) => s.class_id === form.classId);
  const rosterQ = useQuery({ queryKey: ["roster", form.sectionId], queryFn: () => api.students(form.sectionId), enabled: !!form.sectionId });

  // Highlights the drop zone while a file is over it.
  const [dragging, setDragging] = useState(false);

  const MAX = 5 * 1024 * 1024; // 5 MB per file
  function addFiles(list: FileList | null) {
    if (!list) return;
    Array.from(list).forEach((f) => {
      const ok = f.type === "application/pdf" || f.type.startsWith("image/");
      if (!ok) return notify(`${f.name}: only PDF and images are allowed.`);
      if (f.size > MAX) return notify(`${f.name} is over 5 MB — skipped.`);
      const reader = new FileReader();
      reader.onload = () => setFiles((p) => [...p, { name: f.name, type: f.type, url: String(reader.result) }]);
      reader.readAsDataURL(f);
    });
  }
  function resetForm() {
    setForm({ classId: "", sectionId: "", subjectId: "", title: "", description: "", taskType: "assignment", maxMarks: "", homeworkDate: "", lastDate: "" });
    setFiles([]); setAllowUpload(true); setNotifyClass(true); setIsDraft(false);
    setAiOpen(false); setAi({ topic: "", level: "grade-appropriate", count: "5" }); setAiErr(null);
    setMarkingGuide("");
    setQuestions([]);
  }

  // ---- Draft with AI ----
  //
  // Writing an assignment is the slowest part of setting one: a teacher knows
  // the topic and the class, and spends twenty minutes turning that into
  // questions. This produces the first draft — title, questions and a mark
  // total — from the topic plus the class and subject already chosen on the
  // form, and leaves every word editable.
  //
  // It fills the form; it never posts. Nothing reaches a student until the
  // teacher presses Give Assignment.
  const [aiOpen, setAiOpen] = useState(false);
  const [ai, setAi] = useState({ topic: "", level: "grade-appropriate", count: "5" });
  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState<string | null>(null);

  // The answers the AI wrote alongside the questions — teacher-only, kept off
  // every student route, and read by the AI marker when it checks a hand-in.
  const [markingGuide, setMarkingGuide] = useState("");

  async function generateWithAi() {
    if (!ai.topic.trim()) { setAiErr("Say what the assignment should be about."); return; }
    setAiBusy(true); setAiErr(null);
    const n = Math.min(Math.max(Number(ai.count) || 5, 1), 20);
    // A structured, metered endpoint rather than the chat assistant: this used
    // to send a prompt through assistantAsk, which spent one of the teacher's
    // free chats on every draft and asked for JSON in prose.
    const difficulty = ai.level === "easier than usual" ? "easy" : ai.level === "challenging" ? "hard" : "mixed";
    try {
      const res = await api.aiTeacherGenerate({
        kind: "assignment",
        topic: ai.topic.trim(),
        class_name: className[form.classId] || undefined,
        subject: subjectName[form.subjectId] || undefined,
        section_id: form.sectionId || undefined,
        subject_id: form.subjectId || undefined,
        num_questions: n,
        difficulty,
        total_marks: Number(form.maxMarks) > 0 ? Number(form.maxMarks) : undefined,
      });
      const draft = res.draft as { title: string; instructions?: string; questions?: AiAssignmentQuestion[]; max_marks: number };
      // The questions arrive as questions — each with its marks and expected
      // answer — so the class answers them one by one and the AI marks each.
      const drafted = fromAiDraft(draft.questions ?? []);
      setForm((f) => ({
        ...f,
        title: draft.title?.trim() || f.title,
        description: drafted.length ? (draft.instructions?.trim() ?? "") : res.description?.trim() || f.description,
        maxMarks: draft.max_marks ? String(draft.max_marks) : f.maxMarks,
      }));
      if (drafted.length) { setQuestions(drafted); setMarkingGuide(""); }
      else setMarkingGuide(res.marking_guide ?? "");
      setAiOpen(false);
      notify("Draft ready — read it through before you give it out.");
    } catch (e) {
      setAiErr(e instanceof Error && e.message ? e.message : "The draft did not come back. Try again, or write it yourself.");
    } finally {
      setAiBusy(false);
    }
  }


  // ---- Edit ----
  // The same modal serves both: editId null = creating, set = editing that task.
  const [editId, setEditId] = useState<string | null>(null);
  const isEdit = editId !== null;
  /*  No date in the past (Teacher TEST 2 BUG-009), on the school's clock. An
   *  edit keeps a past date the homework already had - last week's homework
   *  stays last week's - but cannot be moved to another past day. The server
   *  holds the same rule (homework.check_task_dates).  */
  const schoolHours = useSchoolHours();
  const today = schoolToday(schoolHours);
  const [savedDates, setSavedDates] = useState<{ assigned: string; last: string } | null>(null);
  const earliest = (saved?: string) => (saved && saved < today ? saved : today);
  const pastDate = (value: string, saved?: string) => !!value && value < today && value !== saved;

  function openEdit(h: HomeworkTask) {
    const section = (sectionsQ.data?.items ?? []).find((s) => s.id === h.section_id);
    setForm({
      classId: section?.class_id ?? "",
      sectionId: h.section_id,
      subjectId: h.subject_id ?? "",
      title: h.title,
      description: h.description ?? "",
      taskType: h.task_type,
      maxMarks: h.max_marks == null ? "" : String(h.max_marks),
      homeworkDate: h.assigned_date ?? "",
      // Older tasks may carry only a due_date; fall back to it so the deadline
      // field is never blank for a task that actually has one.
      lastDate: h.last_submission_date ?? h.due_date ?? "",
    });
    setSavedDates({ assigned: h.assigned_date ?? "", last: h.last_submission_date ?? h.due_date ?? "" });
    setFiles(h.attachments ?? []);   // existing files, so they can be viewed and kept
    setAllowUpload(h.allow_upload ?? true);
    // A draft is stored with notify off because it was a draft, not because the
    // teacher chose silence, so publishing one starts ticked, as Create does.
    setNotifyClass(h.publish_status === "draft" ? true : (h.notify ?? true));
    setIsDraft(h.publish_status === "draft");
    setQuestions(h.questions ?? []);
    setEditId(h.id);
    setOpen(true);
  }
  function closeModal() { setOpen(false); setEditId(null); setSavedDates(null); resetForm(); }

  const updateMut = useMutation({
    mutationFn: () => api.updateHomework(editId!, {
      title: form.title.trim(),
      description: form.description,
      task_type: form.taskType,
      // Blank means "no ceiling set" — nulled rather than omitted so clearing
      // the field actually clears it, and the grader falls back to 100.
      max_marks: qTotal > 0 ? qTotal : form.maxMarks.trim() ? Number(form.maxMarks) : null,
      publish_status: isDraft ? "draft" : "published",
      allow_upload: allowUpload,
      notify: notifyClass,
      // Whole-list replace; each kept question keeps its id, so answers
      // already handed in stay attached to it.
      questions: filledQuestions(questions),
      // "" means the teacher cleared the field; null clears it server-side.
      subject_id: form.subjectId || null,
      // Omitted rather than nulled when blank: the column is NOT NULL, so a
      // task always has a date of homework — it can be moved, not removed.
      ...(form.homeworkDate ? { assigned_date: form.homeworkDate } : {}),
      // One deadline, stored in both columns: due_date is what the derived
      // status and every portal's "Due" label read, last_submission_date is the
      // cutoff. The form collects a single date for both.
      due_date: form.lastDate || null,
      last_submission_date: form.lastDate || null,
      // Whole-list replace: whatever is left in the modal is what is kept.
      attachments: files,
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["homework"] }); closeModal(); notify("Assignment updated ✓"); },
    // The server's reason when it has one ("The due date cannot be in the past").
    onError: (e) => notify(e instanceof Error && e.message ? e.message : "Couldn't save the changes — try again."),
  });

  const createMut = useMutation({
    mutationFn: () => api.createHomework({
      section_id: form.sectionId,
      title: form.title.trim(),
      description: form.description,
      task_type: form.taskType,
      max_marks: qTotal > 0 ? qTotal : form.maxMarks.trim() ? Number(form.maxMarks) : undefined,
      publish_status: isDraft ? "draft" : "published",
      // A draft rings nobody. Publishing it later is what tells the class.
      allow_upload: allowUpload,
      notify: notifyClass && !isDraft,
      subject_id: form.subjectId || undefined,
      teacher_id: teacherId ?? undefined,
      assigned_date: form.homeworkDate || undefined,
      due_date: form.lastDate || undefined,
      last_submission_date: form.lastDate || undefined,
      total_students: rosterQ.data?.meta.total ?? 0,
      attachments: files,
      marking_guide: markingGuide.trim() || null,
      questions: filledQuestions(questions),
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["homework"] }); setOpen(false); resetForm(); notify("Assignment given to the class ✓"); },
    onError: (e) => notify(e instanceof Error && e.message ? e.message : "Couldn't create — try again."),
  });
  /*  The one thing standing between this form and a save, named.
   *
   *  Submitting an empty form used to fire no request and show nothing at all —
   *  no message, no required attribute, no flagged field — and the button
   *  stayed enabled, so the teacher was left clicking something that did
   *  nothing. Stated here so the footer can print it and the button can go
   *  quiet until it is fixed.  */
  const problem = !form.sectionId
    ? "Pick a class and section."
    : !form.title.trim()
      ? "Give the assignment a title."
      : questionsProblem(questions)
        ? questionsProblem(questions)
      : qTotal === 0 && form.maxMarks.trim() && !(Number(form.maxMarks) > 0)
        ? "Total marks must be a number above 0."
        : form.homeworkDate && form.lastDate && form.lastDate < form.homeworkDate
          ? "The last date of submission can't be before the date of homework."
          : pastDate(form.homeworkDate, savedDates?.assigned)
            ? "The date of homework can't be in the past. Pick today or a later date."
            : pastDate(form.lastDate, savedDates?.last)
              ? "The last date of submission can't be in the past. Pick today or a later date."
              : null;

  function submit() {
    if (problem) return notify(problem);
    if (createMut.isPending || updateMut.isPending) return;
    (isEdit ? updateMut : createMut).mutate();
  }

  const [marking, setMarking] = useState<HomeworkTask | null>(null);
  const [delId, setDelId] = useState<string | null>(null);
  // Attachment open in the in-page viewer from the create/edit modal's file list.
  const [preview, setPreview] = useState<HomeworkAttachment | null>(null);
  const delMut = useMutation({
    mutationFn: (id: string) => api.deleteHomework(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["homework"] }); setDelId(null); notify("Assignment deleted"); },
  });

  return (
    <>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">Assignments</h1>
          <p className="mt-1 text-sm text-slate-500">Give assignments to your classes and track submissions.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void checkEverythingWithAi()}
              disabled={aiAll.running}
              title="Read and mark every hand-in on every assignment — photos, PDFs and typed answers alike"
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:opacity-60"
            >
              {aiAll.running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {aiAll.running ? `Checking ${aiAll.done}/${aiAll.total}…` : "AI check all"}
            </button>
            <button onClick={() => { setEditId(null); setSavedDates(null); resetForm(); setOpen(true); }} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> Create Assignment</button>
          </div>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <FilterTile value="all" active={tile} onPick={pickTile} count={kpis.total} label="Total"
          tile="bg-brand-50 text-brand-600" ring="ring-brand-400" icon={<ClipboardList className="h-6 w-6" />} />
        <FilterTile value="active" active={tile} onPick={pickTile} count={kpis.active} label="Active"
          tile="bg-blue-50 text-blue-600" ring="ring-blue-400" icon={<Clock className="h-6 w-6" />} />
        <FilterTile value="overdue" active={tile} onPick={pickTile} count={kpis.overdue} label="Overdue"
          tile="bg-rose-50 text-rose-600" ring="ring-rose-400" icon={<AlertTriangle className="h-6 w-6" />} />
        <FilterTile value="subs" active={tile} onPick={pickTile} count={kpis.subs} label="Submissions"
          hint="Assignments with at least one submission"
          tile="bg-emerald-50 text-emerald-600" ring="ring-emerald-400" icon={<CheckCircle2 className="h-6 w-6" />} />
      </div>

      {/* List */}
      <Card className="mt-6 p-0">
        <div className="space-y-3 border-b border-slate-100 p-4">
          <FilterBar active={activeFilters} onClear={clearFilters}>
            <FilterSearch value={query} onChange={setQuery} placeholder="Search assignments" />
            <FilterSelect label="Class" value={fClass} onChange={pickClass} options={classOptions} loading={my.isLoading} />
            <FilterSelect label="Section" value={fSection} onChange={pickSection} options={sectionOptions} dependsOn={{ label: "Class", value: fClass }} />
            <FilterSelect label="Subject" value={fSubject} onChange={setFSubject} options={subjectOptions} dependsOn={{ label: "Class", value: fClass }} />
            <FilterSelect label="Status" value={fStatus} onChange={setFStatus} options={Object.entries(STATUS).map(([value, v]) => ({ value, label: v.label }))} />
            <FilterSelect label="Type" value={fType} onChange={setFType} options={[{ value: "assignment", label: "Assignment" }, { value: "homework", label: "Homework" }]} />
            <FilterSelect label="Visibility" value={fPublish} onChange={setFPublish} options={[{ value: "published", label: "Published" }, { value: "draft", label: "Draft" }]} />
            <DateFilter label="Due from" value={dueFrom} onChange={setDueFrom} max={dueTo} />
            <DateFilter label="Due to" value={dueTo} onChange={setDueTo} min={dueFrom} />
            {tile !== "all" && (
              <button
                onClick={() => setTile("all")}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-brand-50 px-3 text-xs font-semibold text-brand-700 transition hover:bg-brand-100"
              >
                {TILE_LABEL[tile]} <X className="h-3.5 w-3.5" />
              </button>
            )}
          </FilterBar>
          <BulkActionBar selection={selection} total={filtered.length} noun="assignments">
            <BulkDeleteButton onClick={() => setBulkOpen(true)} />
          </BulkActionBar>
        </div>

        {hwQ.isLoading || staffQ.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
        ) : hwQ.isError ? (
          /*  A failed fetch is not an empty list. When every /homework call
           *  failed this rendered "No assignments yet — click Create Assignment
           *  to give your class its first task", which invites a teacher to set
           *  work they have already set. Say what actually happened and offer
           *  the retry.  */
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-50 text-rose-600"><AlertTriangle className="h-6 w-6" /></span>
            <p className="text-sm font-semibold text-slate-700">We couldn&apos;t load your assignments</p>
            <p className="max-w-sm text-sm text-slate-500">
              This is a problem reaching the server, not an empty list — your assignments are safe.
            </p>
            <button
              type="button"
              onClick={() => hwQ.refetch()}
              className="inline-flex h-9 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700 transition hover:bg-slate-50"
            >
              Try again
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-16 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><ClipboardList className="h-6 w-6" /></span>
            <p className="text-sm font-semibold text-slate-700">
              {activeFilters === 0 ? "No assignments yet" : "Nothing matches"}
            </p>
            <p className="max-w-sm text-sm text-slate-500">
              {activeFilters === 0
                ? <>Click <span className="font-semibold">Create Assignment</span> to give your class its first task.</>
                : "No assignment matches the filters you have on. Clear one to see more."}
            </p>
          </div>
        ) : (
          <>
          <div className="flex items-center gap-3 border-b border-slate-50 px-4 py-2 text-xs font-semibold text-slate-500">
            <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every assignment on this page" />
            <span>{filtered.length} assignment{filtered.length === 1 ? "" : "s"}</span>
          </div>
          <ul className="divide-y divide-slate-50">
            {visible.map((h) => {
              const s = STATUS[h.status] ?? STATUS.active!;
              return (
                <li key={h.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5 hover:bg-slate-50/60">
                  {canEdit(h)
                    ? <SelectCheckbox checked={selection.isSelected(h.id)} onChange={() => selection.toggle(h.id)} label={`Select ${h.title}`} />
                    : <span className="w-4 shrink-0" />}
                  <div className="min-w-[200px] flex-1">
                    <p className="font-semibold text-ink-800">
                      {h.title}
                      {h.publish_status === "draft" && (
                        <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Draft</span>
                      )}
                      {!canEdit(h) && (
                        <span title="Set for your class by someone who does not teach it: you mark the hand-ins, they edit it" className="ml-2 rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-brand-700">Class teacher</span>
                      )}
                    </p>
                    <p className="text-xs text-slate-500">{subjectName[h.subject_id ?? ""] ?? (h.task_type === "assignment" ? "Assignment" : "Homework")} · {sectionLabel[h.section_id] ?? "—"}</p>
                  </div>
                  <span className="text-sm text-slate-500">Due {fmt(h.due_date)}</span>
                  <button
                    onClick={() => setMarking(h)}
                    title="See who has handed this in"
                    className="w-32 rounded-lg px-2 py-1 text-left text-sm font-medium text-ink-700 transition hover:bg-brand-50 hover:text-brand-700"
                  >
                    {h.submissions_count}/{h.total_students} submitted
                  </button>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.badge}`}>{s.label}</span>
                  {/* The marking drawer was previously reachable only by clicking the
                      "n/m submitted" text, which doesn't read as a control — teachers
                      had no visible way to grade. This is the explicit entry point. */}
                  <button
                    onClick={() => setMarking(h)}
                    title="Check submissions and grade"
                    aria-label={`Check submissions for ${h.title}`}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand-50 px-3 text-sm font-semibold text-brand-700 transition hover:bg-brand-100"
                  >
                    <ClipboardCheck className="h-4 w-4" /> Check
                  </button>
                  {canEdit(h) ? (
                    <>
                      <button onClick={() => openEdit(h)} title="Edit" aria-label={`Edit ${h.title}`} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => setDelId(h.id)} title="Delete" aria-label={`Delete ${h.title}`} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                    </>
                  ) : <span className="w-[4.5rem] shrink-0" />}
                </li>
              );
            })}
          </ul>
          <Pager offset={offset} limit={PER} total={filtered.length} onOffset={setOffset} />
          </>
        )}
      </Card>

      {/* Create / Edit modal */}
      {open && (
        <div
          className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40"
          onClick={closeModal}
          // A file dropped anywhere but the zone would otherwise be opened by the
          // browser, navigating away and losing the half-filled form. Swallowing
          // it over the whole modal makes a near miss do nothing instead.
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => e.preventDefault()}
        >
          {/* Fills the screen and is laid out as a column, so a long form
              scrolls inside the card instead of growing past the bottom of the
              screen and taking Cancel / Save with it. */}
          <div className="flex h-full w-full flex-col bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h3 className="font-bold text-ink-900">{isEdit ? "Edit Assignment" : "Create Assignment"}</h3>
                <p className="text-xs text-slate-500">{isEdit ? "Changes are visible to the class straight away." : "Give an assignment to a class — students see it on their portal."}</p>
              </div>
              <div className="flex items-center gap-2">
                {aiDraft && (
                <button
                  type="button"
                  onClick={() => { setAiOpen((v) => !v); setAiErr(null); }}
                  aria-expanded={aiOpen}
                  title="Write the first draft from a topic"
                  className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold transition ${aiOpen ? "bg-violet-600 text-white" : "bg-violet-50 text-violet-700 hover:bg-violet-100"}`}
                >
                  <Sparkles className="h-4 w-4" /> Generate with AI
                </button>
                )}
                <button onClick={closeModal} className="text-slate-400 hover:text-slate-700"><X className="h-5 w-5" /></button>
              </div>
            </div>
            {/* min-h-0: a flex child will not shrink below its content without
                it, so the overflow-y-auto would never actually scroll. */}
            {/* Sits above the form: it writes into Title, Description and Marks,
                which stay editable underneath. */}
            {aiDraft && aiOpen && (
              <div className="shrink-0 border-b border-slate-100 bg-violet-50/60 px-5 py-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="mb-1.5 block text-sm font-semibold text-slate-700">What is it about? <span className="text-red-500">*</span></label>
                    <input
                      value={ai.topic}
                      onChange={(e) => setAi({ ...ai, topic: e.target.value })}
                      onKeyDown={(e) => { if (e.key === "Enter" && !aiBusy) { e.preventDefault(); void generateWithAi(); } }}
                      placeholder="e.g. Photosynthesis — light and dark reactions"
                      className={inp}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-slate-700">Difficulty</label>
                    <select value={ai.level} onChange={(e) => setAi({ ...ai, level: e.target.value })} className={inp}>
                      <option value="easier than usual">Easier than usual</option>
                      <option value="grade-appropriate">Grade-appropriate</option>
                      <option value="challenging">Challenging</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-slate-700">Questions</label>
                    <input type="number" min={1} max={20} value={ai.count}
                      onChange={(e) => setAi({ ...ai, count: e.target.value })} className={inp} />
                  </div>
                </div>
                {aiErr && <p className="mt-2 text-sm text-rose-600">{aiErr}</p>}
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void generateWithAi()}
                    disabled={aiBusy}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:opacity-60"
                  >
                    {aiBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    {aiBusy ? "Writing…" : "Generate draft"}
                  </button>
                  <p className="text-xs text-slate-500">
                    {form.classId || form.subjectId ? "Uses the class and subject chosen below." : "Pick a class and subject first for a closer fit."}
                  </p>
                </div>
                <p className="mt-2 text-xs text-slate-500">Fills the title and the questions, each with its marks and expected answer — check them before giving the assignment out.</p>
              </div>
            )}
            <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-5 sm:grid-cols-2">
              {/* Class + section are fixed once given: the assignment has already
                  been announced to that section's students and guardians. */}
              <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">Class <span className="text-red-500">*</span></label>
                <select value={form.classId} disabled={isEdit} onChange={(e) => setForm({ ...form, classId: e.target.value, sectionId: "", subjectId: "" })} className={`${inp} disabled:bg-slate-50 disabled:text-slate-500`}>
                  <option value="">Select class</option>
                  {myClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select></div>
              <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">Section <span className="text-red-500">*</span></label>
                <select value={form.sectionId} onChange={(e) => setForm({ ...form, sectionId: e.target.value })} disabled={isEdit || !form.classId} className={`${inp} disabled:bg-slate-50 disabled:text-slate-500`}>
                  <option value="">Select section</option>
                  {sectionsForClass.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select></div>
              {isEdit && <p className="sm:col-span-2 -mt-2 text-xs text-slate-500">The class and section can&apos;t be changed — this assignment has already been announced to them. Delete it and create a new one to move it.</p>}
              <div className="sm:col-span-2"><label className="mb-1.5 block text-sm font-semibold text-slate-700">Title <span className="text-red-500">*</span></label>
                <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Algebra Worksheet — Ch. 3" className={inp} /></div>
              <div className="sm:col-span-2"><label className="mb-1.5 block text-sm font-semibold text-slate-700">Description</label>
                <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={questions.length ? "Instructions for the whole assignment (optional)" : "What should the class do? This is what the student reads on their portal."} className={`${inp} ${questions.length ? "min-h-[70px]" : "min-h-[110px]"}`} /></div>
              <div className="sm:col-span-2">
                <QuestionsEditor value={questions} onChange={setQuestions} />
              </div>
              {!isEdit && markingGuide && (
                <div className="sm:col-span-2"><label className="mb-1.5 block text-sm font-semibold text-slate-700">Marking guide <span className="font-normal text-slate-400">— only you and the AI marker see this</span></label>
                  <textarea value={markingGuide} onChange={(e) => setMarkingGuide(e.target.value)} className={`${inp} min-h-[90px] bg-amber-50/40`} /></div>
              )}
              <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">Subject</label>
                <select value={form.subjectId} onChange={(e) => setForm({ ...form, subjectId: e.target.value })} className={inp}>
                  <option value="">— none —</option>
                  {(subjectsQ.data?.items ?? []).filter((s) => !s.class_id || s.class_id === form.classId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select></div>
              <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">Type</label>
                <select value={form.taskType} onChange={(e) => setForm({ ...form, taskType: e.target.value })} className={inp}>
                  <option value="assignment">Assignment</option>
                  <option value="homework">Homework</option>
                </select></div>
              {/* The ceiling the AI marks against, and the one the teacher's own
                  grade is read against. Left blank the grader assumes 100 and
                  says so in its note, so this is worth filling in. */}
              <div className="sm:col-span-2"><label className="mb-1.5 block text-sm font-semibold text-slate-700">Total marks</label>
                {/* Question by question, the total is the questions' sum — a
                    second number here could only disagree with it. */}
                <input type="number" min={1} max={9999} value={qTotal > 0 ? qTotal : form.maxMarks} disabled={qTotal > 0} onChange={(e) => setForm({ ...form, maxMarks: e.target.value })} placeholder="e.g. 20" className={`${inp} sm:max-w-[12rem] disabled:bg-slate-50 disabled:text-slate-500`} />
                <p className="mt-1 text-[11px] text-slate-400">
                  {qTotal > 0
                    ? "Added up from the questions. The AI marks each answer against its expected answer."
                    : "What the work is out of. The AI marks against this — and against your description, which it reads as the rubric."}
                </p></div>
              <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">Date of Homework</label>
                <input type="date" value={form.homeworkDate} min={earliest(savedDates?.assigned)} onChange={(e) => setForm({ ...form, homeworkDate: e.target.value })} className={inp} />
                <p className="mt-1 text-[11px] text-slate-400">When it is given. Defaults to today.</p></div>
              <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">Last date of submission</label>
                <input type="date" value={form.lastDate} min={[form.homeworkDate, earliest(savedDates?.last)].filter(Boolean).sort().pop()} onChange={(e) => setForm({ ...form, lastDate: e.target.value })} className={inp} />
                <p className="mt-1 text-[11px] text-slate-400">Final cutoff — after this, submissions close.</p></div>
              {form.sectionId && !isEdit && <p className="sm:col-span-2 -mt-1 text-xs text-slate-500">Will be assigned to {rosterQ.data?.meta.total ?? "…"} students in this section.</p>}

              <div className="flex flex-wrap items-center gap-6 sm:col-span-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                  <input type="checkbox" checked={allowUpload} onChange={() => setAllowUpload((v) => !v)} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
                  Students can submit their work
                </label>
                <label className={`inline-flex items-center gap-2 text-sm font-medium ${isDraft ? "cursor-not-allowed text-slate-400" : "cursor-pointer text-slate-700"}`}>
                  <input type="checkbox" checked={notifyClass && !isDraft} disabled={isDraft} onChange={() => setNotifyClass((v) => !v)} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
                  Notify students &amp; parents
                </label>
              </div>

              {/* Draft, which the form had no way to express: the payload
                  hard-coded "published", so a half-written assignment went to
                  the whole class the moment it was saved. */}
              <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                  <input type="checkbox" checked={isDraft} onChange={() => setIsDraft((v) => !v)} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
                  Save as a draft
                </label>
                <p className="mt-1 text-[11px] text-slate-500">
                  {isDraft
                    ? "Only you can see it. Students, parents and their notifications are untouched until you publish it."
                    : "It goes to the class straight away."}
                </p>
              </div>

              {/* Attachments — PDF & images. Shown in both modes: when editing,
                  the list starts as the files already on the task, so they can
                  be opened, kept, or removed. */}
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Attachments <span className="font-normal text-slate-400">— PDF or images</span></label>
                {/* Click *or* drop. Still a <label> wrapping the hidden input, so
                    the click path and keyboard focus are unchanged; the drag
                    handlers are added on top. addFiles does the validating either
                    way, so a dropped file gets the same type and size checks as a
                    picked one. */}
                <label
                  onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                  onDragEnter={(e) => { e.preventDefault(); setDragging(true); }}
                  // Fires when the pointer crosses onto a child element too, which
                  // would flicker the highlight off mid-drag — so only clear it
                  // when the cursor has actually left the zone.
                  onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
                  onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
                  className={`flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-4 text-sm font-medium transition ${
                    dragging
                      ? "border-brand-400 bg-brand-50 text-brand-700"
                      : "border-slate-300 text-slate-500 hover:border-brand-400 hover:bg-brand-50/50"
                  }`}
                >
                  <Paperclip className="h-4 w-4" />
                  {dragging ? "Drop to attach" : "Click to upload PDF or images, or drag them here"}
                  <input type="file" accept="application/pdf,image/*" multiple className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
                </label>
                {files.length > 0 && (
                  <ul className="mt-2 space-y-1.5">
                    {files.map((f, i) => (
                      <li key={i} className="flex items-center gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-sm">
                        {f.type.startsWith("image/") ? <ImageIcon className="h-4 w-4 shrink-0 text-brand-500" /> : <FileText className="h-4 w-4 shrink-0 text-rose-500" />}
                        {/* Opens in the in-page viewer. This used to be an <a target="_blank">,
                            which threw the teacher into a separate tab mid-edit. */}
                        <button type="button" onClick={() => setPreview(f)} title={`Preview ${f.name}`} className="min-w-0 flex-1 truncate text-left text-slate-700 underline-offset-2 hover:text-brand-700 hover:underline">{f.name}</button>
                        <button onClick={() => setFiles((p) => p.filter((_, j) => j !== i))} className="text-slate-400 hover:text-rose-600" title="Remove"><X className="h-4 w-4" /></button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-slate-100 px-5 py-4">
              {problem && (
                <p className="mr-auto flex items-center gap-1.5 text-xs font-medium text-rose-600">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {problem}
                </p>
              )}
              <button onClick={closeModal} className="h-11 rounded-xl border border-slate-200 px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button onClick={submit} disabled={createMut.isPending || updateMut.isPending || !!problem} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-60">
                {createMut.isPending || updateMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : isEdit ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                {isEdit ? "Save Changes" : isDraft ? "Save Draft" : "Give Assignment"}
              </button>
            </div>
          </div>
        </div>
      )}

      {marking && <SubmissionsDrawer task={marking} onClose={() => setMarking(null)} notify={notify} />}
      {preview && <AttachmentViewer file={preview} onClose={() => setPreview(null)} />}

      {delId && (
        <ConfirmModal title="Delete assignment?" message="This removes the assignment for the whole class. This cannot be undone." confirmLabel="Delete" tone="danger" onClose={() => setDelId(null)} onConfirm={() => delMut.mutate(delId)} />
      )}
      {bulkOpen && (
        <BulkDeleteDialog
          count={selection.count(filtered.length)}
          noun={selection.count(filtered.length) === 1 ? "assignment" : "assignments"}
          consequence="Each is removed for its class together with every submission and mark handed in against it. This cannot be undone."
          allMatching={selection.allMatching}
          busy={bulkBusy}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => void runBulkDelete()}
        />
      )}
      <Toast message={toast} />
    </>
  );
}
