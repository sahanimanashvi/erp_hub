"use client";

import { useMemo } from "react";
import Link from "@student/link";
import { BookOpen, CheckCircle2, ChevronRight, CircleDashed } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api, type Course } from "@skolar/api";
import { Card, EmptyState, ErrorState, Spinner } from "@student/components/ui";
import { useStudents } from "@student/lib/student";

// Cosmetic tile palette — cycled by card index purely so the grid keeps its
// colourful look. Not derived from any course field.
const TILES = [
  "bg-blue-100 text-blue-600",
  "bg-emerald-100 text-emerald-600",
  "bg-amber-100 text-amber-600",
  "bg-brand-100 text-brand-600",
  "bg-rose-100 text-rose-600",
  "bg-brand-100 text-brand-600",
];

// Real Course.status → display label + pill colours.
function statusPill(status: string): { label: string; cls: string } {
  const s = (status ?? "").toLowerCase();
  if (s === "completed" || s === "archived") return { label: "Completed", cls: "bg-emerald-100 text-emerald-700" };
  if (s === "draft") return { label: "Draft", cls: "bg-amber-100 text-amber-700" };
  if (s === "active" || s === "published" || s === "ongoing") return { label: "Ongoing", cls: "bg-slate-100 text-slate-500" };
  return { label: status ? status.charAt(0).toUpperCase() + status.slice(1) : "—", cls: "bg-slate-100 text-slate-500" };
}

function isCompleted(status: string): boolean {
  const s = (status ?? "").toLowerCase();
  return s === "completed" || s === "archived";
}

export default function CoursesPage() {
  const { selected, isLoading: studentLoading } = useStudents();
  const sectionId = selected?.section_id ?? null;

  // Only the student's own class. Without a class this fell back to every course
  // in the institution, other classes' and college programmes' alike, which is
  // the mix the page was showing (Student BUG-001).
  const coursesQ = useQuery({
    queryKey: ["courses", "list", sectionId],
    queryFn: () => api.courses({ section_id: sectionId! }),
    enabled: !studentLoading && !!sectionId,
  });
  // Each course's subject and teacher, from the student's own class teachers.
  const teachersQ = useQuery({ queryKey: ["my-teachers"], queryFn: () => api.myTeachers(), enabled: !!sectionId });
  const { subjectOf, teacherOf } = useMemo(() => {
    const subjectOf = new Map<string, string>();
    const teacherOf = new Map<string, string>();
    for (const s of teachersQ.data?.subjects ?? []) {
      subjectOf.set(s.subject_id, s.subject);
      for (const t of s.teachers) teacherOf.set(t.staff_id, t.name);
    }
    return { subjectOf, teacherOf };
  }, [teachersQ.data]);

  const courses: Course[] = coursesQ.data?.items ?? [];

  const stats = useMemo(() => {
    const total = courses.length;
    const completed = courses.filter((c) => isCompleted(c.status)).length;
    return { total, completed, ongoing: total - completed };
  }, [courses]);

  const loading = studentLoading || (!!sectionId && coursesQ.isLoading);

  return (
    <>
      {/* Header */}
      <div className="mb-8 flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><BookOpen className="h-5 w-5" /></span>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">My Subjects</h1>
          <p className="mt-1 text-sm text-slate-500">The subjects your teachers have set up online for your class.</p>
        </div>
      </div>

      {loading ? (
        <Spinner />
      ) : !sectionId ? (
        <EmptyState title="Not placed in a class yet" hint="Your subjects appear here once the school places you in a class." />
      ) : coursesQ.isError ? (
        <ErrorState message="We couldn't load your subjects. Please try again in a moment." />
      ) : (
        <>
          {/* KPI cards — counts derived from real Course.status */}
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <Card className="flex items-center gap-4">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><BookOpen className="h-6 w-6" /></span>
              <div><p className="text-2xl font-bold text-ink-900">{stats.total}</p><p className="text-sm text-slate-500">Total Subjects</p></div>
            </Card>
            <Card className="flex items-center gap-4">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-600"><CircleDashed className="h-6 w-6" /></span>
              <div><p className="text-2xl font-bold text-ink-900">{stats.ongoing}</p><p className="text-sm text-slate-500">Ongoing</p></div>
            </Card>
            <Card className="flex items-center gap-4">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600"><CheckCircle2 className="h-6 w-6" /></span>
              <div><p className="text-2xl font-bold text-ink-900">{stats.completed}</p><p className="text-sm text-slate-500">Completed</p></div>
            </Card>
          </div>

          {/* Enrolled courses */}
          <Card className="mt-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold text-ink-900">Enrolled Subjects</h2>
              <span className="text-sm text-slate-400">{stats.total} total</span>
            </div>

            {courses.length === 0 ? (
              <EmptyState title="No subjects yet" hint="Subjects assigned to your class will show up here." />
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {courses.map((c, i) => {
                  const pill = statusPill(c.status);
                  return (
                    <Link
                      key={c.id}
                      href={`/courses/${c.id}`}
                      className="group flex flex-col rounded-2xl border border-slate-100 p-4 transition hover:border-brand-200 hover:shadow-soft"
                    >
                      <div className="flex items-start justify-between">
                        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${TILES[i % TILES.length]}`}><BookOpen className="h-5 w-5" /></span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${pill.cls}`}>{pill.label}</span>
                      </div>

                      <p className="mt-3 text-sm font-bold text-ink-900">{c.title}</p>
                      <p className="text-xs font-semibold text-brand-700">
                        {[c.subject_id ? subjectOf.get(c.subject_id) : null, c.teacher_id ? teacherOf.get(c.teacher_id) : null].filter(Boolean).join(" · ") || "General"}
                      </p>
                      {c.description ? (
                        <p className="mt-1 line-clamp-2 text-xs text-slate-500">{c.description}</p>
                      ) : (
                        <p className="mt-1 text-xs text-slate-400">No description provided.</p>
                      )}

                      <span className="mt-4 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-brand-50 text-sm font-semibold text-brand-700 transition group-hover:bg-brand-100">
                        Open subject <ChevronRight className="h-4 w-4" />
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}
