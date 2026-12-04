/**
 * Resolving "which school is this request for?" and fetching its published site.
 *
 * In production the answer is the subdomain: green-valley.skolarbot.com is the
 * school with slug "green-valley". nginx sends every unmatched subdomain here,
 * and the exact-match blocks for app./admin./student./staff./parent. keep the
 * portals unreachable from this app — but the real guard is at registration
 * (skolar_common/reserved.py), because a school must never *hold* a slug that
 * shadows a portal, whether or not routing currently saves us.
 *
 * In development there is no wildcard DNS pointing at localhost, so a
 * ?school=<slug> query param stands in. It is deliberately dev-only: honouring
 * it in production would let anyone view any school's site from any hostname,
 * which defeats the point of per-school addressing.
 */

import { headers } from "next/headers";

const GATEWAY_URL = process.env.GATEWAY_URL || "http://localhost:8000";

/** Hostnames that are the platform itself, never a school. */
const PLATFORM_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0"]);
/**
 * Names the website in front reaches this app by: loopback, plus SITE_PROXY_HOSTS
 * (in Docker, this container's service name, "school-site"). Only the website
 * reaches those, so the visitor's Host it passes on is believed.
 */
const PROXY_HOSTS = new Set([
  ...PLATFORM_HOSTS,
  ...(process.env.SITE_PROXY_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean),
]);

export type NavItem = { label: string; path: string; children: NavItem[] };

export type Site = {
  school_name: string;
  slug: string;
  template_key: string;
  theme: Record<string, unknown>;
  content: Record<string, unknown>;
  /** The site-wide stylesheet and script, written once and linked by every
   *  page. This is what makes a dozen hand-written documents one website. */
  custom_css: string | null;
  custom_js: string | null;
  nav: NavItem[];
  /**
   * True when this site is made of written HTML documents rather than template
   * blocks. It decides what happens when a page has nothing to render: a block
   * site falls back to its template's own layout, an authored one must never
   * do that. See components/SiteNotice.tsx for why that distinction exists.
   */
  authored: boolean;
};

export type Page = {
  title: string;
  path: string;
  content: Record<string, unknown>;
  /**
   * The page as a written HTML document. When present it IS the page: it is
   * served verbatim and `sections` is ignored.
   */
  html: string | null;
  /** Ordered blocks the principal composed, for sites built before pages held
   *  documents. Empty = use the template's own layout (see lib/sections). */
  sections: Section[];
  seo: Record<string, unknown>;
};

export type Section = {
  id: string;
  type: string;
  content: Record<string, unknown>;
  visible?: boolean;
};

/** The school slug this request is addressed to, or null if it is not a school. */
export async function resolveSlug(searchSlug?: string): Promise<string | null> {
  const h = await headers();
  let host = h.get("host") ?? "";
  // With every school at its own address the website is the one door
  // (frontend/website/middleware.ts): it reaches this app on a loopback address
  // and passes the visitor's Host on as X-Forwarded-Host. Only then: a visitor
  // reaching this app by its public name is addressed by that name, as before.
  if (PROXY_HOSTS.has((host.split(":")[0] ?? "").toLowerCase())) {
    host = h.get("x-forwarded-host")?.split(",")[0]?.trim() || host;
  }
  const hostname = (host.split(":")[0] ?? "").toLowerCase();

  // Dev escape hatch. Gated on NODE_ENV so it cannot be used in production.
  if (process.env.NODE_ENV !== "production" && searchSlug) {
    return searchSlug.toLowerCase();
  }

  if (!hostname || PLATFORM_HOSTS.has(hostname)) return null;

  const labels = hostname.split(".");

  // "green-valley.localhost" — browsers resolve every *.localhost name to the
  // loopback address with no DNS record and no /etc/hosts entry, so this
  // exercises the real subdomain path on a dev machine. `.localhost` is a
  // reserved TLD (RFC 6761) and can never resolve publicly, so there is nothing
  // to gate: a request can only arrive on such a host from the local machine.
  if (labels.length >= 2 && labels[labels.length - 1] === "localhost") {
    return labels[0] ?? null;
  }

  // "green-valley.skolarbot.com" -> 3 labels. A bare apex ("skolarbot.com") is
  // the marketing site, not a school, so it has nothing to resolve.
  if (labels.length < 3) return null;
  return labels[0] ?? null;
}

