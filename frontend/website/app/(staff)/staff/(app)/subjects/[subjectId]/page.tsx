"use client";

/**
 * One subject this teacher teaches: its syllabus, and its courses.
 *
 * Syllabus first, because it is the thing that is always there — it comes from
 * the board through the content bank and no teacher enters it. Courses are the
 * teacher's own material for the same subject, and are reached from here rather
 * than from a list of their own, so a course always has a subject around it.
 */

import { use, useMemo, useState } from "react";
import Link from "@staff/link";
import { useSearchParams } from "@staff/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiFetch, fetchAllPages, type ContextSubject, type Course, type Page } from "@skolar/api";
import { ArrowLeft, BookOpen, ChevronRight, Loader2, Plus, X } from "lucide-react";
import { Badge, Card, EmptyState, PageHeader, Spinner } from "@staff/components/ui";
import { Toast, useToast } from "@staff/components/actions";
import { useStaff } from "@staff/lib/hooks";
import { useMyClasses } from "@staff/lib/my-classes";

import { SyllabusChapters } from "@/components/content-library/SyllabusChapters";

type Tab = "syllabus" | "courses";

export default function SubjectPage({ params }: { params: Promise<{ subjectId: string }> }) {
  const { subjectId } = use(params);
  const classId = useSearchParams().get("class") ?? "";
  const [tab, setTab] = useState<Tab>("syllabus");

  const ctxQ = useQuery({ queryKey: ["content-context"], queryFn: () => api.contentContext() });

  /** This subject in the class it was opened from, with its bank offering. */
  const found = useMemo(() => {
    for (const c of ctxQ.data?.classes ?? []) {
      if (classId && c.id !== classId) continue;
      const subject = (c.subjects as ContextSubject[]).find((s) => s.id === subjectId);
      if (subject) return { cls: c, subject };
    }
    return null;
  }, [ctxQ.data, subjectId, classId]);

  const sections = found?.subject.sections ?? [];

  return (
    <>
      <Link href="/subjects" className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-brand-600">
        <ArrowLeft className="h-4 w-4" /> Back to my subjects
      </Link>

      <PageHeader
        title={found?.subject.name ?? "Subject"}
        subtitle={found
          ? [found.cls.name, sections.length
              ? `${sections.length > 1 ? "Sections" : "Section"} ${sections.map((s) => s.name).sort().join(", ")}`
              : null].filter(Boolean).join(" · ")
          : undefined}
      />

      <div className="mb-6 flex gap-2">
        {(["syllabus", "courses"] as Tab[]).map((t) => (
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

      {ctxQ.isLoading ? (
        <Spinner />
      ) : tab === "syllabus" ? (
        found?.subject.offering ? (
          <SyllabusChapters offering={found.subject.offering} />
        ) : (
          <Card>
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <BookOpen className="h-8 w-8 text-slate-300" />
              <p className="text-sm font-medium text-ink-900">No syllabus for this subject yet</p>
              <p className="max-w-md text-sm text-slate-500">
                {ctxQ.data?.board
                  ? "This subject hasn't been matched to the shared syllabus bank, or the board's syllabus for it hasn't been published. A principal can match it in Academics."
                  : "Your school hasn't said which board it follows, so there is no syllabus to show. A principal can set it in Academics."}
              </p>
            </div>
          </Card>
        )
      ) : (
        <CoursesTab subjectId={subjectId} subjectName={found?.subject.name ?? "this subject"} />
      )}
    </>
  );
}

function statusTone(status: string): "green" | "amber" | "slate" {
  const v = (status || "").toLowerCase();
  if (v === "active" || v === "published") return "green";
  if (v === "draft") return "amber";
  return "slate";
}

/** The teacher's own courses for this subject — lessons, assignments, roster. */
function CoursesTab({ subjectId, subjectName }: { subjectId: string; subjectName: string }) {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [creating, setCreating] = useState(false);
  const staffQ = useStaff();
  const teacherId = staffQ.data?.id ?? null;

  const coursesQ = useQuery({
    queryKey: ["my-courses", teacherId],
    queryFn: () => fetchAllPages((limit, offset) => apiFetch<Page<Course>>(
      `/api/lms/courses?limit=${limit}&offset=${offset}${teacherId ? `&teacher_id=${teacherId}` : ""}`)),
    enabled: !staffQ.isLoading,
  });

  // A course carries subject_id loosely (no FK, nothing enforced), so match on
  // it and simply show none where a teacher has not made one.
  const mine = useMemo(
    () => (coursesQ.data?.items ?? []).filter((c) => c.subject_id === subjectId),
    [coursesQ.data, subjectId]);

  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  // Create Course offers only the teacher's own sections, by the API's rule
  // (lib/my-classes; lms create_course refuses any other), preferring those they
  // teach this subject in. It listed every section in the school, so picking
  // another class's section failed on Save (TCH-120).
  const my = useMyClasses();
  const offer = useMemo(() => {
    const forSubject = my.options.filter((o) => my.subjectIdsBySection.get(o.sectionId)?.has(subjectId));
    return (forSubject.length ? forSubject : my.options).map((o) => ({ id: o.sectionId, label: o.label }));
  }, [my.options, my.subjectIdsBySection, subjectId]);
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionLabel = useMemo(() => {
    const className = Object.fromEntries((classesQ.data?.items ?? []).map((c) => [c.id, c.name]));
    return Object.fromEntries((sectionsQ.data?.items ?? []).map(
      (s) => [s.id, `${className[s.class_id] ?? "Class"} ${s.name}`.trim()]));
  }, [sectionsQ.data, classesQ.data]);

  if (staffQ.isLoading || coursesQ.isLoading) return <Spinner />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-slate-500">
          Your own lessons, assignments and roster for {subjectName}.
        </p>
        <button
          onClick={() => setCreating(true)}
          className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"
        >
          <Plus className="h-4 w-4" /> Create Course
        </button>
      </div>

      {!mine.length ? (
        <EmptyState
          title="No course for this subject yet"
          hint="Create one to add lessons, set assignments and keep a roster. The syllabus above needs no course."
        />
      ) : (
        <div className="space-y-2">
          {mine.map((c) => (
            <Link
              key={c.id}
              href={`/courses/${c.id}`}
              className="group flex items-center gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200 transition hover:shadow-md hover:ring-brand-200"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-ink-900">{c.title}</p>
                <p className="truncate text-xs text-slate-500">
                  {c.section_id ? sectionLabel[c.section_id] ?? "Section" : "No section"}
                  {c.description ? ` · ${c.description}` : ""}
                </p>
              </div>
              <Badge tone={statusTone(c.status ?? "")}>{c.status ?? "draft"}</Badge>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:text-brand-500" />
            </Link>
          ))}
        </div>
      )}

      {creating && (
        <CreateCourseModal
          subjectId={subjectId}
          subjectName={subjectName}
          sections={offer}
          teacherId={teacherId}
          onClose={() => setCreating(false)}
          onDone={() => {
            qc.invalidateQueries({ queryKey: ["my-courses", teacherId] });
            notify("Course created");
          }}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}

function CreateCourseModal({ subjectId, subjectName, sections, teacherId, onClose, onDone }: {
  subjectId: string;
  subjectName: string;
  sections: Array<{ id: string; label: string }>;
  teacherId: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [title, setTitle] = useState(subjectName);
  const [description, setDescription] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => api.createCourse({
      title: title.trim(),
      description: description.trim() || undefined,
      subject_id: subjectId,
      section_id: sectionId || undefined,
      teacher_id: teacherId || undefined,
    }),
    onSuccess: () => { onDone(); onClose(); },
    onError: () => setErr("Could not create the course. Please try again."),
  });

  const field = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={save.isPending ? undefined : onClose}>
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-ink-900">Create Course</h3>
          <button onClick={onClose} disabled={save.isPending} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 disabled:opacity-40"><X className="h-4 w-4" /></button>
        </div>
        <div className="space-y-4 px-5 py-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Course title</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} className={field} />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Class / Section</label>
            <select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className={field}>
              <option value="">{sections.length ? "Select section" : "No classes assigned to you"}</option>
              {sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Description <span className="text-slate-400">(optional)</span></label>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className={field} />
          </div>
          {err && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600">{err}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button onClick={onClose} disabled={save.isPending} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button
            onClick={() => { setErr(null); if (!title.trim()) return setErr("Enter a course title."); save.mutate(); }}
            disabled={save.isPending}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"
          >
            {save.isPending ? <><Loader2 className="h-4 w-4 animate-spin" /> Creating…</> : "Create Course"}
          </button>
        </div>
      </div>
    </div>
  );
}
