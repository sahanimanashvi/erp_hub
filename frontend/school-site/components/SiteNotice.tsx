import { styleText } from "@/lib/escape";
import type { Site } from "@/lib/site";

/**
 * What an authored site shows instead of a page.
 *
 * There are exactly two reasons a written site has no document to serve: the
 * address does not belong to any page, or the page exists but the assistant has
 * not written it yet. Both used to render `resolveTemplate(site.template_key)`
 * — a stock React marketing template, filled in with the catalogue's demo copy.
 *
 * That was the bug behind "it keeps showing a stale template". A school's own
 * site would be on screen, a nav link would point at a page that had never been
 * created, and the click would replace their website with a different design
 * carrying a different school's words. During a build the same thing flickered
 * past every time a page was created a moment before it was written.
 *
 * The template fallback is still right for a site made of blocks — there, the
 * template IS the design and an empty page legitimately falls back to it. It is
 * never right for a site of written documents, so the two are told apart by
 * `site.authored` and this is what the authored half gets.
 *
 * It renders inside the school's own stylesheet and lists the pages that really
 * exist, so a visitor who lands on a dead link is still on their school's site
 * and one click from somewhere real.
 */
export function SiteNotice({
  site,
  kind,
  path,
  base = "",
  query = "",
}: {
  site: Site;
  /** "missing": no such page. "unwritten": the page exists, empty so far. */
  kind: "missing" | "unwritten";
  path: string;
  /** Proxy prefix this is being served under, e.g. "/site-canvas". */
  base?: string;
  /** The preview query to carry onto the links out of here. */
  query?: string;
}) {
  const link = (to: string) => {
    const target = `${base}/${to}`.replace(/\/+$/, "") || "/";
    return query ? `${target}${target.includes("?") ? "&" : "?"}${query}` : target;
  };

  const heading =
    kind === "unwritten" ? "This page is still being written" : "Page not found";
  const body =
    kind === "unwritten"
      ? "The assistant has created this page but has not written it yet. It will appear here as soon as it does."
      : `There is no page at /${path} on this website.`;

  return (
    <>
      {/* The school's own stylesheet, so this is their site rather than ours.
          styleText: it must not be able to end its <style> and carry on as
          markup (lib/escape.ts). */}
      {site.custom_css ? (
        <style dangerouslySetInnerHTML={{ __html: styleText(site.custom_css) }} />
      ) : null}

      {/* Self-contained styling: the school's stylesheet knows nothing about
          this component, so it cannot be relied on to lay it out. Scoped under
          one class so it cannot leak into the site's own rules either. */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
.skolar-notice{min-height:70vh;display:flex;align-items:center;justify-content:center;padding:3rem 1.25rem;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#0f172a}
.skolar-notice__card{max-width:34rem;width:100%;text-align:center}
.skolar-notice__school{font-size:.8125rem;letter-spacing:.08em;text-transform:uppercase;color:#64748b;margin:0 0 .75rem}
.skolar-notice__title{font-size:1.75rem;line-height:1.25;margin:0 0 .5rem;font-weight:700}
.skolar-notice__body{margin:0 0 1.75rem;color:#475569;line-height:1.6}
.skolar-notice__links{display:flex;flex-wrap:wrap;gap:.5rem;justify-content:center;list-style:none;margin:0;padding:0}
.skolar-notice__links a{display:inline-block;padding:.5rem .875rem;border:1px solid #cbd5e1;border-radius:.5rem;text-decoration:none;color:#0f172a;font-size:.875rem}
.skolar-notice__links a:hover{background:#f1f5f9}
.skolar-notice__links a:focus-visible{outline:2px solid #2563eb;outline-offset:2px}
@media (prefers-color-scheme:dark){
.skolar-notice{color:#e2e8f0}
.skolar-notice__title{color:#f8fafc}
.skolar-notice__body{color:#94a3b8}
.skolar-notice__links a{border-color:#334155;color:#e2e8f0}
.skolar-notice__links a:hover{background:#1e293b}
}`,
        }}
      />

      <div className="skolar-notice">
        <div className="skolar-notice__card">
          <p className="skolar-notice__school">{site.school_name}</p>
          <h1 className="skolar-notice__title">{heading}</h1>
          <p className="skolar-notice__body">{body}</p>
          <ul className="skolar-notice__links">
            <li>
              <a href={link("")}>Home</a>
            </li>
            {/* The home page is in the nav when the school shows it in the
                menu; the fixed Home link above already covers it. */}
            {site.nav.filter((item) => item.path).map((item) => (
              <li key={item.path}>
                <a href={link(item.path)}>{item.label}</a>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}
