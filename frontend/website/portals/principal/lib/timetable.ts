/**
 * What a generated week actually is, said plainly.
 *
 * The old line — "30 periods · 5 subjects · 12/30 matched to subject teachers ✓"
 * — was a tick over a week in which 18 periods had been handed to teachers who
 * do not teach those subjects. The generator no longer does that; the screen
 * has to explain what it did instead, and what is left for the school to do.
 */
export function generateSummary(r: {
  created: number;
  subjects_used: number;
  expert_matched: number;
  unstaffed?: number;
  mapped_teachers?: number;
  class_matched?: number;
}): string {
  const open = r.unstaffed ?? 0;
  const byClass = r.class_matched ?? 0;
  // What Subjects & Teachers is for: this many periods went to a teacher
  // the school named for THIS class, rather than to anyone who teaches the
  // subject somewhere in the school.
  const fromMapping = byClass > 0 ? ` (${byClass} from your mapping for this class)` : "";
  const head = `Generated ${r.created} periods from ${r.subjects_used} subjects`;
  if (!r.mapped_teachers) {
    return `${head}. No teacher has subjects on file, so periods were shared out by availability — `
      + `set who teaches what in Academics → Subjects & Teachers, then generate again.`;
  }
  if (open > 0) {
    return `${head} · ${r.expert_matched} staffed by their subject teacher${fromMapping}. `
      + `${open} ${open === 1 ? "period has" : "periods have"} no teacher: nobody is assigned to those subjects. `
      + `Assign them in Subjects & Teachers, or pick a teacher on each period.`;
  }
  return `${head} — every period staffed by a teacher of that subject${fromMapping}.`;
}
