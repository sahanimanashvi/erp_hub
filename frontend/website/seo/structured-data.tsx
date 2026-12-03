/**
 * JSON-LD generators for Skolar Bot feature pages.
 *
 * Next.js App Router. These are server components — they render a plain
 * <script type="application/ld+json"> into the RSC payload. Do not add "use client".
 *
 * The site-wide Organization + WebSite live in the root layout (with the stable
 * ids `/#organization` and `/#website`); the product-level SoftwareApplication
 * (`/#software`) lives on the homepage only. Everything below is PER PAGE.
 */

import type { Faq } from "./faqs";

export const SITE_URL = "https://skolarbot.com";

/* ------------------------------------------------------------------ */
/* Helper                                                              */
/* ------------------------------------------------------------------ */

export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      // JSON.stringify escapes nothing dangerous here because `data` is built
      // from our own typed objects, but we still close off the </script> vector.
      dangerouslySetInnerHTML={{
        __html: JSON.stringify(data).replace(/</g, "\\u003c"),
      }}
    />
  );
}

/* ------------------------------------------------------------------ */
/* BreadcrumbList                                                      */
/* ------------------------------------------------------------------ */

export type Crumb = { name: string; path?: string };

/**
 * Renders BreadcrumbList matching the VISIBLE breadcrumb on the page.
 * The last crumb intentionally has no `item` — that is correct per Google's spec
 * for the current page.
 *
 * Every crumb with a `path` must return HTTP 200 — /features is the hub page
 * at app/features/page.tsx.
 */
export function BreadcrumbJsonLd({ crumbs }: { crumbs: Crumb[] }) {
  return (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: crumbs.map((c, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: c.name,
          ...(c.path ? { item: `${SITE_URL}${c.path}` } : {}),
        })),
      }}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Per-feature SoftwareApplication                                     */
/* ------------------------------------------------------------------ */

export type FeatureSchemaInput = {
  /** e.g. "School LMS Software" — the page's real subject, not just "LMS" */
  name: string;
  /** One or two sentences. Reuse the meta description. */
  description: string;
  /** e.g. "/features/lms" */
  path: string;
  /** The bullet capabilities already rendered on the page. */
  featureList?: string[];
};

/**
 * A per-page SoftwareApplication that is actually ABOUT this feature, declared
 * as part of the wider Skolar Bot product rather than a duplicate of it.
 *
 * `isPartOf` is what stops Google reading 55 pages as 55 competing products.
 */
export function FeatureSoftwareJsonLd({ name, description, path, featureList }: FeatureSchemaInput) {
  return (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}${path}#software`,
        name,
        description,
        url: `${SITE_URL}${path}`,
        applicationCategory: "BusinessApplication",
        applicationSubCategory: "School Management Software",
        operatingSystem: "Web, Android",
        ...(featureList?.length ? { featureList } : {}),
        // A bare @id is a pointer to the product declared on the homepage.
        // Spelling the node out here (with @type and name) made Google read
        // it as a second, incomplete SoftwareApplication on every page.
        isPartOf: { "@id": `${SITE_URL}/#software` },
        publisher: { "@id": `${SITE_URL}/#organization` },
        // NOTE: `offers` is deliberately omitted here. The real AggregateOffer
        // (from lib/pricing.ts) sits on the homepage product node this page
        // points at via isPartOf; repeating it per feature would be noise.
      }}
    />
  );
}

/* ------------------------------------------------------------------ */
/* FAQPage                                                             */
/* ------------------------------------------------------------------ */

/**
 * FAQPage markup.
 *
 * Google no longer shows FAQ rich results for commercial sites, so this will
 * not produce the expandable Q&A block. It is still worth emitting because it
 * is cheap, it is consumed by other engines and by AI answer systems, and the
 * VISIBLE FAQ content it describes is what actually helps.
 *
 * Only render this when the same Q&As are visible on the page.
 */
export function FaqJsonLd({ faqs, path }: { faqs: Faq[]; path: string }) {
  if (!faqs?.length) return null;
  return (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@type": "FAQPage",
        "@id": `${SITE_URL}${path}#faq`,
        mainEntity: faqs.map((f) => ({
          "@type": "Question",
          name: f.q,
          acceptedAnswer: { "@type": "Answer", text: f.a },
        })),
      }}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Convenience wrapper                                                 */
/* ------------------------------------------------------------------ */

export type FeaturePageSchemaProps = FeatureSchemaInput & {
  /**
   * Human-readable category, e.g. "Flagship & AI". Only pass it once category
   * hub pages exist: an intermediate crumb needs a URL, and today it has none.
   */
  category?: string;
  faqs?: Faq[];
};

/** Drop this once into a feature page and it emits all three blocks. */
export function FeaturePageSchema({ name, description, path, featureList, category, faqs }: FeaturePageSchemaProps) {
  const crumbs: Crumb[] = [
    { name: "Home", path: "/" },
    { name: "Features", path: "/features" },
    ...(category ? [{ name: category }] : []),
    { name },
  ];

  return (
    <>
      <BreadcrumbJsonLd crumbs={crumbs} />
      <FeatureSoftwareJsonLd name={name} description={description} path={path} featureList={featureList} />
      {faqs?.length ? <FaqJsonLd faqs={faqs} path={path} /> : null}
    </>
  );
}
