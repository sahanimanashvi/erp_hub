"use client";

declare global {
  interface Window {
    dataLayer?: Record<string, unknown>[];
    /** Meta Pixel, loaded in app/layout.tsx. Absent until its script lands. */
    fbq?: (...args: unknown[]) => void;
    /** GA4's gtag, loaded in app/layout.tsx when NEXT_PUBLIC_GA_ID is set. */
    gtag?: (...args: unknown[]) => void;
  }
}

/**
 * Announce one event — to GTM's dataLayer (container GTM-54WN37KF, loaded in
 * app/layout.tsx) AND to the platform's own event sink, /api/marketing/events.
 *
 * Extracted from Contact.tsx so the old form and the redesign's form share ONE
 * implementation. Two copies would drift, and the event names here are already
 * wired to live triggers in the published GTM container — a rename on one side
 * would silently stop half the conversions being recorded.
 *
 * Forms on this site never navigate and never do a native submit, so GTM's
 * built-in Form Submission trigger cannot see them; the event has to be
 * announced explicitly.
 *
 * Never send email, name or phone. Google's terms forbid PII in Analytics and a
 * property caught sending it can be purged — and the lead's identity already
 * travels the reliable route, the email comm-service sends to the sales inbox.
 * The first-party sink applies the same rule server-side.
 *
 * The first-party copy exists because GA4's numbers live behind a Google
 * account nobody on the platform can query; the super-admin's Marketing page
 * reads this sink instead. sendBeacon so a click on an outbound link is not
 * lost when the page unloads.
 */
export function track(event: string, payload: Record<string, unknown> = {}) {
  try {
    // Safe to create: gtm.js replays whatever is already queued, so an event
    // fired before the container finishes loading is not lost.
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ event, ...payload });
  } catch {
    /* analytics must never break the form */
  }
  metaPixel(event, payload);
  ga4(event, payload);
  sendEvent(event, payload);
}

/**
 * The same event, told to GA4 (gtag.js, the property in NEXT_PUBLIC_GA_ID).
 *
 * GA4 is a third destination beside GTM's dataLayer and the Meta Pixel, not a
 * replacement: the older property still lives as a tag inside the GTM
 * container, and the Pixel is untouched.
 *
 * Only the parameters listed in GA4_PARAMS travel. A blocklist would leak the
 * next field somebody adds to a form payload; Google's terms forbid personal
 * data in Analytics, and the school's name in demo_request_submitted is
 * exactly the kind of field that must not reach it.
 */
const GA4_NAMES: Record<string, string> = {
  pageview: "page_view",
  // GA4's own name for "somebody asked us to call them".
  demo_request_submitted: "generate_lead",
};

//: Parameters allowed to leave for GA4, per event. Nothing else is sent.
const GA4_PARAMS: Record<string, readonly string[]> = {
  page_view: ["page_path", "page_location", "page_title"],
  generate_lead: ["form_name", "page_path"],
  cta_click: ["cta_name", "location", "page_path"],
  book_demo_viewed: ["page_path"],
  demo_request_failed: ["reason", "status_code", "page_path"],
};
//: What a parameter defaults to when the caller did not pass it.
const GA4_FIXED: Record<string, Record<string, unknown>> = {
  generate_lead: { form_name: "book_demo" },
};

function ga4(event: string, payload: Record<string, unknown>) {
  try {
    const gtag = window.gtag;
    if (typeof gtag !== "function") return;
    const name = GA4_NAMES[event] ?? event;
    const allowed = GA4_PARAMS[name] ?? [];
    const params: Record<string, unknown> = {
      page_path: window.location.pathname,
      ...GA4_FIXED[name],
    };
    for (const key of allowed) {
      const value = payload[key];
      if (value !== undefined && value !== "") params[key] = value;
    }
    gtag("event", name, params);
  } catch {
    /* analytics must never break the page */
  }
}

/**
 * The same event, told to the Meta Pixel.
 *
 * The snippet in the layout fires one PageView, on the first load. This site
 * navigates without reloading, so every page after the landing one would go
 * uncounted — the same reason [SiteAnalytics] exists for GTM. The pixel's own
 * queue means a call before fbevents.js lands is replayed, not lost.
 *
 * Only the events Meta has standard names for are sent as standard events;
 * anything else goes as a custom one under its own name. No email, name or
 * phone, ever — same rule as the rest of this file.
 */
