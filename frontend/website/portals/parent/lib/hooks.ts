"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";

export function useCourses(sectionId?: string | null) {
  return useQuery({
    queryKey: ["courses", sectionId],
    queryFn: () => api.courses(sectionId ? { section_id: sectionId } : undefined),
    enabled: !!sectionId,
  });
}

/** Exam results for a specific child (aggregated across exams). */
export function useChildResults(studentId?: string | null) {
  return useQuery({
    queryKey: ["child-results", studentId],
    enabled: !!studentId,
    queryFn: async () => {
      const exams = (await api.exams()).items;
      const rows = await Promise.all(
        exams.map(async (e) => {
          const results = (await api.examResults(e.id)).items;
          const mine = results.find((r) => r.student_id === studentId);
          return mine ? { exam: e, result: mine } : null;
        }),
      );
      return rows.filter(Boolean) as {
        exam: (typeof exams)[number];
        result: { marks_obtained: string; grade_letter: string | null };
      }[];
    },
  });
}

/** The school day and the school's clock (Setup > School Profile's class timing,
 *  else the timetable, else 08:30-14:30). Null until it loads, or when it cannot
 *  be read: a form then bounds only what it can, and the server still refuses. */
export function useSchoolHours() {
  const q = useQuery({ queryKey: ["school-hours"], queryFn: () => api.schoolHours(), staleTime: 10 * 60_000, retry: false });
  return q.data ?? null;
}
