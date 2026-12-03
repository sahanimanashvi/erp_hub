import { NextResponse } from "next/server";

import { serversFor } from "@/lib/servers";

/**
 * The reset link's second half: set the new password.
 *
 * The link carries the token and the address it was sent to (in the fragment,
 * so neither reaches a server log). The address only picks which school
 * servers to try; the token is what authorises the change, and it is valid on
 * exactly one of them, once. Nothing here is logged: the body holds a password.
 */

const INVALID = "This reset link is invalid or has expired. Ask for a new one.";

export async function POST(request: Request) {
  let body: { token?: string; email?: string; new_password?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: { message: "Invalid request." } }, { status: 400 });
  }
  const token = (body.token ?? "").trim();
  const email = (body.email ?? "").trim();
  const password = body.new_password ?? "";
  if (!token || !email) {
    return NextResponse.json({ error: { message: INVALID } }, { status: 401 });
  }
  if (password.length < 8 || password.length > 128) {
    return NextResponse.json({ error: { message: "Use 8 to 128 characters." } }, { status: 422 });
  }
  const forwarded = request.headers.get("x-forwarded-for");
  for (const server of await serversFor(email)) {
    try {
      const res = await fetch(`${server.apiBase}/api/auth/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(forwarded ? { "X-Forwarded-For": forwarded } : {}) },
        body: JSON.stringify({ token, new_password: password }),
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as { message?: string } | null;
        return NextResponse.json({ message: data?.message || "Your password has been changed. Sign in with the new one." });
      }
      if (res.status === 429) {
        return NextResponse.json(
          { error: { message: "Too many attempts. Wait a minute and try again." } },
          { status: 429 },
        );
      }
    } catch {
      // That server is down: try the next one.
    }
  }
  return NextResponse.json({ error: { message: INVALID } }, { status: 401 });
}