const STANDARD: Record<string, string> = {
  pageview: "PageView",
  // The site's own name for "somebody asked us to call them", which is what
  // Meta means by Lead. Everything else this site fires — apk_download_clicked,
  // demo_request_failed — has no standard equivalent and is reported under its
  // own name. Lead must stay the ONLY way to a Lead: a confirmed booking.
  demo_request_submitted: "Lead",
  // Somebody reached the booking form (app/book-demo/page.tsx).
  book_demo_viewed: "ViewContent",
};

// Custom Meta events whose name differs from the site's own, and site events
// Meta is not told about at all. portal_opened (the Sign In on /demo) would
// otherwise reach Meta beside DemoPortalOpen and be counted as a second,
// differently named version of the same interest.
const CUSTOM_NAMES: Record<string, string> = { demo_portal_open: "DemoPortalOpen" };
const NOT_FOR_META = new Set(["portal_opened"]);

/**
 * Fixed parameters for standard events, sent INSTEAD of the site payload.
 *
 * The Lead is what Meta Ads optimises on, so it carries exactly the fields the
 * campaign setup asked for and nothing else. The site's own payload for
 * demo_request_submitted includes the school's name, which is fine for GTM and
 * the first-party sink but must never reach Meta.
 */
const META_PARAMS: Record<string, Record<string, unknown>> = {
  Lead: {
    content_name: "School Demo Booking",
    content_category: "Demo",
    currency: "INR",
    value: 0,
  },
  ViewContent: { content_name: "Book Demo Page", content_category: "Demo" },
};

// The layout snippet already sent the landing page's PageView; SiteAnalytics'
// first pageview is that same page, and sending it again doubled every visit.
let landingPageViewSeen = false;

// eventIDs already told to Meta. The forms pass one per submission, so a
// re-render or a second call for the same submission cannot count twice. The
// same id is what a Conversions API event would carry for Meta to de-duplicate.
const sentEventIds = new Set<string>();

function metaPixel(event: string, payload: Record<string, unknown>) {
  try {
    const fbq = window.fbq;
    if (typeof fbq !== "function" || NOT_FOR_META.has(event)) return;
    const standard = STANDARD[event];
    if (standard === "PageView" && !landingPageViewSeen) {
      landingPageViewSeen = true;
      return;
    }
    const eventId = typeof payload.event_id === "string" ? payload.event_id : "";
    if (eventId) {
      if (sentEventIds.has(eventId)) return;
      sentEventIds.add(eventId);
    }
    // event_id is how Meta pairs this with the server's copy; it travels as
    // eventID below, not as a parameter.
    const params = { ...payload };
    delete params.event_id;
    const args: unknown[] = standard
      ? ["track", standard, META_PARAMS[standard] ?? params]
      : ["trackCustom", CUSTOM_NAMES[event] ?? event, params];
    if (eventId) args.push({ eventID: eventId });
    fbq(...args);
  } catch {
    /* analytics must never break the page */
  }
}

/** A fresh id for one event — see sentEventIds. */
export function newEventId(): string {
  return randomId();
}

/**
 * What the server needs to send its copy of a Meta event (the Conversions API
 * call in comm-service app/meta_capi.py): the Pixel's own browser cookies,
 * which tie the lead to the ad click, and the page it happened on. The shared
 * event_id is passed separately by the form.
 */
export function metaServerKeys(): { fbp: string; fbc: string; event_source_url: string } {
  const cookie = (name: string) => {
    try {
      const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
      return m?.[1] ? decodeURIComponent(m[1]) : "";
    } catch {
      return "";
    }
  };
  let fbc = cookie("_fbc");
  if (!fbc) {
    // The Pixel writes _fbc from ?fbclid= on the landing page; if it has not
    // (still loading, blocked), build it the same way Meta documents, from the
    // click id the visitor landed with.
    const fbclid = attribution().fbclid;
    if (fbclid) fbc = `fb.1.${Date.now()}.${fbclid}`;
  }
  // The page without its query string: utm_* and fbclid are for our own lead
  // record, not for Meta.
  const url = `${window.location.origin}${window.location.pathname}`;
  return { fbp: cookie("_fbp"), fbc, event_source_url: url };
}

/**
 * Once per session per key: true the first time, false after. For events that
 * mean "this visitor did X at least once this visit", like opening a portal.
 */
