import type { MetadataRoute } from "next";

/**
 * Crawl rules. Everything public is open; the two things that are not pages
 * for search — the key-gated marketing dashboard and the API surface — are
 * closed. /v2 was the redesign preview; it now 308-redirects to /.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/admin", "/api/", "/site-preview"] }],
    sitemap: "https://skolarbot.com/sitemap.xml",
    host: "https://skolarbot.com",
  };
}
