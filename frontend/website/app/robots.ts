import type { MetadataRoute } from "next";

/**
 * Nothing here is for search engines: every address is a school's sign-in and
 * its private portals, or the platform's console. The public website, with its
 * own robots and sitemap, is a separate project.
 */
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: "*", disallow: "/" }] };
}
