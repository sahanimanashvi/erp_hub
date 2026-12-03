/**
 * Reading a free-text grade box back out.
 *
 * An assignment's mark is stored as whatever the teacher typed, and they type
 * it in three shapes: a bare number ("5"), a number with its own total
 * ("5/15", "5 / 15"), and a letter ("A+"). The Assignments screen's `markOf`
 * already allows for all three when it averages a class.
 *
 * Nothing allowed for them when a mark was *printed*, which is how a student's
 * page came to read "Marks 5/15/15" and "Marks A+/20" — the task's max_marks
 * appended to a string that either carried its own total already or was not a
 * number at all.
 */

/** A marked assignment as one phrase: "Marks 5/15", "Marks 5/15", "Grade A+".
 *
 *  Returns null when nothing has been marked, so a caller can leave the whole
 *  clause out rather than print an empty "Marks".
 *
 *  The total is added to a bare number and to nothing else:
 *
 *  - `"5"`, max 15    -> `"Marks 5/15"`
 *  - `"5"`, max null  -> `"Marks 5"`      (the task carries no total)
 *  - `"5/15"`, max 15 -> `"Marks 5/15"`   (its own total, not a second one)
 *  - `"5 / 15"`       -> `"Marks 5 / 15"` (left as the teacher wrote it)
 *  - `"A+"`, max 20   -> `"Grade A+"`     (a grade is not a score out of 20)
 */
export function gradeLine(grade: string | null | undefined, maxMarks: number | null | undefined): string | null {
  const g = grade?.trim();
  if (!g) return null;
  // A bare number is the one shape with a total missing from it.
  if (/^\d+(?:\.\d+)?$/.test(g)) return maxMarks != null ? `Marks ${g}/${maxMarks}` : `Marks ${g}`;
  // Any other text holding a digit already says what it is out of; a second
  // total would contradict the one the teacher wrote.
  if (/\d/.test(g)) return `Marks ${g}`;
  // No digit anywhere: a letter grade, a word, a tick. Not marks.
  return `Grade ${g}`;
}