export function firstThisSession(key: string): boolean {
  try {
    const k = `skolar.once.${key}`;
    if (sessionStorage.getItem(k)) return false;
    sessionStorage.setItem(k, "1");
  } catch {
    /* no storage: count it, rather than never */
  }
  return true;
}

/**
 * "?utm_source=…" for a link to another page of the site, carrying the
 * campaign tags this visit arrived with. The session already remembers them,
 * but a link opened on another device or shared on keeps them this way.
 */
export function utmQuery(): string {
  const a = attribution();
  const q = new URLSearchParams();
  for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content"] as const) {
    if (a[k]) q.set(k, a[k]);
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

const VID_KEY = "skolar.vid";
const SID_KEY = "skolar.sid";
const UTM_KEY = "skolar.utm";

function randomId(): string {
  try {
    return crypto.randomUUID().replace(/-/g, "");
  } catch {
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
}

/** A random id per browser — counts visitors, identifies nobody. */
export function visitorId(): string {
  try {
    let v = localStorage.getItem(VID_KEY);
    if (!v) {
      v = randomId();
      localStorage.setItem(VID_KEY, v);
    }
    return v;
  } catch {
    return "";
  }
}

/** A random id per tab session. */
function sessionId(): string {
  try {
    let v = sessionStorage.getItem(SID_KEY);
    if (!v) {
      v = randomId();
      sessionStorage.setItem(SID_KEY, v);
    }
    return v;
  } catch {
    return "";
  }
}

/**
 * First-touch attribution: the referrer, utm_* and Meta click id (fbclid) the
 * visitor ARRIVED with, remembered for the session so the demo form three pages
 * later still knows which campaign brought them. Saved with the lead and shown
 * in the sales email; never sent to Meta as event data.
 */
export function attribution(): {
  referrer: string; utm_source: string; utm_medium: string; utm_campaign: string;
  utm_content: string; fbclid: string; visitor_id: string;
} {
  const empty = { referrer: "", utm_source: "", utm_medium: "", utm_campaign: "", utm_content: "", fbclid: "" };
  if (typeof window === "undefined") return { ...empty, visitor_id: "" };
  let a = empty;
  try {
    const stored = sessionStorage.getItem(UTM_KEY);
    if (stored) {
      a = { ...empty, ...JSON.parse(stored) };
    } else {
      const q = new URLSearchParams(window.location.search);
      a = {
        referrer: document.referrer || "",
        utm_source: q.get("utm_source") ?? "",
        utm_medium: q.get("utm_medium") ?? "",
        utm_campaign: q.get("utm_campaign") ?? "",
        utm_content: q.get("utm_content") ?? "",
        fbclid: q.get("fbclid") ?? "",
      };
      sessionStorage.setItem(UTM_KEY, JSON.stringify(a));
    }
  } catch {
    /* private mode: attribution is a nice-to-have */
  }
  return { ...a, visitor_id: visitorId() };
}

function device(): "mobile" | "tablet" | "desktop" {
  const w = window.innerWidth;
  return w < 640 ? "mobile" : w < 1024 ? "tablet" : "desktop";
}

// Site events the backend (marketing.py) also sends to Meta's Conversions API.
// The Lead is not here: it goes with the lead itself, through /api/leads.
const SERVER_MIRRORED = new Set(["book_demo_viewed"]);

function sendEvent(event: string, props: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  try {
    const a = attribution();
    const body = JSON.stringify({
      event,
      path: window.location.pathname,
      referrer: a.referrer,
      utm_source: a.utm_source,
      utm_medium: a.utm_medium,
      utm_campaign: a.utm_campaign,
      visitor_id: a.visitor_id,
      session_id: sessionId(),
      device: device(),
      props,
      // The events the server also reports to Meta (Conversions API) need
      // Meta's browser cookies to match the visitor. Not stored.
      ...(SERVER_MIRRORED.has(event) ? metaServerKeys() : {}),
    });
    const url = "/api/marketing/events";
    // sendBeacon survives navigation; keepalive fetch is the fallback for
    // browsers that refuse a JSON Blob beacon.
    if (navigator.sendBeacon?.(url, new Blob([body], { type: "application/json" }))) return;
    void fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true });
  } catch {
    /* never break the page for analytics */
  }
}
