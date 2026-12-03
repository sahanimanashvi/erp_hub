/**
 * Exam halls and the sitting plans that fill them (module records
 * "exam-hall-detail", "exam-hall-plan", "exam-sitting-plan").
 *
 * A hall's chairs are shared by every exam sat in it on the same day, not only
 * by the sections of one exam record: Class 3-A's Half-Yearly and Class 11-A's
 * Half-Yearly are two exams on the same dates, and ten seats given to 11-A in
 * a hall are ten seats 3-A cannot have (Principal BUG-87).
 */

export type SeatAllocation = {
  hall_id: string; hall_name: string; seat_no: number;
  student_id: string; student_name: string; roll_no: string | null; admission_no: string | null;
};

/** One saved plan per (exam, section). */
export type SittingPlanData = {
  exam_id: string; exam_name: string; section_id: string; section_label: string;
  hall_plan_id: string | null; hall_plan_name: string | null; sort_by: string;
  halls: Array<{ id: string; name: string; capacity: number; seated: number }>;
  allocations: SeatAllocation[];
  generated_at: string;
};

export type ExamDates = { id: string; name?: string; start_date?: string | null; end_date?: string | null };

/** The days an exam covers, as [first, last] (YYYY-MM-DD), or null with none. */
function span(e: ExamDates | undefined): [string, string] | null {
  const a = e?.start_date || e?.end_date;
  if (!a) return null;
  return [a.slice(0, 10), (e?.end_date || a).slice(0, 10)];
}

/** Do two exams share a sitting? The same exam does; two dated exams do when
 *  their days overlap; with dates missing, two of the same name are taken to. */
export function shareSitting(a: ExamDates | undefined, b: ExamDates | undefined): boolean {
  if (!a || !b) return false;
  if (a.id === b.id) return true;
  const sa = span(a), sb = span(b);
  if (sa && sb) return sa[0] <= sb[1] && sb[0] <= sa[1];
  return !!a.name && !!b.name && a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
}

/** Seats each hall has already given to other sections sitting at the same
 *  time as `exam` (the plan being edited, `sectionId` of `exam`, left out). */
export function seatsTakenElsewhere(
  plans: Array<{ data: SittingPlanData }>,
  examsById: Map<string, ExamDates>,
  exam: ExamDates | undefined,
  sectionId: string,
): Record<string, number> {
  const taken: Record<string, number> = {};
  for (const r of plans) {
    const p = r.data;
    if (p.exam_id === exam?.id && p.section_id === sectionId) continue;
    const other = examsById.get(p.exam_id) ?? { id: p.exam_id, name: p.exam_name };
    if (!shareSitting(exam, other)) continue;
    for (const a of p.allocations ?? []) taken[a.hall_id] = (taken[a.hall_id] ?? 0) + 1;
  }
  return taken;
}
