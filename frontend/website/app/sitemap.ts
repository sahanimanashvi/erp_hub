import { SHOW_PRICES } from "@/lib/pricing";
import type { MetadataRoute } from "next";
import { allFeatureSlugs } from "@/lib/features";
import { allProductSlugs } from "@/lib/products-v3";
import { blogPosts } from "@/lib/blog";

/**
 * Every public page, so search engines do not have to discover them by
 * following links. Feature pages come from the same list that pre-renders
 * them, so a new module is in the sitemap the day it is added.
 *
 * Not listed: /v2 (308 to /), /admin (key-gated), /login (a redirect),
 * and the demo hub's portals (other hosts).
 */
const BASE = "https://skolarbot.com";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const pages: MetadataRoute.Sitemap = [
    { url: `${BASE}/`, lastModified: now, changeFrequency: "weekly", priority: 1 },
    { url: `${BASE}/features`, lastModified: now, changeFrequency: "weekly", priority: 0.9 },
    ...(SHOW_PRICES ? [{ url: `${BASE}/pricing`, lastModified: now, changeFrequency: "monthly" as const, priority: 0.9 }] : []),
    { url: `${BASE}/solutions`, lastModified: now, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE}/mission`, lastModified: now, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE}/about`, lastModified: now, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE}/contact`, lastModified: now, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE}/demo`, lastModified: now, changeFrequency: "monthly", priority: 0.9 },
    { url: `${BASE}/book-demo`, lastModified: now, changeFrequency: "monthly", priority: 0.9 },
    { url: `${BASE}/apps`, lastModified: now, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE}/download`, lastModified: now, changeFrequency: "monthly", priority: 0.6 },
    { url: `${BASE}/blog`, lastModified: now, changeFrequency: "weekly", priority: 0.8 },
    { url: `${BASE}/apply`, lastModified: now, changeFrequency: "monthly", priority: 0.5 },
    { url: `${BASE}/privacy`, lastModified: now, changeFrequency: "yearly", priority: 0.2 },
    { url: `${BASE}/terms`, lastModified: now, changeFrequency: "yearly", priority: 0.2 },
    { url: `${BASE}/data-deletion`, lastModified: now, changeFrequency: "yearly", priority: 0.2 },
  ];
  // One page per product — the pages that actually describe what is sold.
  // They were missing entirely, so the five pages carrying every product's
  // real content were the only part of the site search engines were never
  // told about.
  for (const slug of allProductSlugs()) {
    pages.push({ url: `${BASE}/products/${slug}`, lastModified: now, changeFrequency: "monthly", priority: 0.9 });
  }
  for (const slug of allFeatureSlugs()) {
    pages.push({ url: `${BASE}/features/${slug}`, lastModified: now, changeFrequency: "monthly", priority: 0.7 });
  }
  // Every published post, so a new article is found without waiting for a crawl.
  const posts = await blogPosts({ limit: 100 });
  for (const p of posts?.items ?? []) {
    pages.push({ url: `${BASE}/blog/${p.slug}`, lastModified: p.updated_at ? new Date(p.updated_at) : now, changeFrequency: "monthly", priority: 0.6 });
  }
  return pages;
}
