import { escapeAttr, styleText } from "@/lib/escape";
import type { Page, Site } from "@/lib/site";

/**
 * A page the assistant wrote, served as written.
 *
 * The block catalogue could only build what it had blocks for, and a real
 * school site is full of shapes no catalogue contains — a fee table with merged
 * headers, a bilingual masthead, a results ticker, an alumni wall. So a page is
 * now a written document, and this renders it.
 *
 * **What a page stores is body markup, not a whole file.** No `<html>`, no
 * `<head>`, no `<body>`. That is deliberate: those tags are boilerplate the
 * author does not care about, while owning them would mean bypassing Next's
 * document entirely and giving up `generateMetadata`, the preview bar and one
 * rendering path for every mode. Everything an author actually wants control of
 * — every element, every rule, every script — is theirs.
 *
 * **The CSS and JS are site-wide, the markup is per page.** Twelve pages that
 * each carried their own copy of the stylesheet would drift apart within a week
 * of edits, and restyling would mean rewriting all twelve. One stylesheet
 * means the site looks like a site, and a restyle is a single change.
 *
 * **On `dangerouslySetInnerHTML`.** This is the school's own website: the
 * markup is authored by our agent, from the school's own previous site, for
 * that school's own subdomain, and only a principal who can already edit the
 * site can cause any of it to be written. It is exactly as privileged as the
 * site it is. Because this is server-rendered rather than injected on the
 * client, inline `<script>` inside the markup does run — that is what makes
 * "write the JavaScript too" true rather than a half-promise.
 */
/**
 * Keep a page's own links working when it is being viewed through a proxy.
 *
 * The editor frames this app at `app.skolarbot.com/site-canvas/...`, and the
 * "open in a new tab" preview at `/site-preview/...`. A page written with the
 * ordinary root-relative links a website has — `<a href="/about">` — then
 * resolves them against the PORTAL's origin, so clicking About inside the
 * editor loaded the Skolar portal into the canvas. On the school's real
 * subdomain the same markup is already correct, which is why this is a viewing
 * concern and not something the page should be written around.
 *
 * So the links are rewritten at the moment they are served under a prefix, and
 * the preview's own query is carried along — a preview link that dropped the
 * token would land on the published site, or on nothing.
 *
 * `/api/...` is left alone: both origins proxy it to the gateway, which is what
 * makes one image URL work from either.
 *
 * What this adds to the markup is escaped as an attribute value. `base` is
 * already one of three fixed prefixes (`previewBase`) and `query` is
 * URL-encoded, so neither should be able to hold a quote — but both come from
 * the address bar and the result is written into the page unescaped, so the
 * escaping does not lean on that. The page's own `path` and `hash` are left as
 * they are: they were already inside this attribute.
 */
function reproxy(html: string, base: string, query: string): string {
  if (!base) return html;
  return html.replace(
    /(<a\b[^>]*?\shref=)(["'])\/(?!\/|api\/)([^"']*)\2/gi,
    (_m, head: string, q: string, rest: string) => {
      const [path, hash = ""] = rest.split("#");
      const sep = path?.includes("?") ? "&" : "?";
      const tail = query ? escapeAttr(`${sep}${query}`) : "";
      return `${head}${q}${escapeAttr(base)}/${path ?? ""}${tail}${hash ? `#${hash}` : ""}${q}`;
    },
  );
}

export function CustomPage({
  site,
  page,
  base = "",
  query = "",
}: {
  site: Site;
  page: Page;
  /** Proxy prefix this page is being served under, e.g. "/site-canvas". */
  base?: string;
  /** The preview query to carry onto internal links. */
  query?: string;
}) {
  const html = reproxy(page.html ?? "", base, query);
  return (
    <>
      {/* Before the markup, so the first paint is already styled. Tailwind's
          preflight has run underneath this, so the stylesheet is expected to
          set its own type scale rather than inherit browser defaults. */}
      {/* styleText: the stylesheet must not be able to end its own <style>
          and carry on as markup (lib/escape.ts). */}
      {site.custom_css ? (
        <style dangerouslySetInnerHTML={{ __html: styleText(site.custom_css) }} />
      ) : null}

      <div dangerouslySetInnerHTML={{ __html: html }} />

      {/* After the markup, so anything it looks for already exists — a script
          that runs before its own nav is in the DOM finds nothing and does
          nothing, silently. */}
      {site.custom_js ? (
        <script dangerouslySetInnerHTML={{ __html: site.custom_js }} />
      ) : null}
    </>
  );
}
