import { NextResponse } from "next/server";

import { clientIp, loginAnywhere, serverByCode, serversFor, type Server } from "@/lib/servers";

/**
 * The /login page's sign-in, run on the server so it can find the right school
 * server first.
 *
 * Schools may live on different servers; the control plane says which one
 * holds this email (lib/servers.ts). The password goes to that server only,
 * and what comes back — the session pair, who you are, your memberships, and
 * that server's portal addresses — is exactly what the page needs to open the
 * right portal on the right server. A server's internal address never reaches
 * the browser.
 *
 * An account that needs a code from its authenticator app (a platform
 * administrator, auth-service two_factor.py) gets no session from its password:
 * the first pass answers `{ mfa: { challenge, setup } }`, and the page comes back
 * with the challenge and either `setup: true` (make an authenticator, for the QR
 * code) or the 6-digit `code`, which finishes the sign-in as the password would.
 *
 * Nothing here is logged: the request carries a password.
 */

type Pair = { access_token: string; refresh_token: string };
type Challenge = { mfa_required: true; challenge: string; setup: boolean };

async function upstreamMessage(res: Response | null, fallback: string): Promise<string> {
  if (!res) return fallback;
  try {
    const body = (await res.json()) as { error?: { message?: string }; detail?: string };
    return body?.error?.message || body?.detail || fallback;
  } catch {
    return fallback;
  }
}

function failed(status: number, message: string) {
  return NextResponse.json({ error: { message } }, { status });
}

/** Who this is and where they work, for the page to open the right portal. */
async function finish(server: Server, pair: Pair) {
  const auth = { Authorization: `Bearer ${pair.access_token}` };
  try {
    const [meRes, memRes] = await Promise.all([
      fetch(`${server.apiBase}/api/auth/me`, { headers: auth, cache: "no-store" }),
      fetch(`${server.apiBase}/api/tenancy/memberships/me`, { headers: auth, cache: "no-store" }),
    ]);
    if (!meRes.ok || !memRes.ok) return failed(401, "Your session expired. Please sign in again.");
    return NextResponse.json({
      pair,
      me: await meRes.json(),
      memberships: await memRes.json(),
      // null = this site's own portals, as they have always been addressed.
      portalUrls: server.portalUrls,
      // Which server holds the session, for /api/hub-bind. A code, not an address.
      server: server.code,
    });
  } catch {
    return failed(502, "Can't reach the server. Please try again.");
  }
}

/** The authenticator step: a new authenticator for the QR code, or the code itself. */
async function secondFactor(
  request: Request,
  body: { email?: string; challenge?: string; code?: string; setup?: boolean; server?: string },
) {
  const server = await serverByCode(body.server, (body.email ?? "").trim() || undefined);
  const ip = clientIp(request);
  const host = request.headers.get("host") ?? "";
  const headers = {
    "Content-Type": "application/json",
    ...(ip ? { "X-Forwarded-For": ip } : {}),
    ...(host ? { "X-Forwarded-Host": host } : {}),
  };
  const code = (body.code ?? "").replace(/\s+/g, "");
  if (!body.setup && !/^\d{6}$/.test(code)) {
    return failed(422, "Enter the 6-digit code from your authenticator app.");
  }
  let res: Response;
  try {
    res = await fetch(`${server.apiBase}/api/auth/${body.setup ? "2fa/setup" : "login/2fa"}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body.setup ? { challenge: body.challenge } : { challenge: body.challenge, code }),
      cache: "no-store",
    });
  } catch {
    return failed(502, "Can't reach the server. Please try again.");
  }
  if (!res.ok) {
    const status = res.status === 429 ? 429 : res.status === 422 ? 422 : 401;
    return failed(status, await upstreamMessage(res, "That code did not match. Use the newest code."));
  }
  if (body.setup) {
    const made = (await res.json()) as { secret: string; otpauth_uri: string; account: string; issuer: string };
    return NextResponse.json({ setup: made });
  }
  return finish(server, (await res.json()) as Pair);
}

export async function POST(request: Request) {
  let body: { email?: string; password?: string; challenge?: string; code?: string; setup?: boolean; server?: string };
  try {
    body = await request.json();
  } catch {
    return failed(400, "Invalid request.");
  }
  if (typeof body.challenge === "string" && body.challenge) return secondFactor(request, body);

  const email = (body.email ?? "").trim();
  const password = body.password ?? "";
  if (!email || !password) return failed(422, "Enter your email and password.");

  const { server, res } = await loginAnywhere(await serversFor(email), email, password, clientIp(request), request.headers.get("host") ?? "");
  if (!server) {
    const status = res?.status === 429 ? 429 : res ? 401 : 502;
    const fallback = res ? "Invalid email or password." : "Can't reach the server. Please try again.";
    return failed(status, await upstreamMessage(res, fallback));
  }
  const reply = (await res.json()) as Pair | Challenge;
  if ("mfa_required" in reply && reply.mfa_required) {
    // The password was right; the authenticator code is still to come.
    return NextResponse.json({ mfa: { challenge: reply.challenge, setup: reply.setup }, server: server.code });
  }
  return finish(server, reply as Pair);
}
