/**
 * Opening a file someone uploaded, on the portal's own origin.
 *
 * A `blob:` URL has the origin of the page that made it, so a blob opened in a
 * tab or put in a frame runs as the portal — with the sign-in tokens in
 * localStorage within reach. Its type is what decides whether it is shown as a
 * picture or run as a page: an uploaded `text/html`, or an SVG (a document that
 * can carry <script>), opened that way is the uploader's code in the viewer's
 * session. A teacher could take over the principal's session with a "PDF" whose
 * type said text/html.
 *
 * The server now decides a study file's type from its name and bytes
 * (erp-service course_materials.material_type); this is the second line: a blob
 * is opened or framed only as one of the types below, and anything else is
 * downloaded instead. Pure functions, no DOM.
 */

/** What a browser shows as a document or picture and never runs. */
const INLINE_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]);

/** The type to open or frame a file as, or null: offer it as a download. */
export function inlineType(mime: string | null | undefined): string | null {
  const t = (mime ?? "").split(";")[0]!.trim().toLowerCase();
  return INLINE_TYPES.has(t) ? t : null;
}

/**
 * A saved link (`text/uri-list`) as an http(s) address to open, or null.
 *
 * Its text is whatever the uploader wrote, and `window.open("javascript:…")`
 * runs on the opening page. The first line that is not a comment is the link
 * (RFC 2483); a scheme-less one ("youtube.com/watch?v=…", which the form
 * accepts) is read as https.
 */
export function webLink(uriList: string): string | null {
  const line = uriList.split(/\r?\n/).map((s) => s.trim()).find((s) => s && !s.startsWith("#"));
  if (!line) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(line) ? line : `https://${line}`;
  try {
    const url = new URL(withScheme);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}
