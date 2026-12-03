"use client";

/**
 * One report card per student of a section for a term, for the Report Cards
 * page (preview, print, issue, release).
 *
 * The cards come from the server (GET /api/erp/report-cards/section/{id}?term=),
 * which builds them from the term's released exams (Manage Exam's term and
 * "include in result"), grades them on the school's grading scheme, and adds the
 * co-scholastic grades, the term's remarks, attendance and the subject teachers.
 * The family's copy and the issued document read the same computation, so the
 * three can never disagree. Nothing is worked out in the browser.
 */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type ReportCard } from "@skolar/api";
import type { ReportCardData } from "@skolar/ui";

/** The terms Manage Exam offers; a card is per term. */
export const TERMS = ["Term 1", "Term 2", "Term 3", "Annual"];

/**
 * "Include exams": which kinds of the term's released exams go on the card.
 * The same eight kinds Manage Exam stores, labelled the way it labels them.
 * An empty selection means every kind, which is what the family's copy uses.
 */
export const EXAM_TYPES: { value: string; label: string }[] = [
  { value: "unit_test", label: "Unit tests" },
  { value: "mid_term", label: "Mid term" },
  { value: "quarterly", label: "Quarterly" },
  { value: "half_yearly", label: "Half yearly" },
  { value: "final", label: "Final" },
  { value: "pre_board", label: "Pre board" },
  { value: "practical", label: "Practical" },
  { value: "other", label: "Other" },
];

/** Everything the report-card screens need for one class-section and term. */
export function useSectionReportCards({
  schoolName,
  sectionId,
  term,
  onlyStudent,
  examTypes,
}: {
  schoolName: string;
  sectionId: string;
  term: string;
  onlyStudent?: string;
  /** "Include exams" — empty or omitted means every kind. */
  examTypes?: string[];
}) {
  const types = examTypes?.length ? examTypes : undefined;
  const q = useQuery({
    queryKey: ["section-report-cards", sectionId, term, types?.join(",") ?? ""],
    queryFn: () => api.sectionReportCards(sectionId, term, types),
    enabled: !!sectionId && !!term,
  });
  const data = q.data;

  const cards: (ReportCardData & { studentId: string; hasResults: boolean })[] = useMemo(
    () =>
      (data?.cards ?? [])
        .filter((c: ReportCard) => !onlyStudent || c.student_id === onlyStudent)
        .map((c: ReportCard) => ({
          studentId: c.student_id,
          hasResults: c.subjects.length > 0,
          school: schoolName,
          term: data!.term,
          classLabel: data!.class_label,
          classTeacher: data!.class_teacher,
          card: c,
        })),
    [data, onlyStudent, schoolName],
  );

  return {
    data,
    students: data?.cards ?? [],
    cards,
    withResults: cards.filter((c) => c.hasResults).length,
    loading: q.isFetching,
    error: q.error,
    refetch: q.refetch,
  };
}
