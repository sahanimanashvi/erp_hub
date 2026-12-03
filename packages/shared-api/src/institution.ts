/**
 * School or college: which ERP a portal shows.
 *
 * The super admin sets an institution's type when it is set up (and can change it
 * on its profile). It arrives with the membership at sign-in. A page is shown to
 * everyone unless it is listed here: college pages (programmes, semesters, credits…)
 * only to colleges, and the few school-only pages (UDISE…) only to schools.
 */

import type { Portal } from "./modules";
import type { InstitutionType } from "./types";

/** Path prefixes of pages that exist only for colleges. */
const COLLEGE_ONLY: Record<Portal, string[]> = {
  principal: ["/college"],
  teacher: ["/college"],
  student: ["/college"],
  parent: ["/college"],
};

/** Path prefixes of pages that belong only to schools. */
const SCHOOL_ONLY: Record<Portal, string[]> = {
  principal: ["/udise", "/students/pickup-id"],
  teacher: [],
  // Who teaches each subject (teaching assignments) is the school model; a
  // college's teachers are per course and batch.
  student: ["/teachers"],
  parent: ["/teachers"],
};

const under = (path: string, prefixes: string[]) => prefixes.some((p) => path === p || path.startsWith(`${p}/`));

/** Does this page belong in this institution's ERP? An unknown type counts as a school. */
export function pageForInstitution(portal: Portal, path: string, type: InstitutionType | null | undefined): boolean {
  const college = type === "college";
  if (under(path, COLLEGE_ONLY[portal])) return college;
  if (under(path, SCHOOL_ONLY[portal])) return !college;
  return true;
}

/** The words that change between the two: "class" in a school is "programme" in a college, and so on. */
export function institutionWords(type: InstitutionType | null | undefined) {
  const college = type === "college";
  return {
    institution: college ? "College" : "School",
    head: college ? "Principal / Director" : "Principal",
  };
}
