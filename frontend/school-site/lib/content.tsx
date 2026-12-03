import type { ReactNode } from "react";

/**
 * Reading CMS content, and loading a template's stylesheet.
 *
 * Content arrives as a flat map of dotted keys ("hero.heading", "notices.list"),
 * matching the ``data-cms`` attributes the designer annotated the source HTML
 * with. The backend has already layered the template's demo copy underneath the
 * school's own edits, so a missing key here means the template asked for
 * something its catalogue entry never declared — a bug, not an empty field.
 */

export type Content = Record<string, unknown>;

/**
 * Mark an element as inline-editable.
 *
 * Spread onto the element that already *contains* the value — exactly where the
 * designer put ``data-cms`` on the source HTML — rather than wrapping the text
 * in a new span, which would land inside selectors like `.hero h2 em` and change
 * how the template renders.
 *
 * Outside edit mode these attributes are inert, so templates carry one code path
 * rather than two.
 *
 * ``cms("notices.list", 2, "title")`` addresses one field of one row, which is
 * what lets a repeating block be edited in place without a row editor.
 */
export function cms(key: string, index?: number, field?: string) {
  const path = index === undefined ? key : `${key}.${index}.${field ?? ""}`;
  return { "data-cms-key": path };
}

/** Mark an element whose background image is an editable media field. */
export function cmsImage(key: string, current?: string) {
  return { "data-cms-image": key, "data-cms-image-value": current || "" };
}

/** A string field. */
export function s(content: Content, key: string, fallback = ""): string {
  const v = content[key];
  return typeof v === "string" && v.trim() ? v : fallback;
}

const NAME_FILLER = new Set(["the", "of", "and", "&", "school", "public", "senior", "secondary", "high", "higher", "academy", "international", "convent", "vidyalaya", "college"]);

/**
 * Two letters for a crest or logo tile, from the school's name the way the
 * server takes them (site.py initials_of): "Future Point Academy" is FP, not
 * the first two letters of the first word (Principal BUG-136, BUG-147).
 */
export function initials(name: string): string {
  const words = name.replace(/\./g, " ").split(/\s+/).filter((w) => /^\p{L}/u.test(w));
  const main = words.filter((w) => !NAME_FILLER.has(w.toLowerCase()));
  const use = main.length ? main : words;
  return (use.length >= 2 ? use[0]![0]! + use[1]![0]! : (use[0] ?? "").slice(0, 2)).toUpperCase();
}

/** A repeating group ("notices.list", "block.stats"). */
export function list(content: Content, key: string): Record<string, string>[] {
  const v = content[key];
  if (!Array.isArray(v)) return [];
  return v.filter((r): r is Record<string, string> => !!r && typeof r === "object");
}

/** A fixed-column table ("block.fee_table"). */
export function rows(content: Content, key: string): string[][] {
  const v = content[key];
  if (!Array.isArray(v)) return [];
  return v.filter(Array.isArray).map((r) => r.map((c) => String(c ?? "")));
}

/** Split a "one per line" textarea into its lines. */
export function lines(content: Content, key: string): string[] {
  return s(content, key)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

/**
 * Render *emphasis* markers as the template's accent emphasis.
 *
 * The source headings carry an `<em>` around the phrase that takes the accent
 * colour ("the *slow work* of teaching"). Exposing that to a principal as raw
 * HTML would be a scripting hole in a public page, so the CMS field takes
 * asterisks and only ever produces `<em>` — no other markup survives.
 */
export function emphasise(text: string): ReactNode[] {
  return text.split(/(\*[^*]+\*)/g).map((part, i) =>
    part.startsWith("*") && part.endsWith("*") && part.length > 2 ? (
      <em key={i}>{part.slice(1, -1)}</em>
    ) : (
      <span key={i}>{part}</span>
    ),
  );
}

/** Text with newlines preserved as line breaks. */
export function multiline(text: string): ReactNode[] {
  return text.split("\n").map((l, i) => (
    <span key={i}>
      {i > 0 && <br />}
      {l}
    </span>
  ));
}
