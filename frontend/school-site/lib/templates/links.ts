/**
 * Where a template's own links (the nav, the footer's quick links) point.
 *
 * On the school's subdomain a page's path is its address. A preview is served
 * through a proxy instead — `/site-preview/…` in the template gallery's frame —
 * and a bare `/about-us` there resolves against the portal, so clicking a nav
 * link inside the preview loaded the portal's own 404 (WEBS-021). Written pages
 * get the same treatment in CustomPage's `reproxy`; this is its counterpart for
 * the templates, which draw their links from the nav rather than from markup.
 */
export type Href = (path: string) => string;

/**
 * The proxy prefixes a preview can really be served under: none (the school's
 * own address), the editor's canvas, and the read-only preview.
 */
const PREVIEW_BASES: readonly string[] = ["", "/site-canvas", "/site-preview"];

/**
 * `?base=` as a prefix links may be built on, or "" when it is anything else.
 *
 * It comes from the query string, so anyone can write it into a link, and it
 * ends up inside every rewritten `href` of a written page (CustomPage's
 * `reproxy`) and in the templates' nav. Free text there was markup injection on
 * the school's own address, which is also its portal's origin:
 * `?base="><script>…` ran with the principal's session. Only the three values
 * the portal itself sends are honoured.
 */
export function previewBase(raw: unknown): string {
  return typeof raw === "string" && PREVIEW_BASES.includes(raw) ? raw : "";
}

/** The published site: a page's path is its address. */
export const sitePath: Href = (path) => (path ? `/${path}` : "/");

/** A preview: stay under the proxy prefix and keep the preview's query. */
export function previewLinks(base: string, query: string): Href {
  return (path) => {
    const target = `${base}/${path}`.replace(/\/+$/, "") || "/";
    return query ? `${target}?${query}` : target;
  };
}
