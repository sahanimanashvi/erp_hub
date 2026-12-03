/**
 * Every school at its own address — the website's half of
 * backend skolar_common/sites.py, and it must agree with it.
 *
 * With NEXT_PUBLIC_SCHOOL_SUBDOMAINS=1, each school signs in at
 * `<slug>.<NEXT_PUBLIC_PORTAL_DOMAIN>` (green-valley.skolarbot.com) and its
 * portals run there; the platform's administrators use `admin.<domain>`
 * (NEXT_PUBLIC_ADMIN_SUBDOMAIN, e.g. superadmin); the
 * bare domain is the platform's own site, whose /login sends people on to their
 * school's address. The backend ties each session to the address it was made on.
 *
 * Pure functions only: the middleware (edge runtime) imports this file.
 */

export type SiteKind = "school" | "admin" | "platform" | "other";
export type Site = { kind: SiteKind; slug: string | null };

/** Built in (NEXT_PUBLIC_*): the same bundle must not decide differently per host. */
export const SUBDOMAINS = process.env.NEXT_PUBLIC_SCHOOL_SUBDOMAINS === "1";

/** The administrators' address label (sites.py admin_label): admin, or e.g. superadmin. */
export const ADMIN_LABEL = (process.env.NEXT_PUBLIC_ADMIN_SUBDOMAIN || "admin").toLowerCase();

// skolar_common/reserved.py RESERVED_SUBDOMAINS: names a school can never hold.
// On one of these the request is the platform's, never a school's.
const RESERVED = new Set(
  ("about account accounts admin admin-ai api app assets auth beta billing blog careers cdn ci " +
    "dash demo dev docs files ftp git grafana gtm help imap img internal login mail media metrics " +
    "monitor mx ns ns1 ns2 parent parent-ai pay pop preview qa sandbox smtp socialbot sso staff " +
    "staging static status student student-ai superadmin support teacher-ai test vpn webmail www").split(" "),
);

/** `host[:port]`, lower-cased, without a default port or trailing dot. */
export function authority(value: string): string {
  const raw = (value.split(",")[0] ?? "").trim().toLowerCase();
  const m = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(raw);
  if (!m) return "";
  const host = m[1]!.replace(/\.$/, "");
  const port = m[2];
  return port && port !== "80" && port !== "443" ? `${host}:${port}` : host;
}

/** NEXT_PUBLIC_PORTAL_DOMAIN as an authority: skolarbot.com, localhost:3000. */
export function baseDomain(): string {
  // `||`: Next inlines an unset NEXT_PUBLIC_* as an empty string.
  return authority(process.env.NEXT_PUBLIC_PORTAL_DOMAIN || "skolarbot.com");
}

export function siteOfHost(host: string | null | undefined, base = baseDomain()): Site {
  const other: Site = { kind: "other", slug: null };
  if (!host) return other;
  const here = authority(host);
  if (!here || !base) return other;
  if (here === base) return { kind: "platform", slug: null };
  if (!here.endsWith(`.${base}`)) return other;
  const label = here.slice(0, -base.length - 1);
  if (!label || label.includes(".")) return other;
  if (label === ADMIN_LABEL) return { kind: "admin", slug: null };
  if (RESERVED.has(label)) return { kind: "platform", slug: null };
  return { kind: "school", slug: label };
}

/** http on a local or private-network name (no certificate there), else https. */
function scheme(auth: string): string {
  const host = auth.replace(/:\d+$/, "");
  const local =
    host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
    /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  return local ? "http" : "https";
}

/** `https://<label>.<domain>`, or the bare domain without a label. */
export function origin(label?: string | null): string {
  const base = baseDomain();
  return `${scheme(base)}://${label ? `${label}.${base}` : base}`;
}

export const schoolOrigin = (slug: string) => origin(slug);
export const adminOrigin = () => origin(ADMIN_LABEL);
export const platformOrigin = () => origin(null);

/** A plausible school address label (what a slug may be). */
export const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/;
