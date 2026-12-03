"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, MessageSquare, UserRound } from "lucide-react";
import { api } from "@skolar/api";
import Link from "@parent/link";
import { useChildren } from "@parent/lib/children";
import { useCourses } from "@parent/lib/hooks";
import { Badge, Card, LoadFailed, PageHeader, Spinner } from "@parent/components/ui";

const msgHref = (uid: string) => `/messages?to=${encodeURIComponent(uid)}`;

/**
 * The online courses a child's class has, each with its subject and teacher.
 *
 * With none published the page said only "No courses yet": no teacher, no way
 * to ask (Parent BUG-023). It now names who teaches each course, and when there
 * are none lists the class's subjects and teachers, with a Message button and
 * the class teacher to ask.
 */
export default function CoursesPage() {
  const { activeChild, isError: childError } = useChildren();
  const courses = useCourses(activeChild?.section_id ?? null);
  const teachersQ = useQuery({
    queryKey: ["child-teachers", activeChild?.id],
    queryFn: () => api.childTeachers(activeChild!.id),
    enabled: !!activeChild,
  });
  // Both names, as every other page in this portal does (PP-017).
  const childName = activeChild
    ? `${activeChild.first_name}${activeChild.last_name ? ` ${activeChild.last_name}` : ""}`
    : "";

  const t = teachersQ.data;
  const { teacherOf, subjectOf } = useMemo(() => {
    const teacherOf = new Map<string, { name: string; user_id: string | null }>();
    const subjectOf = new Map<string, string>();
    for (const s of t?.subjects ?? []) {
      subjectOf.set(s.subject_id, s.subject);
      for (const x of s.teachers) teacherOf.set(x.staff_id, { name: x.name, user_id: x.user_id });
    }
    return { teacherOf, subjectOf };
  }, [t]);
  const classTeacher = t?.class_teacher ?? null;
  const items = courses.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Courses"
        subtitle={childName ? `What ${childName} is learning.` : undefined}
      />
      {courses.isLoading ? (
        <Spinner />
      ) : childError || courses.isError ? (
        <LoadFailed what="courses" onRetry={() => courses.refetch()} />
      ) : items.length === 0 ? (
        <>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-slate-100 text-slate-400"><BookOpen className="h-5 w-5" /></span>
                <div>
                  <p className="font-semibold text-ink-900">No online courses yet</p>
                  <p className="text-sm text-slate-500">Courses appear here once {childName || "your child"}&apos;s teachers publish them. Until then, these are the subjects and who teaches them.</p>
                </div>
              </div>
              {classTeacher?.user_id && (
                <Link href={msgHref(classTeacher.user_id)} className="inline-flex items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-100">
                  <MessageSquare className="h-4 w-4" /> Ask the class teacher, {classTeacher.name}
                </Link>
              )}
            </div>
          </Card>
          {(t?.subjects.length ?? 0) > 0 && (
            <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {t!.subjects.map((s) => {
                const main = s.teachers.find((x) => x.role === "primary") ?? s.teachers[0];
                return (
                  <Card key={s.subject_id} className="p-5">
                    <p className="font-semibold text-ink-900">{s.subject}</p>
                    <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-500"><UserRound className="h-4 w-4 text-slate-400" /> {main?.name ?? "Teacher not assigned yet"}</p>
                    {main?.user_id && (
                      <Link href={msgHref(main.user_id)} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-700"><MessageSquare className="h-3.5 w-3.5" /> Message</Link>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((c) => {
            const who = c.teacher_id ? teacherOf.get(c.teacher_id) : undefined;
            const subject = c.subject_id ? subjectOf.get(c.subject_id) : undefined;
            return (
              <Card key={c.id} className="h-full">
                <div className="flex items-center justify-between">
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-brand-50 text-brand-600">
                    <BookOpen className="h-5 w-5" />
                  </span>
                  <Badge tone={c.status === "active" ? "green" : "slate"}>{c.status}</Badge>
                </div>
                <h3 className="mt-4 font-semibold text-ink-900">{c.title}</h3>
                {subject && <p className="text-xs font-semibold text-brand-700">{subject}</p>}
                <p className="mt-1 line-clamp-2 text-sm text-slate-500">
                  {c.description ?? "No description."}
                </p>
                <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 text-sm">
                  <span className="flex min-w-0 items-center gap-1.5 text-slate-600"><UserRound className="h-4 w-4 shrink-0 text-slate-400" /><span className="truncate">{who?.name ?? "Teacher not named"}</span></span>
                  {who?.user_id && (
                    <Link href={msgHref(who.user_id)} className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-700"><MessageSquare className="h-3.5 w-3.5" /> Message</Link>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
