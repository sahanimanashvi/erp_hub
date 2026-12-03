"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { useStaff } from "@staff/lib/hooks";

/**
 * The classes this teacher actually teaches — one source, used by every picker.
 *
 * Six screens each built their own class/section dropdown, and five of them
 * built it from the school's whole list: Gradebook and Assignments offered all
 * 20 classes, Assessment and Reports all 49 sections, and the PTM student
 * picker offered the first 100 pupils in the school regardless of who taught
 * them. Only Students and Timetable were right, and they were right by
 * accident — they happened to derive their list from the timetable.
 *
 * A teacher's sections are the ones they hold a timetable slot in, plus the
 * ones they are class teacher of. That is the same rule the API enforces
 * (skolar_common.teacher_scope), so a picker built from this hook offers
 * exactly what the server will accept: a teacher never meets a dropdown entry
 * that answers 403, and never has a class of theirs quietly left out.
 *
 * Labels are "Class 6 · A", never a bare "A". Assessment listed 49 options
 * reading "Section A", "Section B" — with every class having an A and a B, most
 * of them were literally indistinguishable.
 */
export type MyClassOption = {
  sectionId: string;
  classId: string;
  /** "Class 6 · A" — the class is what makes a section identifiable. */
  label: string;
  className: string;
  sectionName: string;
};

export function useMyClasses() {
  const staffQ = useStaff();
  const teacherId = staffQ.data?.id ?? null;

  const ttQ = useQuery({
    queryKey: ["my-timetable", teacherId],
    queryFn: () => api.timetableByTeacher(teacherId!),
    enabled: !!teacherId,
  });
  // The sections and subjects the school has assigned this teacher (Subjects &
  // Teachers) — whether or not the timetable has been built yet.
  const assignQ = useQuery({
    queryKey: ["my-teaching-assignments", teacherId],
    queryFn: () => api.myTeachingAssignments(),
    enabled: !!teacherId,
  });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });

  /*  A teacher's sections, by the SAME definition the API uses.
   *
   *  Three sources, because a school records "teaches" in three: a teaching
   *  assignment, a timetable slot assigned to them, and being a section's
   *  class teacher. Deriving this from
   *  the timetable alone put the UI a step behind the server — a form tutor who
   *  holds no period in their own section could not pick that class here, while
   *  `GET /students` returned its pupils quite happily. The My Students tile
   *  read 110 against the API's 121, and the PTM picker omitted eleven children
   *  whose register that same teacher marks.
   *
   *  Kept in step with skolar_common.teacher_scope.my_section_ids deliberately:
   *  where the two disagree, one of them is wrong about who a teacher is. */
  const sectionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const a of assignQ.data ?? []) ids.add(a.section_id);
    for (const slot of ttQ.data?.items ?? []) if (slot.section_id) ids.add(slot.section_id);
    if (teacherId) {
      for (const s of sectionsQ.data?.items ?? []) if (s.class_teacher_id === teacherId || s.assistant_teacher_id === teacherId) ids.add(s.id);
    }
    return ids;
  }, [assignQ.data, ttQ.data, sectionsQ.data, teacherId]);

  /** The sections this teacher is CLASS TEACHER of: their own class(es), as
   *  distinct from every class they teach a subject in. My Students opens on
   *  these (Teacher TEST 2 BUG-006) and only these take the daily register
   *  (TEST 2 BUG-003). A co-class teacher, a section's second class teacher
   *  (Principal BUG-004), counts the same, as the server's scope does. */
  const classTeacherSectionIds = useMemo(() => {
    const ids = new Set<string>();
    if (teacherId) for (const s of sectionsQ.data?.items ?? []) if (s.class_teacher_id === teacherId || s.assistant_teacher_id === teacherId) ids.add(s.id);
    return ids;
  }, [sectionsQ.data, teacherId]);

  const options = useMemo<MyClassOption[]>(() => {
    const classOf = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name]));
    // In the order /sections returns them: class teaching order (Nursery, LKG,
    // UKG, Class 1 … 12), then section. A text sort put Class 10 before Class 2 (Teacher BUG-005).
    return (sectionsQ.data?.items ?? [])
      .filter((s) => sectionIds.has(s.id))
      .map((s) => {
        const className = classOf.get(s.class_id) ?? "Class";
        return {
          sectionId: s.id,
          classId: s.class_id,
          className,
          sectionName: s.name,
          label: `${className} · ${s.name}`,
        };
      });
  }, [sectionsQ.data, classesQ.data, sectionIds]);

  /** The distinct classes behind those sections, for a class-then-section pair
   *  of dropdowns. A class appears once however many of its sections you teach. */
  const classes = useMemo(() => {
    const seen = new Map<string, { id: string; name: string }>();
    for (const o of options) if (!seen.has(o.classId)) seen.set(o.classId, { id: o.classId, name: o.className });
    // First-seen order of `options`, which is already class teaching order.
    return [...seen.values()];
  }, [options]);

  const sectionsOf = (classId: string) => options.filter((o) => o.classId === classId);

  /** The subjects this teacher is assigned or holds a timetable period for, per section. */
  const subjectIdsBySection = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const a of assignQ.data ?? []) {
      if (!m.has(a.section_id)) m.set(a.section_id, new Set());
      m.get(a.section_id)!.add(a.subject_id);
    }
    for (const slot of ttQ.data?.items ?? []) {
      if (!slot.section_id || !slot.subject_id) continue;
      if (!m.has(slot.section_id)) m.set(slot.section_id, new Set());
      m.get(slot.section_id)!.add(slot.subject_id);
    }
    return m;
  }, [assignQ.data, ttQ.data]);

  return {
    options,
    classes,
    sectionsOf,
    subjectIdsBySection,
    sectionIds,
    classTeacherSectionIds,
    teacherId,
    /** No staff record behind this login — the screens say so rather than
     *  rendering an empty picker that looks like a school with no classes. */
    notLinked: !staffQ.isLoading && !staffQ.data,
    isLoading: staffQ.isLoading || ttQ.isLoading || assignQ.isLoading || classesQ.isLoading || sectionsQ.isLoading,
  };
}

