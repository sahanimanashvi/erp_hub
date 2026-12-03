/**
 * Session and class names, as erp-service holds them (app/name_rules.py):
 * a session is named by its years ("2025-26"), a class by letters and digits
 * ("Class 5", "LKG"). Principal BUG-258, BUG-259.
 */

const YEARS = /(?<!\d)((?:19|20)\d{2})\s*[-–/]\s*(\d{4}|\d{2})(?!\d)/;
const JUNK = new Set(["test", "testing", "dummy", "demo", "sample", "abc", "abcd", "xyz", "xxx", "asdf", "qwerty", "na", "n/a", "nil", "none", "null"]);

export function sessionNameProblem(raw: string): string | null {
  const n = raw.trim().replace(/\s+/g, " ");
  if (!n) return "A session needs a name, like 2025-26.";
  const m = YEARS.exec(n);
  if (m) {
    const first = Number(m[1]);
    const second = m[2]!;
    let next = second.length === 4 ? Number(second) : Math.floor(first / 100) * 100 + Number(second);
    if (second.length === 2 && next < first) next += 100;
    if (next === first + 1) return null;
  }
  return "Name the session by its years, like 2025-26 or 2025-2026: a year and the one after it.";
}

export function classNameProblem(raw: string): string | null {
  const n = raw.trim().replace(/\s+/g, " ");
  if (!n) return "A class needs a name.";
  if (n.length > 64) return "A class name can be at most 64 characters.";
  if (!/[A-Za-z0-9]/.test(n) || !/^[A-Za-z0-9 .\-()/&'+]+$/.test(n)) return "A class name uses letters, digits, spaces and . - ( ) / & ' + only, like Class 5, LKG or XI Science.";
  if (JUNK.has(n.toLowerCase())) return "Give the class its real name, like Class 5 or LKG.";
  // A number on its own is a standard, 1 to 12; no number in a name runs past 4 digits.
  if (/^\d+$/.test(n) && !(Number(n) >= 1 && Number(n) <= 12)) return "A class named by its number alone is 1 to 12, like 5; otherwise name it, like Class 5 or LKG.";
  if (/\d{5,}/.test(n)) return "Give the class its real name, like Class 5 or LKG.";
  // One key held down ("aaaa") or a run of consonants ("sdfgh") is not a name.
  if (/([a-z])\1{3,}/i.test(n) || /\b[b-df-hj-np-tv-xz]{5,}\b/i.test(n)) return "Give the class its real name, like Class 5 or LKG.";
  return null;
}

/**
 * What a picker should offer: only names that pass the rules above. Names saved
 * before the rules existed ("20335-5003", junk classes) stay in the database,
 * untouched, but are not offered as choices (Principal BUG-258, BUG-259).
 * `keep` is a value already chosen, which stays on offer. Sessions fall back to
 * every name when none passes, so a school whose only session predates the rule
 * still has one to pick; a junk class is never offered.
 */
export function realNames(names: string[], problem: (n: string) => string | null, keep?: string, fallback = false): string[] {
  const good = names.filter((n) => problem(n) === null || (!!keep && n === keep));
  return good.length || !fallback ? good : names;
}
export const realSessionNames = (names: string[], keep?: string) => realNames(names, sessionNameProblem, keep, true);
export const realClassNames = (names: string[], keep?: string) => realNames(names, classNameProblem, keep);
export const isRealSessionName = (n: string) => sessionNameProblem(n) === null;
export const isRealClassName = (n: string) => classNameProblem(n) === null;
