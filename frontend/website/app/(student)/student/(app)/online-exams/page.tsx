"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  api,
  ApiClientError,
  type ExamAttempt,
  type ExamStatus,
  type StudentExamRow,
} from "@skolar/api";
import { CheckCircle2, ClipboardList, Clock, Loader2, Radio, XCircle } from "lucide-react";
import { Card, PageHeader, Spinner, EmptyState, ErrorState, Badge } from "@student/components/ui";

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

function fmtDateTime(iso?: string | null) {
  if (!iso) return "Not scheduled";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

const STATUS_LABEL: Record<ExamStatus, string> = {
  draft: "Draft", scheduled: "Upcoming", live: "Live", completed: "Ended", cancelled: "Cancelled",
};
const STATUS_TONE: Record<ExamStatus, "slate" | "green" | "amber" | "brand"> = {
  draft: "slate", scheduled: "amber", live: "green", completed: "slate", cancelled: "slate",
};

export default function StudentExamsPage() {
  const [taking, setTaking] = useState<string | null>(null);

  const listQ = useQuery({ queryKey: ["my-exams"], queryFn: () => api.myExams() });

  if (taking) return <TakeView examId={taking} onExit={() => { setTaking(null); listQ.refetch(); }} />;

  if (listQ.isLoading) return <Spinner />;
  if (listQ.isError) {
    const m = errMsg(listQ.error);
    return <ErrorState message={m.includes("student") ? "This section is for student accounts." : "Could not load your quizzes. Please try again."} />;
  }
  const rows = listQ.data ?? [];

  return (
    <>
      <PageHeader title="Online Tests" subtitle="Take your live quizzes and see your scores." />
      {rows.length === 0 ? (
        <EmptyState title="Nothing scheduled" hint="Your teacher hasn't scheduled any online quizzes or exams yet." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {rows.map((r) => (
            <ExamCard key={r.exam.id} row={r} onStart={() => setTaking(r.exam.id)} />
          ))}
        </div>
      )}
    </>
  );
}

function ExamCard({ row, onStart }: { row: StudentExamRow; onStart: () => void }) {
  const { exam, attempt } = row;
  const submitted = attempt?.status === "submitted";
  const passed = submitted && attempt!.score >= exam.pass_marks;
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold text-ink-900">{exam.title}</p>
          <p className="mt-0.5 text-xs text-slate-500">{exam.exam_type === "quiz" ? "Quiz" : "Exam"} · {exam.num_questions} question{exam.num_questions === 1 ? "" : "s"} · {exam.total_marks} marks</p>
        </div>
        <Badge tone={STATUS_TONE[exam.status]}>{exam.status === "live" ? "● Live" : STATUS_LABEL[exam.status]}</Badge>
      </div>
      <div className="flex items-center gap-1.5 text-xs text-slate-500">
        <Clock className="h-3.5 w-3.5" /> {fmtDateTime(exam.scheduled_at)} · {exam.duration_mins} min
      </div>

      {submitted ? (
        <div className={`flex items-center justify-between rounded-xl px-3 py-2.5 text-sm ${passed ? "bg-emerald-50" : "bg-red-50"}`}>
          <span className="flex items-center gap-2 font-medium text-slate-700">
            {passed ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <XCircle className="h-4 w-4 text-red-500" />}
            Scored {attempt!.score}/{attempt!.max_score}
          </span>
          <span className={`font-semibold ${passed ? "text-emerald-700" : "text-red-600"}`}>{passed ? "Passed" : "Failed"}</span>
        </div>
      ) : exam.status === "live" ? (
        <button onClick={onStart} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">
          <Radio className="h-4 w-4" /> {attempt ? "Continue" : "Start now"}
        </button>
      ) : exam.status === "scheduled" ? (
        <button disabled className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 text-sm font-semibold text-slate-400">
          <Clock className="h-4 w-4" /> Starts {fmtDateTime(exam.scheduled_at)}
        </button>
      ) : (
        <span className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-center text-sm font-medium text-slate-400">Missed</span>
      )}
    </Card>
  );
}

