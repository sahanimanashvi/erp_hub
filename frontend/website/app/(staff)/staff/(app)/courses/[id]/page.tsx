"use client";

import { use, useState } from "react";
import Link from "@staff/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, ClipboardList, FileText, Loader2, Plus, Send, Users } from "lucide-react";
import { api, type Assignment } from "@skolar/api";
import { useAssignments, useCourse, useLessons, useStudents, useSubmissions } from "@staff/lib/hooks";
import { Badge, Button, Card, EmptyState, PageHeader, Spinner } from "@staff/components/ui";

type Tab = "lessons" | "assignments" | "roster";

export default function CourseManagePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [tab, setTab] = useState<Tab>("lessons");
  const course = useCourse(id);

  return (
    <>
      <Link href="/subjects" className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-brand-600">
        <ArrowLeft className="h-4 w-4" /> Back to my subjects
      </Link>
      <PageHeader title={course.data?.title ?? "Course"} subtitle={course.data?.description ?? undefined} />

      <div className="mb-6 flex gap-2">
        {(["lessons", "assignments", "roster"] as Tab[]).map((t) => (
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

      {tab === "lessons" && <LessonsTab courseId={id} />}
      {tab === "assignments" && <AssignmentsTab courseId={id} />}
      {tab === "roster" && <RosterTab sectionId={course.data?.section_id ?? null} />}
    </>
  );
}

function LessonsTab({ courseId }: { courseId: string }) {
  const qc = useQueryClient();
  const lessons = useLessons(courseId);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");

  const add = useMutation({
    mutationFn: () => api.createLesson(courseId, { title, body: body || undefined, is_published: true }),
    onSuccess: () => {
      setTitle("");
      setBody("");
      qc.invalidateQueries({ queryKey: ["lessons", courseId] });
    },
  });

  return (
    <div className="space-y-4">
      <Card>
        <h3 className="mb-3 font-semibold text-ink-900">Add a lesson</h3>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Lesson title"
          className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
        />
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={2}
          placeholder="Lesson content…"
          className="mt-3 w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
        />
        <div className="mt-3">
          <Button onClick={() => add.mutate()} disabled={!title.trim() || add.isPending}>
            {add.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            Publish lesson
          </Button>
        </div>
      </Card>

      {lessons.isLoading ? (
        <Spinner />
      ) : (lessons.data?.items.length ?? 0) === 0 ? (
        <EmptyState title="No lessons yet" />
      ) : (
        lessons.data!.items.map((l) => (
          <Card key={l.id} className="flex items-start gap-4">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600">
              <FileText className="h-5 w-5" />
            </span>
            <div>
              <h4 className="font-semibold text-ink-900">{l.title}</h4>
              {l.body && <p className="mt-1 text-sm text-ink-700">{l.body}</p>}
            </div>
          </Card>
        ))
      )}
    </div>
  );
}

function AssignmentsTab({ courseId }: { courseId: string }) {
  const qc = useQueryClient();
  const assignments = useAssignments(courseId);
  const [title, setTitle] = useState("");
  const [points, setPoints] = useState(100);

  const add = useMutation({
    mutationFn: () => api.createAssignment(courseId, { title, max_points: points }),
    onSuccess: () => {
      setTitle("");
      qc.invalidateQueries({ queryKey: ["assignments", courseId] });
    },
  });

  return (
    <div className="space-y-4">
      <Card>
        <h3 className="mb-3 font-semibold text-ink-900">Add an assignment</h3>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Assignment title"
            className="flex-1 rounded-xl border border-slate-200 px-4 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
          />
          <input
            type="number"
            value={points}
            onChange={(e) => setPoints(Number(e.target.value))}
            className="w-28 rounded-xl border border-slate-200 px-4 py-2.5 text-sm outline-none focus:border-brand-500"
          />
          <Button onClick={() => add.mutate()} disabled={!title.trim() || add.isPending}>
            {add.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            Add
          </Button>
        </div>
      </Card>

      {assignments.isLoading ? (
        <Spinner />
      ) : (assignments.data?.items.length ?? 0) === 0 ? (
        <EmptyState title="No assignments yet" />
      ) : (
        assignments.data!.items.map((a) => <AssignmentRow key={a.id} assignment={a} />)
      )}
    </div>
  );
}

function AssignmentRow({ assignment }: { assignment: Assignment }) {
  const [open, setOpen] = useState(false);
  const subs = useSubmissions(assignment.id, open);

  return (
    <Card>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-brand-50 text-brand-600">
            <ClipboardList className="h-5 w-5" />
          </span>
          <div>
            <h4 className="font-semibold text-ink-900">{assignment.title}</h4>
            <Badge tone="brand">{assignment.max_points} pts</Badge>
          </div>
        </div>
        <Button variant="secondary" onClick={() => setOpen((v) => !v)}>
          <Users className="h-4 w-4" /> {open ? "Hide" : "Submissions"}
        </Button>
      </div>

      {open && (
        <div className="mt-4 space-y-3 border-t border-slate-100 pt-4">
          {subs.isLoading ? (
            <Spinner />
          ) : (subs.data?.items.length ?? 0) === 0 ? (
            <p className="text-sm text-slate-400">No submissions yet.</p>
          ) : (
            subs.data!.items.map((s) => (
              <SubmissionRow key={s.id} submission={s} maxPoints={assignment.max_points} />
            ))
          )}
        </div>
      )}
    </Card>
  );
}

function SubmissionRow({
  submission,
  maxPoints,
}: {
  submission: { id: string; student_id: string; content: string | null; status: string };
  maxPoints: number;
}) {
  const qc = useQueryClient();
  const [points, setPoints] = useState<number>(Math.round(maxPoints * 0.8));
  const [graded, setGraded] = useState(submission.status === "graded");

  const grade = useMutation({
    mutationFn: () => api.gradeSubmission(submission.id, points, "Graded via portal"),
    onSuccess: () => {
      setGraded(true);
      qc.invalidateQueries({ queryKey: ["submissions"] });
    },
  });

  return (
    <div className="rounded-xl border border-slate-100 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-500">Student {submission.student_id.slice(0, 8)}</p>
          <p className="mt-1 text-sm text-slate-700">{submission.content ?? "—"}</p>
        </div>
        {graded ? (
          <Badge tone="green">
            <CheckCircle2 className="mr-1 inline h-3 w-3" /> Graded
          </Badge>
        ) : (
          <div className="flex shrink-0 items-center gap-2">
            <input
              type="number"
              value={points}
              max={maxPoints}
              onChange={(e) => setPoints(Number(e.target.value))}
              className="w-20 rounded-lg border border-slate-200 px-2 py-1.5 text-sm outline-none focus:border-brand-500"
            />
            <span className="text-xs text-slate-400">/ {maxPoints}</span>
            <Button onClick={() => grade.mutate()} disabled={grade.isPending}>
              {grade.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Grade
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function RosterTab({ sectionId }: { sectionId: string | null }) {
  const students = useStudents(sectionId ?? undefined);
  if (!sectionId) return <EmptyState title="No section linked" hint="Attach a section to see the roster." />;
  if (students.isLoading) return <Spinner />;
  if ((students.data?.items.length ?? 0) === 0) return <EmptyState title="No students in this section" />;

  return (
    <Card className="p-0">
      <table className="w-full text-sm">
        <thead className="border-b border-slate-100 text-left text-slate-500">
          <tr>
            <th className="p-4 font-semibold">Adm. No</th>
            <th className="p-4 font-semibold">Name</th>
            <th className="p-4 font-semibold">Roll</th>
          </tr>
        </thead>
        <tbody>
          {students.data!.items.map((s) => (
            <tr key={s.id} className="border-b border-slate-50 last:border-0">
              <td className="p-4 font-medium text-slate-700">{s.admission_no}</td>
              <td className="p-4 text-slate-700">
                {s.first_name} {s.last_name ?? ""}
              </td>
              <td className="p-4 text-slate-500">{s.roll_no ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
