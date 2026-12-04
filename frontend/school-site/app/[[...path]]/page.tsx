import type { Metadata } from "next";
import { ComingSoon } from "@/components/ComingSoon";
import { NotASchool } from "@/components/NotASchool";
import { Canvas } from "@/components/Canvas";
import { CustomPage } from "@/components/CustomPage";
import { SiteNotice } from "@/components/SiteNotice";
import { type Section } from "@/lib/sections";
import { PreviewBar } from "@/components/PreviewBar";
import { PreviewExpired } from "@/components/PreviewExpired";
import {
  getPage,
  getPreviewPage,
  getPreviewSiteResult,
  getSchool,
  getSite,
  resolveSlug,
  text,
} from "@/lib/site";
import { resolveTemplate } from "@/lib/templates";
import { previewBase, previewLinks } from "@/lib/templates/links";

/**
 * Every public URL on every school site lands here.
 *
 * One optional catch-all serves "/" and "/about" and "/about/vision-mission"
 * alike, because the depth of a school's page tree is content, not routing. The
 * reserved-slug guard in the CMS is what keeps a page from claiming a path this
 * app already owns (/api, /_next, …) — a static route would beat this dynamic
 * one, so such a page would save fine and then silently never render.
 */

type Props = {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<{
    school?: string;
    /** Signed, short-lived, one school. Switches every read to the draft. */
    preview?: string;
    /** Render as this template without saving the choice (gallery preview). */
    template?: string;
    /** Hide the preview banner — the gallery renders inside a small frame. */
    bare?: string;
    /**
     * The proxy prefix this app is being served under ("/site-canvas",
     * "/site-preview"). Passed by whoever framed it, because only they know it:
     * the rewrite is transparent from in here. Internal links are rewritten
     * onto it so a page's own nav does not escape to the framing origin.
     * Read only through `previewBase`: anyone can write it into a link.
     */
    base?: string;
    /**
     * "1" turns the page into the editor canvas — inline editing and block
     * drag-and-drop at once. Portal-framed only: the canvas is driven through
     * `window.__skolarCanvas`, which only a same-origin parent can reach, and
     * this app cannot save anything either way.
     */
    canvas?: string;
  }>;
};

/** Turn theme hex ("#1d4ed8") into the "R G B" triple the CSS variables want. */
function rgb(hex: string, fallback: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m?.[1]) return fallback;
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const sp = await searchParams;
  // A preview is an unpublished draft, so it must never be indexed however it is
  // reached — the noindex here is the only thing standing between a leaked
  // preview link and a search engine caching content the school hasn't approved.
  if (sp.preview) {
    return { title: "Preview", robots: { index: false, follow: false } };
  }
  const slug = await resolveSlug(sp.school);
  if (!slug) return { title: "School Website" };
  const site = await getSite(slug);
  if (!site) return { title: "Coming soon", robots: { index: false, follow: false } };

  const path = ((await params).path ?? []).join("/");
  const page = await getPage(slug, path);
  const title = page ? `${page.title} — ${site.school_name}` : site.school_name;
  return {
    title,
    description: text(page?.seo, "description", text(site.content, "tagline")),
    // A published school site is meant to be found; that is most of the point.
    // What must not be found is a page with nothing on it — a miss, or a page
    // the assistant created and has not written. Both render a notice inside
    // the school's chrome rather than a bare 404, and without this that soft
    // 404 would be indexed as though it were real content.
    robots:
      page && !(site.authored && !page.html)
        ? { index: true, follow: true }
        : { index: false, follow: true },
  };
}

