"use client";

import { use, useState } from "react";
import Link from "@student/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, FileText, Loader2, PlayCircle, Send } from "lucide-react";
import { ApiClientError, api } from "@skolar/api";
import { useAssignments, useCourse, useLessons, useStudent } from "@student/lib/hooks";
import { Badge, Card, EmptyState, ErrorState, PageHeader, Spinner } from "@student/components/ui";

export default function CourseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [tab, setTab] = useState<"lessons" | "assignments">("lessons");
  const course = useCourse(id);
  const lessons = useLessons(id);
  const assignments = useAssignments(id);
  const student = useStudent();

  // A course of another class, or an id that is not a course at all, is refused
  // by the server - 403 "This course is not for your class.", or 404. Saying
  // nothing left the page looking like a real course with nothing in it: the
  // heading fell back to "Course" and both tabs read as empty, so a pupil was
  // told the course was empty rather than that it was not theirs (SP-077).
  const refusal =
    course.error instanceof ApiClientError
      ? course.error.error.message
      : course.error
        ? "This subject could not be opened."
        : "";

  return (
    <>
      <Link href="/courses" className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-brand-600">
        <ArrowLeft className="h-4 w-4" /> Back to subjects
      </Link>

      {refusal ? (
        <ErrorState message={refusal} />
      ) : (
        <>
      <PageHeader
        title={course.data?.title ?? "Subject"}
        subtitle={course.data?.description ?? undefined}
      />

      <div className="mb-6 flex gap-2">
        {(["lessons", "assignments"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`rounded-xl px-4 py-2 text-sm font-medium capitalize transition ${
              tab === t ? "bg-gradient-to-r from-accent-400 to-accent-500 text-white" : "bg-white text-ink-700 hover:bg-slate-50"
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "lessons" ? (
        lessons.isLoading ? (
          <Spinner />
        ) : (lessons.data?.items.length ?? 0) === 0 ? (
          <EmptyState title="No lessons published yet" />
        ) : (
          <div className="space-y-3">
            {lessons.data!.items.map((l) => (
              <Card key={l.id} className="flex items-start gap-4">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600">
                  {l.content_type === "video" ? <PlayCircle className="h-5 w-5" /> : <FileText className="h-5 w-5" />}
                </span>
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold text-ink-900">{l.title}</h3>
                    {!l.is_published && <Badge tone="amber">draft</Badge>}
                  </div>
                  {l.body && <p className="mt-1 text-sm text-ink-700">{l.body}</p>}
                </div>
              </Card>
            ))}
          </div>
        )
      ) : assignments.isLoading ? (
        <Spinner />
      ) : (assignments.data?.items.length ?? 0) === 0 ? (
        <EmptyState title="No assignments yet" />
      ) : (
        <div className="space-y-4">
          {assignments.data!.items.map((a) => (
            <AssignmentCard key={a.id} assignment={a} studentId={student.data?.id} />
          ))}
        </div>
      )}
        </>
      )}
    </>
  );
}

function AssignmentCard({
  assignment,
  studentId,
}: {
  assignment: { id: string; title: string; description: string | null; due_date: string | null; max_points: number };
  studentId?: string;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState("");
  const [done, setDone] = useState(false);

  const submit = useMutation({
    mutationFn: () => api.submitAssignment(assignment.id, studentId!, content),
    onSuccess: () => {
      setDone(true);
      setOpen(false);
      qc.invalidateQueries({ queryKey: ["assignments"] });
    },
  });

  const err =
    submit.error instanceof ApiClientError ? submit.error.error.message : submit.error ? "Failed" : "";

  return (
    <Card>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-semibold text-ink-900">{assignment.title}</h3>
          {assignment.description && (
            <p className="mt-1 text-sm text-ink-700">{assignment.description}</p>
          )}
          <div className="mt-2 flex items-center gap-3 text-xs text-slate-500">
            <Badge tone="brand">{assignment.max_points} pts</Badge>
            {assignment.due_date && (
              <span>Due {new Date(assignment.due_date).toLocaleDateString()}</span>
            )}
          </div>
        </div>
        {done ? (
          <Badge tone="green">Submitted</Badge>
        ) : (
          <button
            onClick={() => setOpen((v) => !v)}
            disabled={!studentId}
            className="shrink-0 rounded-xl border border-brand-200 px-4 py-2 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 disabled:opacity-50"
          >
            {open ? "Cancel" : "Submit"}
          </button>
        )}
      </div>

      {open && (
        <div className="mt-4 border-t border-slate-100 pt-4">
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={3}
            placeholder="Type your answer or paste a link…"
            className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
          />
          {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
          <button
            onClick={() => submit.mutate()}
            disabled={submit.isPending || !content.trim()}
            className="mt-3 inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"
          >
            {submit.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Submit work
          </button>
        </div>
      )}
    </Card>
  );
}
