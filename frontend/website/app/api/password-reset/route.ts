import { NextResponse } from "next/server";

import { serversFor } from "@/lib/servers";

/**
 * "Forgot password?" on the website: ask for a reset link.
 *
 * Run here, not in the browser, for the same reason as /api/hub-login: the
 * account may live on another school server, and only the control plane knows
 * which (lib/servers.ts). Each server that may hold the address is asked; one
 * that does not simply mails nothing.
 *
 * The reply never says whether the address has an account, and it is the same
 * whatever the servers answered: anything else would let this form list who is
 * registered. A rate limit is the one answer passed on, so a visitor who is
 * blocked is not told a mail is on its way.
 */

const REPLY = "If an account exists for that email, a link to reset the password is on its way. It works for 30 minutes.";

export async function POST(request: Request) {
  let body: { email?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: { message: "Invalid request." } }, { status: 400 });
  }
  const email = (body.email ?? "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return NextResponse.json({ error: { message: "Enter the email address you sign in with." } }, { status: 422 });
  }
  // The backend limits per client IP; without this every visitor would share
  // this server's address and one person could use up everyone's allowance.
  const forwarded = request.headers.get("x-forwarded-for");
  const host = request.headers.get("host") ?? "";
  let limited = false;
  for (const server of await serversFor(email)) {
    try {
      const res = await fetch(`${server.apiBase}/api/auth/forgot-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(forwarded ? { "X-Forwarded-For": forwarded } : {}),
          // On a school's own address the emailed link opens there (lib/sites.ts).
          ...(host ? { "X-Forwarded-Host": host } : {}),
        },
        body: JSON.stringify({ email }),
        cache: "no-store",
      });
      if (res.status === 429) limited = true;
    } catch {
      // That server is down; the reply stays the same.
    }
  }
  if (limited) {
    return NextResponse.json(
      { error: { message: "Too many requests. Wait a few minutes and try again." } },
      { status: 429 },
    );
  }
  return NextResponse.json({ message: REPLY });
}
