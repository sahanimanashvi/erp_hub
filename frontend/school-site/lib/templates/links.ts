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

/** The published site: a page's path is its address. */
export const sitePath: Href = (path) => (path ? `/${path}` : "/");

/** A preview: stay under the proxy prefix and keep the preview's query. */
export function previewLinks(base: string, query: string): Href {
  return (path) => {
    const target = `${base}/${path}`.replace(/\/+$/, "") || "/";
    return query ? `${target}?${query}` : target;
  };
}