async function get<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, {
      // Deliberately uncached. A time-based `revalidate` was the first attempt
      // and it made Publish feel broken: the principal publishes, reloads the
      // public site, and still sees the old page (or, on unpublish, a site that
      // should be gone) for as long as the window lasts. "I pressed Publish and
      // nothing happened" is the worst failure this feature can have.
      //
      // The cost is one backend call per request, which is a same-host hop to a
      // local FastAPI reading a handful of indexed rows — fine at school-site
      // traffic. If it ever isn't, the fix is tag-based caching invalidated by
      // the publish endpoint (revalidateTag), not a timer: correctness first.
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    // A backend that is down must render the "coming soon" card rather than a
    // stack trace — the audience here is the general public.
    return null;
  }
}

export function getSite(slug: string): Promise<Site | null> {
  return get<Site>(`${GATEWAY_URL}/api/erp/site/public/${encodeURIComponent(slug)}`);
}

/**
 * The DRAFT site, for the principal previewing before publishing.
 *
 * The token is minted by the backend for one school and expires in thirty
 * minutes; it is not the principal's session token, so a preview URL that ends
 * up pasted into a chat window grants a read of one unpublished site and nothing
 * else. ``template`` overrides the saved choice for this render only, which is
 * what lets the template gallery show a school its own content in a template it
 * has not committed to.
 */
/**
 * The draft site, with the REASON it did not load when it did not.
 *
 * This used to fold every failure into null like the rest of the reads here,
 * which meant the renderer told a principal their link had expired whether it
 * had expired, or the backend was down, or — the one that actually happened —
 * the portal had minted the token against a different backend from the one this
 * app verifies it with. The signature check answers 403; anything else is the
 * service, not the link.
 */
export async function getPreviewSiteResult(
  token: string,
  template: string | undefined,
  address: string | null,
): Promise<{ site: Site | null; reason: "rejected" | "unreachable" }> {
  const qs = previewQuery({ template, site: address });
  const url = `${GATEWAY_URL}/api/erp/site/preview/${encodeURIComponent(token)}${qs}`;
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (res.ok) return { site: (await res.json()) as Site, reason: "rejected" };
    return { site: null, reason: res.status === 403 ? "rejected" : "unreachable" };
  } catch {
    return { site: null, reason: "unreachable" };
  }
}

export function getPreviewPage(
  token: string,
  path: string,
  address: string | null,
): Promise<Page | null> {
  const qs = previewQuery({ path, site: address });
  return get<Page>(
    `${GATEWAY_URL}/api/erp/site/preview/${encodeURIComponent(token)}/page${qs}`,
  );
}

/**
 * The preview reads' query. `site` is the school whose address this request
 * came in on (`resolveSlug`), and the backend refuses a preview token of any
 * other school for it: a draft runs its own script, and must only ever do so
 * on its own school's origin. Left out when this is not a school's address.
 */
function previewQuery(params: { template?: string; path?: string; site: string | null }): string {
  const qs = new URLSearchParams();
  if (params.template) qs.set("template", params.template);
  if (params.path !== undefined) qs.set("path", params.path);
  if (params.site) qs.set("site", params.site);
  const s = qs.toString();
  return s ? `?${s}` : "";
}

export type School = { name: string; slug: string; status: string };

/**
 * The school behind a slug, regardless of whether it has published a site.
 *
 * ``getSite`` 404s for two different reasons — no such school, and a real school
 * that has not published yet — and the visitor should not get the same page for
 * both. This tells them apart: it resolves for any active school, so a hit here
 * after a miss on getSite means "registered, site not built yet" and earns the
 * coming-soon card. A miss on both is a genuine wrong address.
 */
export function getSchool(slug: string): Promise<School | null> {
  return get<School>(
    `${GATEWAY_URL}/api/tenancy/schools/by-slug/${encodeURIComponent(slug)}`,
  );
}

export function getPage(slug: string, path: string): Promise<Page | null> {
  const qs = new URLSearchParams({ path });
  return get<Page>(
    `${GATEWAY_URL}/api/erp/site/public/${encodeURIComponent(slug)}/page?${qs}`,
  );
}

/** Read a string out of a template's content blob without exploding on shape. */
export function text(
  content: Record<string, unknown> | undefined,
  key: string,
  fallback = "",
): string {
  if (!content) return fallback;
  const value = content[key];
  return typeof value === "string" && value.trim() ? value : fallback;
}

/** Read a nested block ({hero: {heading: "..."}}) as a plain record. */
export function block(
  content: Record<string, unknown> | undefined,
  key: string,
): Record<string, unknown> {
  const value = content?.[key];
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
