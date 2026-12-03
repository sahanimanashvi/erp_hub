import type { SchoolClass, Section } from "@skolar/api";

/**
 * Teachers who are already the class teacher of another section in the same
 * session (Principal BUG-004, TEST 1: "if a teacher is selected as a class
 * teacher then it should not appear for another class"). A teacher is the class
 * teacher of one section only, so the class-teacher pickers leave these out,
 * and the server refuses them (409, naming the other section).
 *
 * `forSection` is the section being edited (no id for a new one): its own saved
 * teacher is never in the set, so it stays selectable even where data saved
 * before this rule shares that teacher with another section. A class with no session
 * shows under every session, so it counts in every one. Only the main class
 * teacher is counted; a co-class teacher elsewhere does not block anyone.
 * `pending` holds picks not saved yet (section id -> teacher id, "" = none).
 */
export function classTeachersTaken(
  sections: Section[],
  classes: SchoolClass[],
  forSection: { id?: string | null; class_id: string; class_teacher_id?: string | null },
  pending: Record<string, string> = {},
): Set<string> {
  const yearOf = new Map(classes.map((c) => [c.id, c.academic_year_id ?? null]));
  const year = yearOf.get(forSection.class_id) ?? null;
  const taken = new Set<string>();
  for (const s of sections) {
    if (s.id === forSection.id) continue;
    const teacher = pending[s.id] !== undefined ? pending[s.id] : s.class_teacher_id;
    if (!teacher) continue;
    const otherYear = yearOf.get(s.class_id) ?? null;
    if (year && otherYear && year !== otherYear) continue;
    taken.add(teacher);
  }
  if (forSection.class_teacher_id) taken.delete(forSection.class_teacher_id);
  return taken;
}
