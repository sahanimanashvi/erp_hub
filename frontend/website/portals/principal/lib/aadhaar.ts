/**
 * "Require Aadhaar at admission" (Principal TEST 2 BUG-007).
 *
 * Aadhaar cannot be compulsory for school admission everywhere in India, so it
 * is each school's setting: Admission Settings saves
 * `admission_settings.require_aadhaar`, ON unless the school turned it off.
 * While it is on, Start Admission and Students > Add Student mark the
 * student's, father's and mother's Aadhaar boxes with a red * and refuse to
 * save without a valid number in each, the message beside the box. The API
 * (erp-service app/aadhaar_rule.py) applies the same rule with the same
 * messages, so the form and the server cannot disagree. Upload Student's sheet
 * is not checked; Bulk Import (Import Students) checks each row at Validate.
 */

import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { customFieldErrors } from "@skolar/ui";

export const REQUIRE_AADHAAR_KEY = "require_aadhaar";

/**
 * The boxes the rule is about, named as the API reports them. Each has a
 * capital letter, so none can be a school's own custom field (lower-case keys).
 */
export type AadhaarField = "studentAadhaar" | "fatherAadhar" | "motherAadhar";
export type AadhaarErrors = Partial<Record<AadhaarField, string>>;

export const AADHAAR_WHO: Record<AadhaarField, string> = {
  studentAadhaar: "Student's",
  fatherAadhar: "Father's",
  motherAadhar: "Mother's",
};

/** Whether a stored admission_settings document requires Aadhaar: on unless it says false. */
export function requiresAadhaar(settings: unknown): boolean {
  return !(settings && typeof settings === "object" && (settings as Record<string, unknown>)[REQUIRE_AADHAAR_KEY] === false);
}

/** The school's setting, read from the same query Start Admission already makes. */
export function useRequireAadhaar(): boolean {
  const q = useQuery({ queryKey: ["setting", "admission_settings"], queryFn: () => api.getSetting("admission_settings") });
  return requiresAadhaar(q.data?.value);
}

/** A typed number without the spaces and hyphens people write it with. */
export function cleanAadhaar(value: string | null | undefined): string {
  return (value ?? "").replace(/[\s-]/g, "");
}

/** What is wrong with one number, or null when it is a valid Aadhaar (12 digits, not starting 0 or 1). */
export function aadhaarProblem(value: string | null | undefined, who: string): string | null {
  const v = cleanAadhaar(value);
  if (!v) return `${who} Aadhaar number is required.`;
  if (!/^[2-9][0-9]{11}$/.test(v)) return `${who} Aadhaar number must be 12 digits and cannot start with 0 or 1.`;
  return null;
}

/** Every Aadhaar problem in a form's three values. */
export function aadhaarErrors(values: Record<AadhaarField, string>, only?: AadhaarField[]): AadhaarErrors {
  const out: AadhaarErrors = {};
  for (const field of only ?? (Object.keys(AADHAAR_WHO) as AadhaarField[])) {
    const msg = aadhaarProblem(values[field], AADHAAR_WHO[field]);
    if (msg) out[field] = msg;
  }
  return out;
}

/** The API's per-field Aadhaar refusals, for the boxes they are about. */
export function aadhaarErrorsFrom(err: unknown): AadhaarErrors {
  const all = customFieldErrors(err);
  const out: AadhaarErrors = {};
  for (const field of Object.keys(AADHAAR_WHO) as AadhaarField[]) if (all[field]) out[field] = all[field];
  return out;
}
