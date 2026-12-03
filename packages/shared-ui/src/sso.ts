/**
 * Handing a finished sign-in from the website to a portal.
 *
 * The problem this solves. There is ONE login screen now — the website's — and
 * it has to be able to sign you into an app on a different origin. It cannot
 * just write the session: a portal keeps its tokens in ITS origin's
 * localStorage (`skolar.student.token` and friends, see each portal's
 * lib/auth.tsx), and localStorage is walled off per origin. localhost:3000
 * cannot reach into localhost:3001, and skolarbot.com cannot reach into
 * app.skolarbot.com.
 *
 * So the website performs the whole authentication itself — password, identity
 * token, membership lookup, context switch — and hands the RESULT across. What
 * travels is a session that already exists, not a credential to make one with.
 *
 * Why the URL fragment. It is the one part of a URL that never leaves the
 * browser: not sent to the server, absent from access logs, absent from the
 * `Referer` of the next request. A query string is none of those things, and a
 * cookie would have to be scoped to a shared parent domain that the portals do
 * not reliably have (and would then ride along on every request to it).
 *
 * What remains true is that the fragment lands in this tab's history entry, so
 * [consumeSsoHandoff] strips it the instant it is read — before React has
 * rendered anything, and long before the visitor could navigate. The window is
 * one turn of the event loop.
 *
 * The password is never part of this. It is typed once, on the website, sent
 * once, to the website's own server-side route, and never travels again.
 */

export interface SsoHandoff {
  /** School-scoped access token — what the portal puts in its `*.token` key. */
  token: string;
  /** Refresh token, so the handed-over session outlives its 15-minute access token. */
  refresh: string;
  /** The authenticated user (UserOut), already fetched by the website. */
  user: unknown;
  /** The membership this session is scoped to (MyMembership). */
  school: unknown;
  /**
   * Set when the principal opened this session for one of their staff ("Log in
   * as"): who opened it. Such a session carries an empty `refresh`, so it ends
   * when its token does, and the portal shows a banner while it lasts.
   */
  impersonator?: string | null;
}

const PARAM = "sso";

/** base64url — `btoa` alone emits `+` and `/`, which a URL will mangle. */
function encode(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decode(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * The fragment to append to a portal URL. Used by the website's login card.
 *
 * Returns the whole `#sso=…`, so a caller writes `${target}/dashboard${frag}`
 * and cannot accidentally put it in the query string instead.
 */
export function ssoFragment(handoff: SsoHandoff): string {
  return `#${PARAM}=${encode(JSON.stringify(handoff))}`;
}

/**
 * Take the hand-off off the URL, if there is one, and scrub it from history.
 *
 * Consuming: this returns a given fragment exactly once. The scrub happens
 * whether or not the payload parses, so a malformed one cannot sit in the
 * address bar being retried on every render.
 *
 * Call it from the auth provider's mount effect, BEFORE looking at
 * localStorage — an arriving hand-off is a fresh sign-in and outranks whatever
 * stale session the origin happens to be holding.
 */
export function consumeSsoHandoff(): SsoHandoff | null {
  if (typeof window === "undefined") return null;

  const hash = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : window.location.hash;
  if (!hash) return null;

  const params = new URLSearchParams(hash);
  const raw = params.get(PARAM);
  if (!raw) return null;

  // Scrub first, parse second. A throw below must not leave the token on screen.
  params.delete(PARAM);
  const rest = params.toString();
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${window.location.search}${rest ? `#${rest}` : ""}`,
  );

  try {
    const parsed = JSON.parse(decode(raw)) as SsoHandoff;
    // A hand-off without a token is not a session, whatever else it carries.
    if (!parsed || typeof parsed.token !== "string" || !parsed.token) return null;
    return parsed;
  } catch {
    return null;
  }
}

/* ── "Log in as": the principal opening a staff member's portal ─────────────
 *
 * The principal and staff portals share one origin, so the session does not
 * have to travel in the URL at all. The principal's tab leaves it in this
 * origin's localStorage under a random one-time key and opens the staff portal
 * with only that key in the fragment; the staff portal takes the session and
 * deletes it. A key left in the address bar or in history afterwards opens
 * nothing, and an untaken session goes stale after LOGIN_AS_TTL_MS.
 */

const LOGIN_AS_PARAM = "loginas";
const LOGIN_AS_PREFIX = "skolar.loginas.";
const LOGIN_AS_TTL_MS = 2 * 60 * 1000;

/** Store a "Log in as" session; returns the `#loginas=…` fragment that claims it. */
export function stashLoginAs(handoff: SsoHandoff): string {
  const key =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  localStorage.setItem(`${LOGIN_AS_PREFIX}${key}`, JSON.stringify({ ...handoff, at: Date.now() }));
  return `#${LOGIN_AS_PARAM}=${encodeURIComponent(key)}`;
}

/**
 * Claim a "Log in as" session named in the fragment, once. Removes it from
 * storage whether or not it is still fresh, scrubs the fragment, and sweeps
 * any other stale sessions a closed tab never claimed.
 */
export function takeLoginAs(): SsoHandoff | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : window.location.hash;
  const params = new URLSearchParams(hash);
  const key = params.get(LOGIN_AS_PARAM);

  try {
    // Sweep: an opened tab that never loaded leaves its session behind.
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const k = localStorage.key(i);
      if (!k?.startsWith(LOGIN_AS_PREFIX) || (key && k === `${LOGIN_AS_PREFIX}${key}`)) continue;
      const at = Number((JSON.parse(localStorage.getItem(k) ?? "{}") as { at?: number }).at ?? 0);
      if (Date.now() - at > LOGIN_AS_TTL_MS) localStorage.removeItem(k);
    }
  } catch {
    /* storage unavailable: nothing to sweep */
  }
  if (!key) return null;

  params.delete(LOGIN_AS_PARAM);
  const rest = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${rest ? `#${rest}` : ""}`);

  try {
    const storeKey = `${LOGIN_AS_PREFIX}${key}`;
    const raw = localStorage.getItem(storeKey);
    localStorage.removeItem(storeKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SsoHandoff & { at?: number };
    if (!parsed.token || Date.now() - Number(parsed.at ?? 0) > LOGIN_AS_TTL_MS) return null;
    const { at: _at, ...handoff } = parsed;
    return handoff;
  } catch {
    return null;
  }
}
