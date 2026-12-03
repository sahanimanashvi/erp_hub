"use client";

/**
 * My Subjects — what this teacher actually teaches, and the syllabus for it.
 *
 * This replaced My Courses, which listed `courses`: free-form containers a
 * teacher creates by hand. A teacher who had never made one was shown "No
 * courses assigned yet" over a full timetable, and had no route to their
 * syllabus at all. The subject is the real unit — it comes from the teaching
 * assignments the school already keeps — so it is the way in, and a subject's
 * courses live inside it.
 */

import { useMemo } from "react";
import Link from "@staff/link";
import { useQueries, useQuery } from "@tanstack/react-query";
import { api, type ContextSubject, type MyTeachingAssignment } from "@skolar/api";
import { BookOpen, ChevronRight, Layers, Library, UserRound } from "lucide-react";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "@staff/components/ui";
import { useStaff } from "@staff/lib/hooks";

type Row = {
  subjectId: string;
  subject: string;
  className: string;
  classId: string;
  sections: string[];
  offering: string | null;
  chapters: number | null;
};

export default function MySubjectsPage() {
  const staffQ = useStaff();
  const mineQ = useQuery({
    queryKey: ["my-teaching-assignments", staffQ.data?.id ?? null],
    queryFn: () => api.myTeachingAssignments(),
    enabled: !staffQ.isLoading,
  });
  // Which bank offering each subject is, for the class it is taught in. The ERP
  // answers that, not the bank: which class a teacher is in is school data.
  const ctxQ = useQuery({ queryKey: ["content-context"], queryFn: () => api.contentContext() });

  const levels = useMemo(() => {
    const out = new Set<number>();
    for (const c of ctxQ.data?.classes ?? []) if (c.class_level) out.add(c.class_level);
    return [...out];
  }, [ctxQ.data]);

  // Chapter counts, so a subject card can say how much is behind it before you
  // open it — and so a subject the bank has nothing for can say that instead.
  const board = ctxQ.data?.board ?? null;
  const servedQ = useQueries({
    queries: levels.map((level) => ({
      queryKey: ["library-subjects", board, level],
      queryFn: () => api.librarySubjects(board!, level),
      enabled: !!board,
      staleTime: 5 * 60 * 1000,
    })),
  });
  const chaptersOf = useMemo(() => {
    const out = new Map<string, number>();
    for (const q of servedQ) for (const s of q.data?.subjects ?? []) out.set(s.offering, s.chapters);
    return out;
  }, [servedQ]);

  const rows = useMemo<Row[]>(() => {
    const offerings = new Map<string, string>();      // `${classId}:${subjectId}` -> offering
    for (const c of ctxQ.data?.classes ?? []) {
      for (const s of c.subjects as ContextSubject[]) {
        if (s.offering) offerings.set(`${c.id}:${s.id}`, s.offering);
      }
    }
    // One card per subject per class: the same subject in 8A and 8B is one
    // syllabus, and the sections are a detail on the card.
    const by = new Map<string, Row>();
    for (const a of (mineQ.data ?? []) as MyTeachingAssignment[]) {
      const key = `${a.class_id}:${a.subject_id}`;
      const row = by.get(key) ?? {
        subjectId: a.subject_id, subject: a.subject, className: a.class_name,
        classId: a.class_id, sections: [],
        offering: offerings.get(key) ?? null, chapters: null,
      };
      if (a.section && !row.sections.includes(a.section)) row.sections.push(a.section);
      by.set(key, row);
    }
    // Classes in the order /teaching-assignments/mine returns them: teaching
    // order (Nursery, LKG, UKG, Class 1 … 12). A text sort put LKG after
    // Class 12 (Teacher BUG-005). Subjects alphabetical within a class.
    const classRank = new Map<string, number>();
    for (const a of (mineQ.data ?? []) as MyTeachingAssignment[]) {
      if (!classRank.has(a.class_id)) classRank.set(a.class_id, classRank.size);
    }
    return [...by.values()]
      .map((r) => ({ ...r, chapters: r.offering ? chaptersOf.get(r.offering) ?? null : null }))
      .sort((a, b) => (classRank.get(a.classId) ?? 0) - (classRank.get(b.classId) ?? 0)
        || a.subject.localeCompare(b.subject));
  }, [mineQ.data, ctxQ.data, chaptersOf]);

  const loading = staffQ.isLoading || mineQ.isLoading || ctxQ.isLoading;
  const withSyllabus = rows.filter((r) => r.chapters).length;

  return (
    <>
      <PageHeader
        title="My Subjects"
        subtitle="The subjects you teach, each with the board's syllabus for that class."
      />

      {loading ? (
        <Spinner />
      ) : mineQ.isError ? (
        <ErrorState message="Couldn't load the subjects you teach." />
      ) : !rows.length ? (
        <EmptyState
          title="Nobody has recorded which subjects you teach yet"
          hint="Your subjects appear here once a principal fills in Subjects & Teachers, or once you have periods on the timetable."
        />
      ) : (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-3">
            <Stat icon={BookOpen} label="Subjects" value={rows.length} />
            <Stat icon={Layers} label="Classes" value={new Set(rows.map((r) => r.classId)).size} />
            <Stat icon={Library} label="With a syllabus" value={withSyllabus} />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {rows.map((r) => (
              <Link
                key={`${r.classId}:${r.subjectId}`}
                href={`/subjects/${r.subjectId}?class=${r.classId}`}
                className="group rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200 transition hover:shadow-md hover:ring-brand-200"
              >
                <div className="flex items-start gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700">
                    <BookOpen className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-ink-900">{r.subject}</p>
                    <p className="truncate text-xs text-slate-500">{r.className}</p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:text-brand-500" />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                  {!!r.sections.length && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">
                      <UserRound className="h-3 w-3" />
                      {r.sections.length > 1 ? "Sections " : "Section "}
                      {[...r.sections].sort().join(", ")}
                    </span>
                  )}
                  <span className={`rounded-full px-2.5 py-1 ${
                    r.chapters
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-slate-100 text-slate-500"}`}>
                    {r.chapters ? `${r.chapters} chapters` : "No syllabus yet"}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function Stat({ icon: Icon, label, value }: { icon: typeof BookOpen; label: string; value: number }) {
  return (
    <Card className="flex items-center gap-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-500">
        <Icon className="h-5 w-5" />
      </span>
      <div>
        <p className="text-xl font-bold text-ink-900">{value}</p>
        <p className="text-xs text-slate-500">{label}</p>
      </div>
    </Card>
  );
}