/**
 * Every student across the sections this teacher teaches.
 *
 * Fetched per section, server-side. The Students page asked for
 * `/students?limit=100` once and filtered the result in the browser, so in a
 * 391-pupil school it only ever saw the first 100 rows: 48 of the teacher's 160
 * students appeared and eight whole sections rendered as empty, including
 * classes whose register the same teacher marks every morning.
 */
export function useMyStudents(sectionIds: Set<string> | string[]) {
  const ids = useMemo(
    () => [...sectionIds].sort(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [[...sectionIds].sort().join(",")],
  );
  return useQuery({
    queryKey: ["my-students", ids],
    queryFn: () => api.studentsInSections(ids),
    enabled: ids.length > 0,
  });
}

export type SubjectOption = { id: string; name: string; /** The teacher has periods of it in this section. */ mine: boolean };

/**
 * The subjects of one of this teacher's classes, the ones they teach first.
 *
 * All of the class's subjects rather than only the timetabled ones: a class
 * teacher who holds no period in their own section still writes notes and
 * quizzes for it, and must not meet an empty subject picker.
 */
export function useSectionSubjects(option: MyClassOption | undefined, mineIds: Set<string> | undefined) {
  const q = useQuery({
    queryKey: ["class-subjects", option?.classId],
    queryFn: () => api.subjects({ class_id: option!.classId }),
    enabled: !!option?.classId,
  });
  const subjects = useMemo<SubjectOption[]>(() => {
    const rows = (q.data?.items ?? []).filter((s) => s.is_enabled !== false);
    return rows
      .map((s) => ({ id: s.id, name: s.name, mine: !!mineIds?.has(s.id) }))
      .sort((a, b) => (a.mine === b.mine ? a.name.localeCompare(b.name) : a.mine ? -1 : 1));
  }, [q.data, mineIds]);
  return { subjects, isLoading: q.isLoading };
}
