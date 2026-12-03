/**
 * Where the demo hub lives, from where THIS page is actually being served.
 *
 * NEXT_PUBLIC_WEBSITE_URL is baked in at build time, and ecosystem.dev.config.js
 * defaults PORTAL_DOMAIN to "skolarbot.com" — so a portal built on this machine
 * carries https://skolarbot.com inside it. Signing out of localhost:3004 then
 * threw you onto the live site, and "All portals" did the same: you would be
 * working locally, log out, and land on production without noticing.
 *
 * An env var cannot fix that on its own, because the value is compiled in: the
 * same bundle is run locally and in production. So the host decides at runtime.
 * On localhost or a private LAN address the hub is the website on port 3000 of
 * whatever host you are already on; anywhere else it is the configured one.
 */
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)$/;

/**
 * One origin (SINGLE_ORIGIN=1 in ecosystem.dev.config.js): every app is a path
 * on the website's host — /student, /staff, /ai-lab, /master — and the
 * NEXT_PUBLIC_*_URL values are those paths ("" for the website itself), not
 * addresses. A path is right on every host (live, localhost, a LAN IP), so it
 * is used as it is: swapping in a dev port would send the browser past the
 * website to an app that only listens on 127.0.0.1.
 */
const isPath = (url: string) => url === "" || url.startsWith("/");

/**
 * The build-time value on its own — what the server renders.
 *
 * Exported so a component can seed state with it and let an effect swap in
 * [hubUrl]. Rendering hubUrl() directly would put the live address in the SSR
 * HTML and the local one in the first client render: a hydration mismatch, and
 * this file exists because of a hydration bug already.
 */
export function configuredHubUrl(path = "/demo"): string {
  return (process.env.NEXT_PUBLIC_WEBSITE_URL ?? "http://localhost:3000") + path;
}

export function hubUrl(path = "/demo"): string {
  const configured = configuredHubUrl(path);

  // No window: server render, or a test. The configured value is all there is.
  if (typeof window === "undefined" || isPath(configured)) return configured;

  const { hostname, protocol } = window.location;
  if (!LOCAL.test(hostname)) return configured;

  // Port 3000 is where the website runs in ecosystem.dev.config.js. Keeping the
  // hostname rather than hard-coding localhost means a phone opening the portal
  // over the LAN goes back to the same machine, not to its own localhost.
  return `${protocol}//${hostname}:3000${path}`;
}

/**
 * Arriving from the hub, part two: the auto sign-in.
 *
 * The website cannot sign you in — each portal is its own Next app on its own
 * origin with its own session — so picking a portal there has to land you on
 * the portal and let it sign itself in. That landing used to be `/login?auto=1`,
 * a page with its own lock-up and its own "Signing you in…" line, and it was
 * exactly what it looked like: a whole second page between pressing Sign In and
 * seeing the dashboard.
 *
 * The hub now lands on `/dashboard?auto=1` instead and the sign-in happens in
 * the auth provider, behind the dashboard's own loading state. The request in
 * flight is unavoidable; a separate page announcing it is not.
 */
export function hubAutoLoginRequested(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("auto") === "1";
}

/**
 * Whether this is the portal's own /login page. That page runs the hub's auto
 * sign-in itself and owns the "Could not sign you in" screen, so the session
 * provider must not sign in there too: it used to, and on a failure built
 * <portal>/login/login from the current path — a 404 — after sending the
 * password a third time, which the failure limiter counts against the account.
 */
export function onPortalLoginPage(): boolean {
  if (typeof window === "undefined") return false;
  return /\/login\/?$/.test(window.location.pathname);
}

/**
 * Remember that this session began at the hub, so signing out returns there
 * rather than dropping a visitor on a portal login screen they never chose.
 */
export function rememberHubOrigin(): void {
  try {
    sessionStorage.setItem("skolar.fromHub", "1");
  } catch {
    /* private mode: sign-out just uses the normal login screen */
  }
}

/** Everything the hub puts on a launch URL, and nothing a portal route owns. */
const HANDOFF_PARAMS = ["auto", "demo"] as const;

/**
 * Drop the hand-off parameters once they have been acted on. Without this they
 * sit in the address bar for the whole session and get copied into shared links.
 */
export function clearHubAutoParam(): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  const spent = HANDOFF_PARAMS.filter((k) => url.searchParams.has(k));
  if (spent.length === 0) return;
  spent.forEach((k) => url.searchParams.delete(k));
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

/* ──────────────────────────────────────────────────────────────────────────
 * Demo sessions
 *
 * The hub has two doors now, and a portal has to be able to tell which one a
 * visitor came through. /demo opens a portal on a seeded account and every
 * screen should say so; /login sends someone to type their own credentials and
 * must look like nothing but the product.
 *
 * The portals cannot read that from the account: the demo signs in against the
 * real backend with a real seeded user, so by the time the dashboard renders,
 * a demo session and a school's session are the same shape. The door taken is
 * the only thing that distinguishes them, so it is recorded here on arrival.
 *
 * sessionStorage, not localStorage: "I am looking at a demo" is true of this
 * TAB, and it should not outlive it. A visitor who demos the product and later
 * signs in for real in the same browser must not meet a demo banner over their
 * own school's data.
 * ────────────────────────────────────────────────────────────────────────── */

const DEMO_KEY = "skolar.demoSession";