/** mm:ss, never negative. */
function fmtLeft(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function TakeView({ examId, onExit }: { examId: string; onExit: () => void }) {
  const takeQ = useQuery({ queryKey: ["take-exam", examId], queryFn: () => api.takeExam(examId) });
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<ExamAttempt | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());

  const startMut = useMutation({
    mutationFn: () => api.startAttempt(examId),
    onSuccess: (a) => {
      setAttemptId(a.id);
      setStartedAt(a.started_at);
      if (a.status === "submitted") setResult(a);
      // Answers saved earlier in this attempt come back here, so re-entering a
      // paper restores what was already ticked instead of a blank sheet.
      if (a.answers) setAnswers(a.answers);
    },
    onError: (e) => setError(errMsg(e)),
  });
  const submitMut = useMutation({
    mutationFn: () => api.submitAttempt(attemptId!, answers),
    onSuccess: (a) => setResult(a),
    onError: (e) => setError(errMsg(e)),
  });

  // Start (or resume) the attempt as soon as the take view opens.
  useEffect(() => { startMut.mutate(); /* eslint-disable-next-line */ }, []);

  // --- Save as you go -----------------------------------------------------
  //
  // Answers used to live ONLY in this component's state and reach the server
  // solely on the final submit. Exiting, refreshing, closing the tab or tapping
  // a sidebar link wiped every answer while the exam clock kept running — on a
  // 180-minute paper that is the whole attempt gone. Each change is now written
  // through to the attempt.
  //
  // Debounced so rapid ticking does not fire a request per click, and flushed on
  // unmount so the last answer before leaving is not the one that gets lost.
  // Failures are deliberately silent: a save that does not land must not throw
  // an error over a paper the student is still writing — the submit still
  // carries the full set of answers.
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const savedRef = useRef("");
  const dirtyRef = useRef(false);

  const flushAnswers = useCallback(() => {
    const id = attemptId;
    if (!id || !dirtyRef.current || result) return;
    const snapshot = JSON.stringify(answersRef.current);
    if (snapshot === savedRef.current) return;
    savedRef.current = snapshot;
    dirtyRef.current = false;
    api.saveAttemptAnswers(id, answersRef.current).catch(() => {
      // Let the next change try again rather than marking it saved.
      savedRef.current = "";
      dirtyRef.current = true;
    });
  }, [attemptId, result]);

  useEffect(() => {
    if (!attemptId || result) return;
    const t = setTimeout(flushAnswers, 600);
    return () => clearTimeout(t);
  }, [answers, attemptId, result, flushAnswers]);

  // Leaving the view (Exit, a sidebar link, a route change) unmounts this
  // component before the debounce fires, so flush on the way out.
  useEffect(() => flushAnswers, [flushAnswers]);

  const exam = takeQ.data?.exam;
  const questions = useMemo(() => takeQ.data?.questions ?? [], [takeQ.data]);
  const answered = Object.keys(answers).length;

  // --- The clock ----------------------------------------------------------
  //
  // `duration_mins` was shown once, as part of a line of detail, and then never
  // mentioned again: nothing on the page said how long was left, so a student
  // worked on past the end with no warning and lost the attempt (SP-086).
  //
  // The deadline is worked out exactly as submit_attempt works it out
  // (online_exams.py `_deadline`): the earlier of the exam window closing and
  // the student's own clock running out — starting late costs you time, it does
  // not extend the paper. A countdown that disagreed with the server would be
  // worse than none. The server's 60-second grace is deliberately not shown:
  // it is slack for a submit already on its way, not extra time to work in.
  const deadline = useMemo(() => {
    const mins = exam?.duration_mins ?? 0;
    if (!mins) return null;
    const ends: number[] = [];
    for (const iso of [startedAt, exam?.scheduled_at]) {
      const t = iso ? new Date(iso).getTime() : NaN;
      if (!Number.isNaN(t)) ends.push(t + mins * 60_000);
    }
    return ends.length ? Math.min(...ends) : null;
  }, [exam?.duration_mins, exam?.scheduled_at, startedAt]);

  const msLeft = deadline === null ? null : deadline - now;
  const timeUp = msLeft !== null && msLeft <= 0;

  useEffect(() => {
    if (deadline === null || result) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [deadline, result]);

  if (takeQ.isLoading || startMut.isPending) return <Spinner />;

  if (result && exam) {
    const passed = result.score >= exam.pass_marks;
    return (
      <div className="mx-auto max-w-lg">
        <Card className="flex flex-col items-center gap-3 py-10 text-center">
          <span className={`grid h-16 w-16 place-items-center rounded-full ${passed ? "bg-emerald-100 text-emerald-600" : "bg-red-100 text-red-500"}`}>
            {passed ? <CheckCircle2 className="h-8 w-8" /> : <XCircle className="h-8 w-8" />}
          </span>
          <p className="text-lg font-bold text-ink-900">{passed ? "Well done!" : "Keep practising"}</p>
          <p className="text-3xl font-bold tabular-nums text-ink-900">{result.score}<span className="text-lg text-slate-400">/{result.max_score}</span></p>
          <Badge tone={passed ? "green" : "amber"}>{passed ? "Passed" : "Below pass mark"} · pass {exam.pass_marks}</Badge>
          <button onClick={onExit} className="mt-3 inline-flex h-11 items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95">Back to quizzes</button>
        </Card>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <ErrorState message={error} />
        <button onClick={onExit} className="inline-flex h-11 items-center rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Back</button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-6 flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink-900">{exam?.title}</h1>
          <p className="text-sm text-slate-500">{questions.length} questions · {exam?.total_marks} marks · {exam?.duration_mins} min</p>
        </div>
        <div className="flex items-center gap-3">
          {msLeft !== null && (
            <span
              role="timer"
              aria-live={msLeft <= 60_000 ? "assertive" : "off"}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold tabular-nums ${
                timeUp
                  ? "bg-red-100 text-red-700"
                  : msLeft <= 60_000
                    ? "bg-red-50 text-red-600"
                    : msLeft <= 300_000
                      ? "bg-amber-50 text-amber-700"
                      : "bg-slate-100 text-slate-600"
              }`}
            >
              <Clock className="h-4 w-4" />
              {timeUp ? "Time is up" : `${fmtLeft(msLeft)} left`}
            </span>
          )}
          <button onClick={onExit} className="text-sm font-medium text-slate-500 hover:text-slate-700">Exit</button>
        </div>
      </div>

      {timeUp && (
        <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <span className="font-semibold">Time is up — this attempt can no longer be submitted.</span>{" "}
          Everything you answered was saved as you went.
        </div>
      )}

      {questions.length === 0 ? (
        <EmptyState title="No questions yet" hint="Your teacher hasn't added questions to this quiz." />
      ) : (
        <div className="space-y-4">
          {questions.map((q, i) => (
            <Card key={q.id}>
              <p className="font-medium text-ink-800">{i + 1}. {q.text} <span className="text-xs font-normal text-slate-400">({q.marks} mark{q.marks === 1 ? "" : "s"})</span></p>
              <div className="mt-3 space-y-2">
                {q.options.map((o, oi) => (
                  <label key={oi} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm transition ${answers[q.id] === oi ? "border-brand-400 bg-brand-50 text-ink-800" : "border-slate-200 text-ink-700 hover:bg-slate-50"}`}>
                    <input type="radio" name={q.id} checked={answers[q.id] === oi} onChange={() => { dirtyRef.current = true; setAnswers((p) => ({ ...p, [q.id]: oi })); }} className="h-4 w-4 accent-brand-600" />
                    {o}
                  </label>
                ))}
              </div>
            </Card>
          ))}

          <div className="sticky bottom-4 flex items-center justify-between rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 shadow-lg backdrop-blur">
            <span className="text-sm text-slate-500"><ClipboardList className="mr-1 inline h-4 w-4" />{answered}/{questions.length} answered</span>
            <button
              onClick={() => { if (confirm("Submit your answers? You can't change them after this.")) { dirtyRef.current = false; submitMut.mutate(); } }}
              disabled={submitMut.isPending || !attemptId}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"
            >
              {submitMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              {submitMut.isPending ? "Submitting…" : "Submit quiz"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
