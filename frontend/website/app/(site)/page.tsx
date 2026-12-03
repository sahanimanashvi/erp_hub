import type { Metadata } from "next";
import { JsonLd, SITE_URL } from "@/seo/structured-data";
import { modules } from "@/lib/site";
import { HomePage } from "@/components/site/HomePage";

// The homepage is the canonical home — utm-tagged and hash variants all
// resolve here rather than counting as separate pages.
export const metadata: Metadata = { alternates: { canonical: "/" } };

// The product, declared once, here. Feature pages point at this id with
// isPartOf.
//
// No `offers`: its url was /pricing, which is gone. The rates are shown in the
// homepage's pricing section.

const PRODUCT_LD = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  "@id": `${SITE_URL}/#software`,
  name: "Skolar Bot",
  url: SITE_URL,
  applicationCategory: "BusinessApplication",
  applicationSubCategory: "School Management Software",
  operatingSystem: "Web, Android",
  description: `AI-powered school management platform with ${modules.length}+ modules — admissions, fees, attendance, exams, timetable, transport, communication, HR and reports — plus an AI Tutor and LMS, for principals, teachers, students and parents.`,
  publisher: { "@id": `${SITE_URL}/#organization` },
};

/**
 * The homepage is the "Skolar UI" design (components/site/HomePage), promoted
 * from its /v2 preview on 2026-09-17. /v2 now 308-redirects here.
 *
 * This file stays a server component so the canonical and the product JSON-LD
 * are in the HTML; the page itself is the client component below. The previous
 * homepage's sections remain on disk in components/sections/.
 */
export default function Page() {
  return (
    <>
      <JsonLd data={PRODUCT_LD} />
      {/* React hoists this into <head>: the hero photo starts downloading
          before the JS bundle that renders the <img> has even been parsed. */}
      <link
        rel="preload"
        as="image"
        href="/hero-girl-960.webp"
        imageSrcSet="/hero-girl-640.webp 640w, /hero-girl-960.webp 960w, /hero-girl-1465.webp 1465w"
        imageSizes="(max-width: 1024px) 100vw, 860px"
        fetchPriority="high"
      />
      <HomePage />
    </>
  );
}
