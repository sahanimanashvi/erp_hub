/**
 * Which school server a person signs in on — server-side only.
 *
 * Schools can live on different servers. The central control plane knows which
 * server holds an email (POST /api/cp/route/login); this asks it, with the
 * platform's internal token, and never hands a server's internal address to
 * the browser. Anything that goes wrong here — no control plane, no token, an
 * email it does not know — falls back to this site's own backend, which is the
 * whole platform on a single-server deployment. Falling back is safe: the
 * password is still checked by a real server, and a wrong server simply says
 * "Invalid email or password".
 */
// Imported only by route handlers (app/api/*), which run on the server.

// `||` not `??`: Next inlines an unset NEXT_PUBLIC_* as an empty string.
//
// GATEWAY_URL before the localhost fallback, because these four routes run on
// the server and the fallback is only right when this site's own backend is
// the one on :8000. On a box that also hosts production - the QA bug loop's
// clones do, each with its own backend on an offset port - it is not: the
// loop starts the website with NEXT_PUBLIC_API_URL empty, so sign-in, portal
// sign-in and both halves of password reset resolved to :8000 and went to the
// live server, from a walk the loop's own skill calls local. On 2026-10-27
// that authenticated against production all day and is the best candidate for
// a principal password that changed with nothing to show who changed it.
// GATEWAY_URL is the existing server-side convention for exactly this (see
// ERP_SMS/frontend/school-site/lib/site.ts and ecosystem.dev.config.js), it is
// already set per run by scripts/local-apps.sh, and being server-only it keeps
// the internal address out of the browser bundle the way this file intends.
export const BASE =
  process.env.NEXT_PUBLIC_API_URL || process.env.GATEWAY_URL || "http://localhost:8000";
const INTERNAL = process.env.INTERNAL_SERVICE_TOKEN || "";

export type Server = {
  code: string;
  /** Where the password is checked. Never sent to the browser. */
  apiBase: string;
  /** Where each portal of this server lives, or null for this site's own. */
  portalUrls: Record<string, string> | null;
  primary: boolean;
};

const LOCAL: Server = { code: "primary", apiBase: BASE, portalUrls: null, primary: true };

type RouteReply = {
  routes?: Array<{
    deployment: { code: string; api_base: string; portal_urls: Record<string, string>; primary?: boolean };
  }>;
};

export async function serversFor(email: string): Promise<Server[]> {
  if (!INTERNAL) return [LOCAL];
  try {
    const res = await fetch(`${BASE}/api/cp/route/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Internal-Token": INTERNAL },
      body: JSON.stringify({ email }),
      cache: "no-store",
    });
    if (!res.ok) return [LOCAL];
    const data = (await res.json()) as RouteReply;
    const found = (data.routes ?? []).map((r) => ({
      code: r.deployment.code,
      apiBase: r.deployment.api_base,
      // This site's own server keeps the portal addresses it always used (and
      // the localhost mapping for development); another server's come from
      // the control plane.
      portalUrls: r.deployment.primary ? null : r.deployment.portal_urls,
      primary: !!r.deployment.primary,
    }));
    return found.length ? found : [LOCAL];
  } catch {
    return [LOCAL];
  }
}

/**
 * The visitor's own address, for the backend's per-IP limits.
 *
 * These routes call the gateway from Node, so without this every sign-in on
 * the platform arrived as this server — one `rl:login:127.0.0.1` bucket for
 * everybody, a 60-a-minute flood cap meant for one address spent by the whole
 * platform, and the FailureLimiter's 20 wrong passwords per IP enough to shut
 * every school out at once. /api/leads and /api/password-reset already send
 * it; sign-in never did.
 *
 * X-Real-IP first because it is what nginx saw: a client can prefix
 * X-Forwarded-For with anything it likes, but only the last entry was appended
 * by our own proxy.
 */
export function clientIp(request: Request): string {
  return (
    request.headers.get("x-real-ip") ||
    request.headers.get("x-forwarded-for")?.split(",").pop()?.trim() ||
    ""
  );
}

/** The server a code names, for the second pass of a sign-in. */
export async function serverByCode(code: string | undefined, email: string | undefined): Promise<Server> {
  if (!code || code === LOCAL.code || !email) return LOCAL;
  return (await serversFor(email)).find((s) => s.code === code) ?? LOCAL;
}

/** POST /api/auth/login on each candidate server; the first that accepts wins. */
export async function loginAnywhere(
  servers: Server[],
  email: string,
  password: string,
  ip = "",
  // The address the visitor signed in on. With every school at its own address
  // (lib/sites.ts) the backend ties the session to it, so it must be told.
  host = "",
): Promise<{ server: Server; res: Response } | { server: null; res: Response | null }> {
  let last: Response | null = null;
  for (const server of servers) {
    try {
      const res = await fetch(`${server.apiBase}/api/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          // Whose attempt this is, so the limit is theirs (see clientIp).
          ...(ip ? { "X-Forwarded-For": ip } : {}),
          ...(host ? { "X-Forwarded-Host": host } : {}),
        },
        body: JSON.stringify({ email, password }),
        cache: "no-store",
      });
      if (res.ok) return { server, res };
      last = res;
      // A rate limit is an answer, not a reason to try the next server.
      if (res.status === 429) break;
    } catch {
      // That server is down: try the next one.
    }
  }
  return { server: null, res: last };
}
