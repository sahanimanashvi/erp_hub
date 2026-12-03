/** One Daily Diary entry: a section's day, written for its students and parents
 *  (erp-service app/api/routes/diary.py). */
export interface DiaryEntry {
  id: string;
  session: string;
  class_name: string;
  section_name: string;
  section_id: string;
  /** YYYY-MM-DD, the day the diary is for. */
  date: string;
  diary: string;
  /** Students and parents whose bell it reached. */
  delivered: number;
  author: string | null;
  created_at: string | null;
  updated_at: string | null;
  /** The caller may edit and delete it (the principal any, a teacher their own). */
  can_edit: boolean;
  /** Parent view: the child this entry is for. */
  student_id?: string | null;
  student_name?: string | null;
}

/** What a refused duplicate carries: the entry for that section and day. */
export function existingDiaryId(err: unknown): string | null {
  const e = err as { status?: number; error?: { details?: Record<string, unknown> } } | null;
  const id = e?.status === 409 ? e.error?.details?.existing_id : undefined;
  return typeof id === "string" ? id : null;
}
