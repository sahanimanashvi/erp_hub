/**
 * How an enquiry source is spelled for people, and how it is stored.
 *
 * Here rather than on each page because the picker that WRITES a source needs
 * the same words the lists that READ one show. Without that the Enquiry form
 * offered "walk_in" and "qa_tab_insta" — the storage spelling — while the
 * pipeline beside it said "Walk-in", so the same five sources read as two
 * different sets of names depending on which page you were on.
 */
export const SOURCE_LABEL: Record<string, string> = {
  website: "Website",
  walk_in: "Walk-in",
  referral: "Referral",
  campaign: "Campaign",
  other: "Other",
};

/** A school-defined source reads as its slug, spaced and capitalised. */
export function sourceLabel(slug: string): string {
  const known = SOURCE_LABEL[slug];
  if (known) return known;
  const t = slug.replace(/_/g, " ").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

/**
 * "Walk In" → "walk_in", capped at 16 — the slug Add Enquiry Source stores and
 * the one the API's `source` pattern accepts.
 */
export function sourceSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 16);
}

/**
 * The student categories Student Admission offers. Here so the Fee Estimator
 * offers the same words the admission form stores, rather than its own list.
 */
export const STUDENT_CATEGORIES = ["General", "OBC", "SC", "ST", "EWS"];
