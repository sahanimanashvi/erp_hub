import { NextResponse } from "next/server";
import { WHATSAPP_CONSENT } from "@/lib/consent";

/**
 * Lead capture for "Book a Demo". Validates server-side, then hands the lead to
 * the backend, which emails it to the sales inbox (comm-service /api/leads).
 *
 * This used to answer {ok:true} whether or not the lead went anywhere — the
 * forward was optional and a failure was swallowed — so a submission that
 * reached nobody still showed the visitor a success message. A demo request
 * that silently evaporates is worse than one that errors, because nobody finds
 * out. It now reports the truth.
 */

interface Lead {
  name?: string;
  email?: string;
  school?: string;
  phone?: string;
  message?: string;
  /** Attribution from lib/track.ts, for the marketing dashboard. */
  source_path?: string;
  referrer?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  /** Meta's click id from the landing URL — for our lead record only. */
  fbclid?: string;
  visitor_id?: string;
  /** Meta Conversions API: the browser Pixel's event id and cookies. */
  event_id?: string;
  fbp?: string;
  fbc?: string;
  event_source_url?: string;
  /** FormData sends a ticked checkbox as "on"; JSON clients may send true. */
  whatsapp_consent?: string | boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  let body: Lead;
  try {
    body = (await request.json()) as Lead;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const name = body.name?.trim();
  const email = body.email?.trim();
  const school = body.school?.trim();

  if (!name || !email || !school) {
    return NextResponse.json(
      { error: "Name, email, and school are required." },
      { status: 422 },
    );
  }
  if (!EMAIL_RE.test(email)) {
    return NextResponse.json({ error: "Please enter a valid email." }, { status: 422 });
  }

  const phone = body.phone?.trim() ?? "";
  const whatsappConsent = body.whatsapp_consent === "on" || body.whatsapp_consent === true;
  if (whatsappConsent && !phone) {
    return NextResponse.json(
      { error: "Add your phone number to get updates on WhatsApp." },
      { status: 422 },
    );
  }

  const receivedAt = new Date().toISOString();
  const lead = {
    name,
    email,
    school,
    phone,
    message: body.message?.trim() ?? "",
    // Attribution, passed through for the marketing dashboard (marketing_leads).
    source_path: String(body.source_path ?? "").slice(0, 300),
    referrer: String(body.referrer ?? "").slice(0, 300),
    utm_source: String(body.utm_source ?? "").slice(0, 100),
    utm_medium: String(body.utm_medium ?? "").slice(0, 100),
    utm_campaign: String(body.utm_campaign ?? "").slice(0, 150),
    utm_content: String(body.utm_content ?? "").slice(0, 150),
    fbclid: String(body.fbclid ?? "").slice(0, 500),
    visitor_id: String(body.visitor_id ?? "").slice(0, 64),
    event_id: String(body.event_id ?? "").slice(0, 64),
    fbp: String(body.fbp ?? "").slice(0, 200),
    fbc: String(body.fbc ?? "").slice(0, 500),
    event_source_url: String(body.event_source_url ?? "").slice(0, 500),
    receivedAt,
    // The consent record: the exact wording and version shown, when, and on which
    // page. Taken from the server's copy of the wording, not from the browser.
    whatsapp_consent: whatsappConsent,
    ...(whatsappConsent
      ? {
          consent_text: WHATSAPP_CONSENT.text,
          consent_version: WHATSAPP_CONSENT.version,
          consent_at: receivedAt,
          consent_source: (request.headers.get("referer") || "skolarbot.com demo form").slice(0, 200),
        }
      : {}),
  };

  // LEADS_WEBHOOK_URL overrides for a CRM; otherwise the backend sends the mail.
  // `||`, not `??`: Next inlines an unset NEXT_PUBLIC_* as an empty STRING,
  // not undefined, so `??` kept "" and the target came out as the relative
  // "/api/leads" — which server-side fetch rejects with ERR_INVALID_URL.
  const base = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
  const target = process.env.LEADS_WEBHOOK_URL || `${base}/api/leads`;

  try {
    const res = await fetch(target, {
      method: "POST",
      // The visitor's address and browser, not this server's. The backend rate
      // limits on the first X-Forwarded-For entry and hands both to Meta's
      // Conversions API; without them every lead looked like one visitor on
      // localhost, sharing a single 5-per-hour limit. X-Real-IP is what nginx
      // saw, so a client cannot spoof it the way it can prefix X-Forwarded-For.
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For":
          request.headers.get("x-real-ip") ||
          request.headers.get("x-forwarded-for")?.split(",").pop()?.trim() ||
          "",
        "User-Agent": request.headers.get("user-agent") || "",
        Referer: request.headers.get("referer") || "",
      },
      body: JSON.stringify(lead),
    });
    if (!res.ok) {
      // Logged with the full lead, so it is recoverable from the server log
      // even when delivery failed.
      console.error("[leads] delivery failed", res.status, lead);
      return NextResponse.json(
        { error: "We could not send that just now. Please email us directly." },
        { status: 502 },
      );
    }
  } catch (err) {
    console.error("[leads] delivery failed", err, lead);
    return NextResponse.json(
      { error: "We could not send that just now. Please email us directly." },
      { status: 502 },
    );
  }

  console.info("[leads] new demo request", lead);

  return NextResponse.json({ ok: true }, { status: 201 });
}
