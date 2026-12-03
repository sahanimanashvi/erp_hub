// Per-school subdomain detection.
//
// In production every portal is served under a role subdomain
// (app./student./staff./parent./admin.skolarbot.com) shared by all schools, and
// ALSO under a per-school subdomain (green-valley.skolarbot.com) once wildcard DNS
// + reverse-proxy routing is configured. This helper tells a portal which school
// it is being served for, so the login screen can brand + scope to that school.
//
// Resolution order (first hit wins):
//   1. ?school=<slug>            — explicit override, handy for local testing
//   2. NEXT_PUBLIC_SCHOOL_SLUG   — build/env pin
//   3. the hostname's subdomain  — green-valley.skolarbot.com -> "green-valley"
//
// Role subdomains and bare/localhost/IP hosts return null (no per-school scope).

const ROLE_SUBDOMAINS = new Set([
  "app",
  "student",
  "staff",
  "teacher",
  "parent",
  "admin",
  "super-admin",
  "superadmin",
  "www",
  "demo",
  "api",
  "",
]);

export function schoolSlugFromHost(): string | null {
  if (typeof window === "undefined") return null;

  // Every school at its own address (NEXT_PUBLIC_SCHOOL_SUBDOMAINS=1, see
  // frontend/website/lib/sites.ts): the address alone decides, under the
  // configured domain — never a query string, which the backend would not see.
  if (process.env.NEXT_PUBLIC_SCHOOL_SUBDOMAINS === "1") {
    const base = (process.env.NEXT_PUBLIC_PORTAL_DOMAIN || "skolarbot.com").toLowerCase();
    const here = window.location.host.toLowerCase();
    if (!here.endsWith(`.${base}`)) return null;
    const label = here.slice(0, -base.length - 1);
    if (!label || label.includes(".") || ROLE_SUBDOMAINS.has(label)) return null;
    return normalize(label);
  }

  const url = new URL(window.location.href);

  const q = url.searchParams.get("school");
  if (q) return normalize(q);

  const env = process.env.NEXT_PUBLIC_SCHOOL_SLUG;
  if (env) return normalize(env);

  const host = url.hostname.toLowerCase();
  if (host === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;

  const parts = host.split(".");
  if (parts.length < 3) return null; // need sub.domain.tld

  const sub = parts[0]!;
  if (ROLE_SUBDOMAINS.has(sub)) return null;
  return normalize(sub);
}

function normalize(slug: string): string | null {
  const s = slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, "");
  return s.length >= 2 ? s : null;
}
