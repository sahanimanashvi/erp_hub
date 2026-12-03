/**
 * The blog's data, as the backend serves it (comm-service routes/blog.py).
 *
 * Server pages read the gateway directly — the browser's /api rewrite does not
 * exist inside a server render — and cache for a minute, so a post published
 * from /blog-admin is live within that.
 */
export type BlogSection = { id: string; slug: string; name: string; description: string; sort_order: number; posts?: number };
export type BlogPostSummary = {
  id: string; slug: string; title: string; excerpt: string; section: BlogSection | null;
  cover_image: string; author_name: string; author_role: string; tags: string[];
  status: "draft" | "published"; featured: boolean; published_at: string | null; updated_at: string | null;
  reading_minutes: number;
};
export type BlogPost = BlogPostSummary & { body: string; related?: BlogPostSummary[] };

// The same order as lib/servers.ts BASE, so the blog reads the backend the rest
// of the site does. Not imported from there: /blog-admin is a client page that
// imports this file, and servers.ts also reads the internal service token.
const GATEWAY =
  process.env.NEXT_PUBLIC_API_URL || process.env.GATEWAY_URL || "http://localhost:8000";
export const BLOG_REVALIDATE = 60;

async function get<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${GATEWAY}${path}`, { next: { revalidate: BLOG_REVALIDATE } });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export const blogSections = () => get<BlogSection[]>("/api/blog/sections");
export function blogPosts(opts: { section?: string; q?: string; tag?: string; limit?: number } = {}) {
  const p = new URLSearchParams();
  if (opts.section) p.set("section", opts.section);
  if (opts.q) p.set("q", opts.q);
  if (opts.tag) p.set("tag", opts.tag);
  p.set("limit", String(opts.limit ?? 60));
  return get<{ total: number; items: BlogPostSummary[] }>(`/api/blog/posts?${p}`);
}
export const blogPost = (slug: string) => get<BlogPost>(`/api/blog/posts/${encodeURIComponent(slug)}`);

export function postDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
}

/** A section's accent, picked from the site palette by its position, so each section reads as its own. */
const ACCENTS = [
  { fg: "#1D6FE8", bg: "#EAF1FD" },
  { fg: "#7C3AED", bg: "#F3EEFD" },
  { fg: "#16A34A", bg: "#E9F8EF" },
  { fg: "#C6480F", bg: "#FFF1E8" },
  { fg: "#0891B2", bg: "#E0F7FA" },
];
export function sectionAccent(section: BlogSection | null, all?: BlogSection[]): { fg: string; bg: string } {
  if (!section) return { fg: "#0B1B3A", bg: "#F6F8FC" };
  const i = all ? all.findIndex((s) => s.id === section.id) : -1;
  const n = i >= 0 ? i : [...section.slug].reduce((a, c) => a + c.charCodeAt(0), 0);
  return ACCENTS[n % ACCENTS.length]!;
}

/** Headings ("## …") in a Markdown body, for the article's contents list. */
export function outline(body: string): { id: string; text: string }[] {
  const out: { id: string; text: string }[] = [];
  let fenced = false;
  for (const line of body.split("\n")) {
    if (line.trim().startsWith("```")) fenced = !fenced;
    const m = !fenced && /^##\s+(.+?)\s*#*$/.exec(line);
    if (m) out.push({ id: headingId(m[1]!), text: stripInline(m[1]!) });
  }
  return out;
}

export function stripInline(s: string): string {
  return s.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, "");
}
export function headingId(text: string): string {
  return stripInline(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
}
