import { NextResponse } from "next/server";

import { clientIp, loginAnywhere, serverByCode, serversFor, type Server } from "@/lib/servers";
import { portals } from "@/lib/site";

/**
 * The one sign-in, done server-side.
 *
 * There is a single login screen for the platform and it lives on the website,
 * so the website is what has to authenticate. It runs exactly the sequence each
 * portal used to run for itself after its own login:
 *
 *   1. POST /api/auth/login              → identity token
 *   2. GET  /api/auth/me                 → who you are
 *   3. GET  /api/tenancy/memberships/me  → which schools, in which role
 *   4. POST /api/tenancy/context/switch  → a token SCOPED to one school+role
 *
 * …and hands the result to the portal over a URL fragment (see ssoFragment in
 * @skolar/ui). What crosses the origin boundary is a finished session, never
 * the password.
 *
 * Why this runs on the server rather than in the browser. Two reasons, and the
 * second is the one that matters: the backend's CORS allowlist names the portal
 * origins and localhost, not every host the marketing site may be served from
 * (the same reason /api/leads and /api/demo-visitor are proxied) — and routing
 * the password through our own origin means it is never in a cross-origin
 * request that a misconfigured allowlist could expose.
 *
 * Nothing here is logged. An upstream failure logs its STATUS, never its body
 * and never the request, because the request contains a password.
 */

interface Body {
  portal?: string;
  email?: string;
  password?: string;
  /** Set on the second pass, when the visitor has picked among several schools. */
  school_id?: string;
  role?: string;
  /** The identity token from the first pass, so the password is asked for once. */
  identity?: string;
  refresh?: string;
  /** Which school server the first pass signed in on (a code, never an address). */
  server?: string;
}

type Membership = {
  school_id: string;
  school_name: string;
  school_slug: string;
  role: string;
  status: string;
};

/** The backend's error envelope, reduced to something safe to show a visitor. */
async function upstreamMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string }; detail?: string };
    return body?.error?.message || body?.detail || fallback;
  } catch {
    return fallback;
  }
}

export async function POST(request: Request) {
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const portal = portals.find((p) => p.slug === body.portal);
  if (!portal) {
    return NextResponse.json({ error: "Choose a portal, then sign in." }, { status: 422 });
  }

  // ── 1. identity ──────────────────────────────────────────────────────────
  // On the second pass the visitor has already authenticated and is only
  // choosing a school, so the password is not asked for again.
  let identity = body.identity;
  let refresh = body.refresh ?? "";
  // Which school server this person is on (lib/servers.ts). The second pass
  // names it by code; the address is looked up again, never taken from the
  // browser.
  let server: Server = await serverByCode(body.server, body.email?.trim());

  if (!identity) {
    const email = body.email?.trim();
    const password = body.password ?? "";
    if (!email || !password) {
      return NextResponse.json({ error: "Enter your email and password." }, { status: 422 });
    }

    const found = await loginAnywhere(await serversFor(email), email, password, clientIp(request));
    if (!found.server) {
      if (!found.res) {
        return NextResponse.json({ error: "Can't reach the server. Please try again." }, { status: 502 });
      }
      // 429 is the login rate limit and reads very differently from a bad
      // password — passing the status through lets the form say which it was.
      return NextResponse.json(
        { error: await upstreamMessage(found.res, "Invalid email or password.") },
        { status: found.res.status === 429 ? 429 : 401 },
      );
    }
    server = found.server;
    const pair = (await found.res.json()) as { access_token: string; refresh_token: string };
    identity = pair.access_token;
    refresh = pair.refresh_token;
  }

  const auth = { Authorization: `Bearer ${identity}`, "Content-Type": "application/json" };

  // ── 2 + 3. who you are, and where you belong ─────────────────────────────
  let user: unknown;
  let memberships: Membership[];
  try {
    const [meRes, memRes] = await Promise.all([
      fetch(`${server.apiBase}/api/auth/me`, { headers: auth }),
      fetch(`${server.apiBase}/api/tenancy/memberships/me`, { headers: auth }),
    ]);
    if (!meRes.ok || !memRes.ok) {
      return NextResponse.json({ error: "Your session expired. Please sign in again." }, { status: 401 });
    }
    user = await meRes.json();
    memberships = (await memRes.json()) as Membership[];
  } catch {
    return NextResponse.json({ error: "Can't reach the server. Please try again." }, { status: 502 });
  }

  // Only the roles this portal admits. Signing a parent into the Staff Portal
  // would mint a token its shell then refuses — a confusing way to fail, and it
  // is this screen's job to catch it while it can still say something useful.
  // `?? []` for the type's sake — every entry in `portals` sets loginRoles, and
  // an empty list would correctly admit nobody rather than admitting everybody.
  const portalRoles = portal.loginRoles ?? [];
  const allowed = memberships.filter(
    (m) => m.status === "active" && portalRoles.includes(m.role),
  );

  if (allowed.length === 0) {
    const name = portal.name.split(" · ")[0];
    // Name a portal they COULD use rather than just closing the door. Somebody
    // who picked the wrong tile is the likeliest visitor to be standing here.
    const elsewhere = portals.find((p) =>
      memberships.some((m) => m.status === "active" && (p.loginRoles ?? []).includes(m.role)),
    );
    return NextResponse.json(
      {
        error: elsewhere
          ? `This account can't sign in to the ${name}. Try the ${elsewhere.name.split(" · ")[0]}.`
          : `This account has no active ${name} access. Ask your school administrator.`,
        suggest: elsewhere?.slug,
      },
      { status: 403 },
    );
  }

  // Several schools (or several roles in one) and nothing chosen yet: let them
  // choose, carrying the identity token so the password is typed only once.
  const chosen =
    allowed.length === 1
      ? allowed[0]!
      : allowed.find((m) => m.school_id === body.school_id && (!body.role || m.role === body.role));

  if (!chosen) {
    return NextResponse.json({ needsSchool: true, memberships: allowed, identity, refresh, server: server.code });
  }

  // ── 4. scope the token to that school + role ─────────────────────────────
  let scopedRes: Response;
  try {
    scopedRes = await fetch(`${server.apiBase}/api/tenancy/context/switch`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ school_id: chosen.school_id, role: chosen.role }),
    });
  } catch {
    return NextResponse.json({ error: "Can't reach the server. Please try again." }, { status: 502 });
  }
  if (!scopedRes.ok) {
    return NextResponse.json(
      { error: await upstreamMessage(scopedRes, "Could not open that school.") },
      { status: scopedRes.status },
    );
  }
  const scoped = (await scopedRes.json()) as { access_token: string };

  return NextResponse.json({
    ok: true,
    portal: portal.slug,
    // Exactly the shape SsoHandoff wants, so the browser forwards it verbatim.
    handoff: { token: scoped.access_token, refresh, user, school: chosen },
    // Another school server's own portal address; null = this site's portals.
    portalUrl: server.portalUrls?.[portal.slug] ?? null,
  });
}
