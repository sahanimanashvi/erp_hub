import { Hero } from "@/lib/sections/Hero";
import type { Section } from "@/lib/sections";
import { cms, cmsImage, s } from "@/lib/content";
import type { Page } from "@/lib/site";

/**
 * How a template draws the page's banner.
 *
 * The banner used to be the template's own: fixed markup fed by site-wide
 * ``hero.*`` content, rendered whether the page wanted one or not. It is a block
 * on the page now, which is what makes it selectable, removable and per-page —
 * but the six templates' banners are six deliberately different designs, and
 * collapsing them into one generic bar would have thrown that away to fix a
 * data-model problem.
 *
 * So the block carries the content and a ``layout``, and the template still owns
 * the drawing:
 *
 *   layout "banner"   the template's own design, from the block's content
 *   otherwise         the shared carousel/split renderer
 *   no hero block     the template's own design, showing the page's title
 *
 * A template therefore has exactly one decision to make — `node ?? my own band`
 * — and reads `c` for the words. Adding a layout is a new case here and a new
 * renderer; it is not six template edits.
 */
export type HeroBlock = Section | null | undefined;

export function heroView(hero: HeroBlock) {
  const layout = hero ? s(hero.content, "layout", "banner") : "banner";
  const custom = !!hero && layout !== "banner";
  const has = !!hero && !custom;
  return {
    /** Render this *instead of* the template's own band, when set. */
    node: custom ? <Hero sec={hero!} /> : null,
    /** False when the page has no hero block — draw the page title instead. */
    has,
    /** The banner's words. Always an object, so `s()` needs no guarding. */
    c: (has ? hero!.content : {}) as Record<string, unknown>,
    // Attribute spreads rather than a key builder. With no hero block there is
    // no id, and a builder would happily emit "sections..heading" — a region the
    // editor would treat as editable and then write nowhere. These return an
    // empty object instead, so the band simply is not annotated.
    /** Mark one of the banner's text fields inline-editable. */
    hcms: (field: string) => (has ? cms(`sections.${hero!.id}.${field}`) : {}),
    /** Mark one of the banner's images replaceable. */
    hcmsImage: (field: string, current: string) =>
      has ? cmsImage(`sections.${hero!.id}.${field}`, current) : {},
  };
}

/** The banner's photograph — its first slide, whatever the layout.
 *  Named `heroPhoto`, not `heroImage`: Heritage has a local `heroImage` that
 *  turns a url into CSS, and it wraps this one. */
export function heroPhoto(c: Record<string, unknown>): string {
  const slides = Array.isArray(c.slides) ? (c.slides as Record<string, unknown>[]) : [];
  const first = slides[0];
  return typeof first?.image === "string" ? first.image : "";
}

/**
 * The page's own words, as the Pages editor saves them.
 *
 * The editor writes Heading and Sub-heading to ``content.hero`` and Body text to
 * ``content.body``. The templates used to draw the page title and read a
 * top-level ``sub`` nobody writes, so a home page saved with "Welcome to …"
 * showed "Home" and nothing else (WEBS-016). The title stays the fallback, and
 * a top-level ``sub`` is still read for pages saved before ``content.hero``.
 */
export function pageWords(page: Page): { heading: string; sub: string; body: string } {
  const content = page.content ?? {};
  const hero = (content.hero && typeof content.hero === "object" ? content.hero : {}) as Record<string, unknown>;
  return {
    heading: s(hero, "heading", page.title),
    sub: s(hero, "sub", s(content, "sub")),
    body: s(content, "body"),
  };
}
