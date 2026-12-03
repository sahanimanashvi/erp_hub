import { NextResponse } from "next/server";

import { clientIp } from "@/lib/servers";

/**
 * The demo door: identify a visitor, get back the token their credits hang off.
 *
 * Proxied through the site's own origin rather than called from the browser, for
 * the same reason /api/leads is: the backend's CORS allowlist names the portal
 * origins and localhost, not every host the marketing site might be served from,
 * and a demo that breaks on a preview deploy because of a CORS header is a demo
 * nobody sees.
 *
 * The token this returns authorises NOTHING — it names a visitor so the AI's
 * free credits can be counted per person instead of once for the whole internet.
 * The portal login behind it is unchanged and is still what grants access.
 */

interface Visitor {
  name?: string;
  email?: string;
  phone?: string;
  school_name?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  let body: Visitor;
  try {
    body = (await request.json()) as Visitor;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const name = body.name?.trim();
  const email = body.email?.trim();

  if (!name || !email) {
    return NextResponse.json({ error: "Name and email are required." }, { status: 422 });
  }
  if (!EMAIL_RE.test(email)) {
    return NextResponse.json({ error: "Please enter a valid email." }, { status: 422 });
  }

  // `||` not `??`: Next inlines an unset NEXT_PUBLIC_* as an empty string.
  const base = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
  const ip = clientIp(request);

  try {
    const res = await fetch(`${base}/api/auth/demo-visitor`, {
      method: "POST",
      // The visitor's address, not this server's: the backend limits this door
      // per IP, and without it every demo visitor shared one bucket.
      headers: { "Content-Type": "application/json", ...(ip ? { "X-Forwarded-For": ip } : {}) },
      body: JSON.stringify({
        name,
        email,
        phone: body.phone?.trim() || undefined,
        school_name: body.school_name?.trim() || undefined,
        source: "form",
      }),
    });
    if (!res.ok) {
      // Never block entry on our own accounting failing. Without a token the
      // visitor simply falls into the shared pool — the strict bucket — which is
      // a worse demo for them and a safe one for us, and is far better than a
      // door that will not open.
      console.error("demo-visitor upstream failed", res.status, await res.text());
      return NextResponse.json({ ok: false, degraded: true }, { status: 200 });
    }
    return NextResponse.json(await res.json());
  } catch (err) {
    console.error("demo-visitor unreachable", err);
    return NextResponse.json({ ok: false, degraded: true }, { status: 200 });
  }
}