/** Did the hub open this portal as a demo? Reads the launch URL. */
export function demoLaunchRequested(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("demo") === "1";
}

/** Record that this tab is a demo, so every screen in it can say so. */
export function rememberDemoSession(): void {
  try {
    sessionStorage.setItem(DEMO_KEY, "1");
  } catch {
    /* private mode: the session simply runs without the banner */
  }
}

export function forgetDemoSession(): void {
  try {
    sessionStorage.removeItem(DEMO_KEY);
  } catch {
    /* nothing to forget */
  }
}

/**
 * Is this tab a demo?
 *
 * NEVER call this during render. sessionStorage does not exist on the server,
 * so the server renders `false` and a client that says `true` is a hydration
 * mismatch. Read it in an effect — [DemoBanner] does exactly that.
 */
export function isDemoSession(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return sessionStorage.getItem(DEMO_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Arriving to type your own credentials.
 *
 * The hub's /login picks a portal and lands here with `?direct=1`, which is the
 * portal's cue to show its real, empty sign-in form: no demo account pre-filled,
 * no "go and sign in on the website" hand-off, and no bounce back to the hub.
 */
export function directLoginRequested(search?: string): boolean {
  if (search !== undefined) return new URLSearchParams(search).get("direct") === "1";
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("direct") === "1";
}

/**
 * A real sign-in handed over from the website's /login page.
 *
 * The website checks the password itself (it has the same /api proxy as every
 * portal), then opens the portal the account belongs to with the token pair in
 * the URL FRAGMENT: `#handoff=<access>&refresh=<refresh>`. A fragment is never
 * sent to any server, so the tokens do not reach access logs or proxies.
 *
 * Read once and cached, because React StrictMode runs the auth effect twice in
 * development and the first read wipes the fragment. The fragment is removed at
 * once so the tokens are not left in the address bar or copied into a link.
 */
export interface HubHandoff {
  access: string;
  refresh: string | null;
  /** Where to go once signed in (see safeReturnPath), or null for the dashboard. */
  next: string | null;
}

/**
 * Apps on this origin, outside the portals, that send a student to /login and
 * want them back afterwards (`/login?portal=student&next=/maths-10/...`).
 *
 * Only these: a free return address is an open redirect, and one on this
 * origin is enough to matter, since every portal shares its storage. Skolar
 * Maths 10 (/maths-10/) reads the student portal's session from that storage.
 */
export const RETURN_PATHS = ["/maths-10/"];

/** `next` when it is a path under one of RETURN_PATHS, else null. */
export function safeReturnPath(next: string | null | undefined): string | null {
  if (typeof next !== "string" || next.length > 300) return null;
  // Same origin only, and no way out of the prefix ("/maths-10/../student").
  if (!next.startsWith("/") || next.startsWith("//") || /\\|%2e|%2f|%5c|\/\.\.?(?:[/?#]|$)/i.test(next)) return null;
  return RETURN_PATHS.some((p) => next.startsWith(p)) ? next : null;
}

let handoffRead = false;
let handoff: HubHandoff | null = null;

export function takeHubHandoff(): HubHandoff | null {
  if (typeof window === "undefined") return null;
  if (handoffRead) return handoff;
  handoffRead = true;
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const access = params.get("handoff");
  if (!access) return null;
  handoff = { access, refresh: params.get("refresh"), next: safeReturnPath(params.get("next")) };
  const url = new URL(window.location.href);
  url.hash = "";
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  return handoff;
}

/**
 * A portal's address, from where THIS page is being served.
 *
 * The mirror of [hubUrl], for the hub -> portal direction, and it exists for a
 * bug that survived the first fix: the portal URLs are compiled in from
 * NEXT_PUBLIC_*_URL, and ecosystem.dev.config.js sets those to the production
 * subdomains. So a website built on this machine carries
 * https://app.skolarbot.com inside it, and pressing Sign In on
 * http://192.168.1.65:3000 from a phone threw the visitor onto the LIVE
 * principal portal — working locally, signing in, and landing on production
 * without noticing.
 *
 * [hubUrl] fixed the way back (portal -> hub) and left the way there alone.
 *
 * On localhost or a private LAN address the portal is on its dev port of
 * whatever host you are already on; anywhere else it is the configured URL.
 * Keeping the hostname rather than hard-coding localhost is the whole point —
 * a phone on the LAN must reach the laptop, not itself.
 *
 * A path ("/staff", one origin) is already right everywhere and is returned
 * as it is. An empty value is not a path here: callers use it for "not
 * configured", and on localhost that still means the dev port.
 */
export function portalUrl(configured: string, localPort: number): string {
  if (typeof window === "undefined" || configured.startsWith("/")) return configured;
  const { hostname, protocol } = window.location;
  if (!LOCAL.test(hostname)) return configured;
  return `${protocol}//${hostname}:${localPort}`;
}

/**
 * Skolar AI Labs, the virtual STEM lab — https://ailab.skolarbot.com.
 *
 * A default rather than a required variable: there is one address, it is live,
 * and a portal that forgot to set NEXT_PUBLIC_AI_LAB_URL should still reach the
 * lab instead of hiding it. Set that variable to point a deployment somewhere
 * else; `portalUrl()` still sends a browser on localhost to the local port.
 */
export const AI_LAB_URL = "https://ailab.skolarbot.com";
