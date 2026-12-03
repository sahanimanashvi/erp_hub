"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";

export const useStudents = () => useQuery({ queryKey: ["students"], queryFn: () => api.students() });
export const useStaff = () => useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
export const useClasses = () => useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
export const useSubjects = () => useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });
export const useSections = () => useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
export const useAcademicYears = () =>
  useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
export const useCourses = () => useQuery({ queryKey: ["courses"], queryFn: () => api.courses() });
export const useExams = () => useQuery({ queryKey: ["exams"], queryFn: () => api.exams() });

/** Exam performance: average % per exam across all recorded results. */
export function useExamPerformance() {
  return useQuery({
    queryKey: ["exam-performance"],
    queryFn: async () => {
      const exams = (await api.exams()).items;
      return Promise.all(
        exams.map(async (e) => {
          const results = (await api.examResults(e.id)).items;
          const avg =
            results.length > 0
              ? Math.round(
                  (results.reduce((a, r) => a + Number(r.marks_obtained), 0) /
                    (results.length * e.max_marks)) *
                    100,
                )
              : null;
          return { exam: e, count: results.length, avg };
        }),
      );
    },
  });
}
