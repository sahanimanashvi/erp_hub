import { NextResponse } from "next/server";

import { clientIp, loginAnywhere, serversFor } from "@/lib/servers";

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
 * Nothing here is logged: the request carries a password.
 */

type Pair = { access_token: string; refresh_token: string };

async function upstreamMessage(res: Response | null, fallback: string): Promise<string> {
  if (!res) return fallback;
  try {
    const body = (await res.json()) as { error?: { message?: string }; detail?: string };
    return body?.error?.message || body?.detail || fallback;
  } catch {
    return fallback;
  }
}

export async function POST(request: Request) {
  let body: { email?: string; password?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: { message: "Invalid request." } }, { status: 400 });
  }
  const email = (body.email ?? "").trim();
  const password = body.password ?? "";
  if (!email || !password) {
    return NextResponse.json({ error: { message: "Enter your email and password." } }, { status: 422 });
  }

  const { server, res } = await loginAnywhere(await serversFor(email), email, password, clientIp(request));
  if (!server) {
    const status = res?.status === 429 ? 429 : res ? 401 : 502;
    const fallback = res ? "Invalid email or password." : "Can't reach the server. Please try again.";
    return NextResponse.json({ error: { message: await upstreamMessage(res, fallback) } }, { status });
  }
  const pair = (await res.json()) as Pair;
  const auth = { Authorization: `Bearer ${pair.access_token}` };
  try {
    const [meRes, memRes] = await Promise.all([
      fetch(`${server.apiBase}/api/auth/me`, { headers: auth, cache: "no-store" }),
      fetch(`${server.apiBase}/api/tenancy/memberships/me`, { headers: auth, cache: "no-store" }),
    ]);
    if (!meRes.ok || !memRes.ok) {
      return NextResponse.json({ error: { message: "Your session expired. Please sign in again." } }, { status: 401 });
    }
    return NextResponse.json({
      pair,
      me: await meRes.json(),
      memberships: await memRes.json(),
      // null = this site's own portals, as they have always been addressed.
      portalUrls: server.portalUrls,
    });
  } catch {
    return NextResponse.json({ error: { message: "Can't reach the server. Please try again." } }, { status: 502 });
  }
}
