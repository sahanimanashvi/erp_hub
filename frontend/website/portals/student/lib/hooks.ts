"use client";

import { useQuery } from "@tanstack/react-query";
import { ApiClientError, api } from "@skolar/api";

/** Shared query key + fetcher for "my student record".
 *
 *  Both this hook and StudentProvider read it, and React Query keys the cache by
 *  `queryKey` alone — so two different fetchers under one key would mean whoever
 *  mounted first decided whether a 404 threw or resolved to null. One definition,
 *  one behaviour.
 */
export const STUDENT_ME_KEY = ["student-me"] as const;

/** 404 (login not linked to a student record) resolves to null, not an error. */
export async function fetchMyStudentRecord() {
  try {
    return await api.myStudentRecord();
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 404) return null;
    throw err;
  }
}

/** The logged-in user's student record. 404 (no linked record) resolves to null. */
export function useStudent() {
  return useQuery({
    queryKey: STUDENT_ME_KEY,
    queryFn: fetchMyStudentRecord,
    retry: false,
  });
}

export function useCourses(sectionId?: string | null) {
  return useQuery({
    queryKey: ["courses", sectionId],
    queryFn: () => api.courses(sectionId ? { section_id: sectionId } : undefined),
  });
}

// A course a pupil may not open is refused with a 403 or 404, and the page says
// so (SP-077). Retrying that three times first would leave them watching a
// spinner for seconds before being told, so these three do not retry.
export function useCourse(courseId: string) {
  return useQuery({ queryKey: ["course", courseId], queryFn: () => api.course(courseId), retry: false });
}

export function useLessons(courseId: string) {
  return useQuery({ queryKey: ["lessons", courseId], queryFn: () => api.lessons(courseId), retry: false });
}

export function useAssignments(courseId: string) {
  return useQuery({
    queryKey: ["assignments", courseId],
    queryFn: () => api.assignments(courseId),
    retry: false,
  });
}

export function useTimetable(sectionId?: string | null) {
  return useQuery({
    queryKey: ["timetable", sectionId],
    queryFn: () => api.timetable(sectionId!),
    enabled: !!sectionId,
  });
}

export function useExams() {
  return useQuery({ queryKey: ["exams"], queryFn: () => api.exams() });
}

/**
 * Whether the school's plan includes the Student AI tutor — only the
 * ERP + Smart Board + AI Tutor plan does. It decides the AI Tutor page, Learn
 * with AI and the top bar's AI Tutor button.
 *
 * False while it loads and when the policy cannot be read: the server and
 * Skolar AI refuse a student outside the plan whatever the screen shows, and a
 * button that leads to a refusal is worse than none.
 */
export function useTutorAllowed(): boolean {
  const q = useQuery({
    queryKey: ["ai-policy"],
    queryFn: () => api.aiPolicy(),
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });
  return !!q.data?.allowed?.tutor;
}
