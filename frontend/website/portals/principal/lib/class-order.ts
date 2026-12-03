/**
 * Teaching order for classes: Nursery, LKG, UKG, then Class 1, 2 … 12, the way
 * erp-service's GET /api/erp/classes orders them (academics.list_classes), so a
 * list sorted here agrees with every picker that keeps the server's order.
 *
 * The grade comes from the number in the class's NAME, and the stored `level`
 * (Class Sequence) only orders a class whose name has no number. Sorting by
 * `level` alone put a class renamed to "Class 13", which kept its old level 9,
 * between Class 9 and Class 10 (Principal BUG-018).
 */

const PRE_PRIMARY = ["nursery", "lkg", "ukg"];

type ClassLike = { name: string; level?: number | null };

/** The grade a class is listed under: 0 for pre-primary, else its name's number, else its level. */
export function classGrade(c: ClassLike): number {
  if (PRE_PRIMARY.includes(c.name.trim().toLowerCase())) return 0;
  const m = c.name.match(/\d{1,9}/);
  return m ? Number(m[0]) : c.level ?? 0;
}

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** Sort comparator: grade, then Nursery < LKG < UKG, then level, then the name ("Class 2" < "Class 10"). */
export function compareClasses(a: ClassLike, b: ClassLike): number {
  const pre = (c: ClassLike) => {
    const i = PRE_PRIMARY.indexOf(c.name.trim().toLowerCase());
    return i === -1 ? PRE_PRIMARY.length : i;
  };
  return classGrade(a) - classGrade(b) || pre(a) - pre(b) || (a.level ?? 0) - (b.level ?? 0) || natural(a.name, b.name);
}