export default async function SitePage({ params, searchParams }: Props) {
  const sp = await searchParams;
  const path = ((await params).path ?? []).join("/");

  // ---- Preview: the draft, for the principal, before it is public ----------
  if (sp.preview) {
    // Only the prefixes the portal itself sends; anything else from the query
    // string would be written into the page's links (see previewBase).
    const base = previewBase(sp.base);
    // The school whose address this is. A preview runs the draft's own markup
    // and script, and a school's address is also its portal's origin, where its
    // members' sign-in tokens are kept — so a draft may only ever render on its
    // own school's address. The backend refuses a token for any other school
    // (site.py, _check_preview_address); without this, a link carrying school
    // A's token opened at school B's address ran A's draft on B's origin.
    const address = await resolveSlug(sp.school);
    const { site, reason } = await getPreviewSiteResult(sp.preview, sp.template, address);
    if (!site) {
      return <PreviewExpired reason={reason} />;
    }
    // Null means no such page; a row with no `html` means one that exists but
    // has not been written yet. They are different things and the principal
    // needs them told apart, so they are kept apart rather than collapsed into
    // one empty-page placeholder the way they used to be.
    const found = await getPreviewPage(sp.preview, path, address);
    const carry = new URLSearchParams({ preview: sp.preview });
    if (sp.canvas === "1") carry.set("canvas", "1");
    if (sp.bare) carry.set("bare", sp.bare);
    if (base) carry.set("base", base);
    // The gallery previews a template the school has not chosen; a link
    // followed inside that preview must stay in it, not fall back to the saved one.
    if (sp.template) carry.set("template", sp.template);

    // A written page is the page. It renders identically in preview, in the
    // editor's canvas and on the public site — one path, so what the principal
    // approves is what a parent gets. The canvas is a preview now rather than a
    // drop target: pages are edited by asking the assistant, not by dragging.
    if (found?.html) {
      return (
        <ThemeScope site={site}>
          <CustomPage
            site={site}
            page={found}
            base={base}
            query={carry.toString()}
          />
          {!sp.bare && sp.canvas !== "1" && <PreviewBar template={site.template_key} />}
        </ThemeScope>
      );
    }

    // Authored sites never fall through to a template. This is the fix for the
    // preview flickering between the school's real site and a stock design:
    // during a build, every page is created empty a moment before it is
    // written, and the editor follows the assistant onto it.
    if (site.authored) {
      return (
        <ThemeScope site={site}>
          <SiteNotice
            site={site}
            kind={found ? "unwritten" : "missing"}
            path={path}
            base={base}
            query={carry.toString()}
          />
          {!sp.bare && sp.canvas !== "1" && <PreviewBar template={site.template_key} />}
        </ThemeScope>
      );
    }

    const page = found ?? {
      title: site.school_name,
      path,
      content: {},
      html: null,
      sections: [],
      seo: {},
    };
    const Template = resolveTemplate(site.template_key);
    const href = previewLinks(base, carry.toString());
    // The editor canvas replaces the page's own section list with one held in
    // client state, so a dropped block appears immediately — no save and no
    // reload between the drop and seeing it. The template still renders its own
    // chrome around it, and every region the template annotated stays editable,
    // so text and layout are the same screen rather than two modes.
    if (sp.canvas === "1") {
      // The hero is hoisted here exactly as it is for a visitor, so the editor
      // and the published page run one rendering path rather than two. It is the
      // only way `layout: "banner"` can be honest: that layout *means* "the
      // template's own band", and only the template can draw it.
      //
      // The cost is that the hero is outside the live canvas, so a change to it
      // needs a frame reload rather than a re-render. The editor does that. Hero
      // edits are rare and structural; showing the wrong banner would not be.
      const { hero: canvasHero, rest: canvasRest } = splitHero(page.sections);
      return (
        <ThemeScope site={site}>
          <Template
            site={site}
            page={{ ...page, sections: [] }}
            nav={site.nav}
            hero={canvasHero}
            href={href}
            slot={<Canvas initial={canvasRest} />}
          />
        </ThemeScope>
      );
    }

    const { hero, rest } = splitHero(page.sections);
    return (
      <ThemeScope site={site}>
        <Template
          site={site}
          page={{ ...page, sections: rest }}
          nav={site.nav}
          hero={hero}
          href={href}
        />
        {!sp.bare && <PreviewBar template={site.template_key} />}
      </ThemeScope>
    );
  }

  const slug = await resolveSlug(sp.school);
  if (!slug) return <NotASchool />;

  const site = await getSite(slug);
  if (!site) {
    // No published site. Distinguish a real school that has not built one yet
    // from a wrong address — the first gets the coming-soon card, the second an
    // honest "no site here". Same 404 from getSite, two different visitors.
    const school = await getSchool(slug);
    return school ? <ComingSoon schoolName={school.name} /> : <NotASchool />;
  }

  // The school's site exists but this path may not. Render the miss inside their
  // own chrome — with the nav intact — so the visitor can navigate on instead of
  // dead-ending on a bare 404.
  const found = await getPage(slug, path);

  if (found?.html) {
    return (
      <ThemeScope site={site}>
        <CustomPage site={site} page={found} />
      </ThemeScope>
    );
  }

  // On an authored site a page with no published document is, to a visitor,
  // simply not there — "still being written" is an editing state and none of
  // their business. Either way it must not become a stock template.
  if (site.authored) {
    return (
      <ThemeScope site={site}>
        <SiteNotice site={site} kind="missing" path={path} />
      </ThemeScope>
    );
  }

  const page = found ?? {
    title: "Page not found",
    path,
    content: { body: "The page you were looking for isn't here." },
    html: null,
    sections: [],
    seo: {},
  };
  const Template = resolveTemplate(site.template_key);
  const { hero, rest } = splitHero(page.sections);
  return (
    <ThemeScope site={site}>
      <Template site={site} page={{ ...page, sections: rest }} nav={site.nav} hero={hero} />
    </ThemeScope>
  );
}

/**
 * Lift a page's `hero` block out of its section list.
 *
 * A hero block *replaces* the template's own banner rather than stacking under
 * it, so it cannot render from the body slot where the rest of the blocks live.
 * The backend already guarantees at most one and pins it first (see
 * ``_clean_sections``); this stays defensive anyway, because a page written by
 * an older build can still be read by this one.
 */
function splitHero(sections: Section[] | undefined) {
  const all = sections ?? [];
  const i = all.findIndex((b) => b.type === "hero" && b.visible !== false);
  if (i < 0) return { hero: null, rest: all };
  // The block itself, not a rendered node: the template decides how to draw it,
  // because "banner" means *its own* design. See lib/templates/hero.tsx.
  return { hero: all[i]!, rest: all.filter((_, n) => n !== i) };
}

/**
 * Injects the school's palette as CSS custom properties.
 *
 * Tailwind classes in the templates read var(--site-accent) etc., so the colours
 * are a runtime value rather than a build-time one — which is what lets one
 * built app serve every school in its own colours.
 */
function ThemeScope({
  site,
  children,
}: {
  site: Awaited<ReturnType<typeof getSite>> & object;
  children: React.ReactNode;
}) {
  const theme = (site.theme ?? {}) as Record<string, unknown>;
  const style = {
    "--site-accent": rgb(text(theme, "accent"), "29 78 216"),
    "--site-ink": rgb(text(theme, "ink"), "15 23 42"),
    "--site-surface": rgb(text(theme, "surface"), "248 250 252"),
  } as React.CSSProperties;
  return <div style={style}>{children}</div>;
}
