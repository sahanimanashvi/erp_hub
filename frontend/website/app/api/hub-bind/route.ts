import { NextResponse } from "next/server";

import { clientIp, serverByCode } from "@/lib/servers";
import { SLUG, SUBDOMAINS, baseDomain } from "@/lib/sites";

/**
 * Hand a session made on the platform's sign-in to one school's address.
 *
 * With every school at its own address (lib/sites.ts) a session is tied to the
 * school whose address it was made on, and the platform's /login is nobody's
 * school. So once the visitor has chosen a school there, this trades their
 * refresh token for a pair tied to that school: a refresh "on" the school's
 * address, which the backend allows only for someone who belongs to it (the
 * same check as signing in there). The old token is spent by the trade.
 *
 * Server-side for the same reason as /api/hub-login: it reaches the server that
 * holds the session, whose address the browser never learns.
 */
export async function POST(request: Request) {
  if (!SUBDOMAINS) return NextResponse.json({ error: { message: "Not Found" } }, { status: 404 });
  let body: { refresh_token?: string; school_slug?: string; server?: string; email?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: { message: "Invalid request." } }, { status: 400 });
  }
  const slug = (body.school_slug ?? "").trim().toLowerCase();
  if (!body.refresh_token || !SLUG.test(slug)) {
    return NextResponse.json({ error: { message: "Invalid request." } }, { status: 422 });
  }
  const server = await serverByCode(body.server, body.email?.trim());
  const ip = clientIp(request);
  let res: Response;
  try {
    res = await fetch(`${server.apiBase}/api/auth/refresh`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-Host": `${slug}.${baseDomain()}`,
        ...(ip ? { "X-Forwarded-For": ip } : {}),
      },
      body: JSON.stringify({ refresh_token: body.refresh_token }),
      cache: "no-store",
    });
  } catch {
    return NextResponse.json({ error: { message: "Can't reach the server. Please try again." } }, { status: 502 });
  }
  const data = (await res.json().catch(() => null)) as
    | { access_token?: string; refresh_token?: string; error?: { message?: string } }
    | null;
  if (!res.ok || !data?.access_token || !data.refresh_token) {
    const message = data?.error?.message || "Your session expired. Please sign in again.";
    return NextResponse.json({ error: { message } }, { status: res.ok ? 502 : res.status });
  }
  return NextResponse.json({ access_token: data.access_token, refresh_token: data.refresh_token });
}
