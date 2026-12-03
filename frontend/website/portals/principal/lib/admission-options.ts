/**
 * Option lists for the student forms (Start Admission, and Add / Edit Student
 * on the Students page), in the shape SearchSelect takes.
 *
 * - COURSE_OPTIONS: what a previous qualification row's "Course / Class Name"
 *   offers — a school ladder from Nursery to Class 12 and the common college
 *   courses. It is a past class or course, often at another institution, so it
 *   is a standard list rather than this school's own classes; anything else is
 *   typed through the picker's "Other / Custom" row (BUG-008).
 * - STATE_OPTIONS / cityOptions: India's states and union territories, and the
 *   chosen state's cities, from the one places list the School Profile uses
 *   (india-places.ts, BUG-298) (BUG-011).
 */

import type { Option } from "@principal/components/SearchSelect";
import { INDIAN_STATES, STATE_CITIES, canonicalState } from "@principal/lib/india-places";

const group = (name: string, labels: string[]): Option[] =>
  labels.map((label) => ({ value: label, label, group: name }));

export const COURSE_OPTIONS: Option[] = [
  ...group("School", [
    "Nursery", "LKG", "UKG",
    ...Array.from({ length: 12 }, (_, i) => `Class ${i + 1}`),
  ]),
  ...group("Diploma", [
    "Diploma (Polytechnic)", "Diploma in Engineering", "D.Pharm", "D.El.Ed", "ITI",
  ]),
  ...group("Undergraduate (UG)", [
    "B.A.", "B.Sc.", "B.Com.", "BBA", "BCA", "B.Tech / B.E.", "B.Arch", "B.Pharm",
    "B.Ed.", "LL.B.", "MBBS", "BDS", "B.Sc. Nursing",
  ]),
  ...group("Postgraduate (PG)", [
    "M.A.", "M.Sc.", "M.Com.", "MBA", "MCA", "M.Tech / M.E.", "M.Pharm", "M.Ed.", "LL.M.",
  ]),
  ...group("Doctorate", ["Ph.D."]),
];

/** One A to Z list of the 36 states and union territories (Principal BUG-038): in two groups,
 *  Delhi and the other union territories came after West Bengal. */
export const STATE_OPTIONS: Option[] = [...INDIAN_STATES].sort((a, b) => a.localeCompare(b)).map((s) => ({ value: s, label: s }));

/** A saved state as the list spells it ("UP", "maharashtra" → the listed name); anything else unchanged. */
export const stateValue = (raw: string): string => (raw ? canonicalState(raw) ?? raw : "");

/** The listed cities of a state, for the City picker. */
export const cityOptions = (state: string): Option[] =>
  (STATE_CITIES[stateValue(state)] ?? []).map((c) => ({ value: c, label: c }));

/** The city to keep when the state changes: the same one if the new state lists it, else none. */
export const cityForState = (state: string, city: string): string =>
  (STATE_CITIES[stateValue(state)] ?? []).some((c) => c.toLowerCase() === city.trim().toLowerCase()) ? city : "";
