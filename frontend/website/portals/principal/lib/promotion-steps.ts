/**
 * Where Promote Students may send a class (Principal TEST 2 BUG-016): the next
 * class in the school's ladder, or the same class again (held back). The same
 * rule as erp-service app/promotion_rules.py, which refuses anything else.
 *
 * The ladder is teaching order: Nursery, LKG, UKG, then the number in the
 * class's name (Class 1 ... 12); `level` only places a class whose name has no
 * number. Classes of one grade ("11 Science", "11 Commerce") share a rung.
 */

const PRE_PRIMARY = ["nursery", "lkg", "ukg"];

export type ClassLike = { name: string; level?: number | null };
export type Rung = readonly [number, number];

export function classRung(c: ClassLike): Rung {
  const text = c.name.trim().toLowerCase();
  const pre = PRE_PRIMARY.indexOf(text);
  if (pre !== -1) return [0, pre];
  const m = text.match(/\d{1,9}/);
  return [m ? Number(m[0]) : c.level ?? 0, PRE_PRIMARY.length];
}

export function compareRungs(a: Rung, b: Rung): number {
  return a[0] - b[0] || a[1] - b[1];
}

/** Ladder order for a class picker: rung, then level, then the name ("Class 2" < "Class 10"). */
export function compareClassOrder(a: ClassLike, b: ClassLike): number {
  return compareRungs(classRung(a), classRung(b)) || (a.level ?? 0) - (b.level ?? 0)
    || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
}

/** The rung directly above `from` among the school's classes, or null for its highest class. */
export function nextRung(from: ClassLike, ladder: ClassLike[]): Rung | null {
  const here = classRung(from);
  let best: Rung | null = null;
  for (const c of ladder) {
    const r = classRung(c);
    if (compareRungs(r, here) > 0 && (!best || compareRungs(r, best) < 0)) best = r;
  }
  return best;
}

export type Step = "promote" | "repeat" | "not-allowed";

/** How a move from one class to another reads: up one class, held back, or refused. */
export function promotionStep(from: ClassLike, to: ClassLike, ladder: ClassLike[]): Step {
  const here = classRung(from);
  const there = classRung(to);
  if (compareRungs(there, here) === 0) return "repeat";
  const next = nextRung(from, ladder);
  return next && compareRungs(there, next) === 0 ? "promote" : "not-allowed";
}
