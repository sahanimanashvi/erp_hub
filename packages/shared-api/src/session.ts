/**
 * Session persistence and token renewal — one implementation for every portal.
 *
 * An access token lives 15 minutes (ACCESS_TOKEN_EXPIRE_MINUTES); a refresh
 * token lives 7 days. Each portal used to persist only the access token, so a
 * tab left idle past the 15-minute mark was holding a dead credential: the next
 * call 401'd, and on reload the bootstrap's /me 401'd and dropped the user back
 * on the login screen. That is not a per-portal bug to patch five times — it is
 * one store that keeps the refresh token, renews ahead of expiry, and can
 * rebuild a session from cold.
 *
 * Renewal is TWO calls, and both are needed:
 *   POST /api/auth/refresh           -> a fresh *identity* token (no school)
 *   POST /api/tenancy/context/switch -> re-scope it to the school we were in
 * Every ERP route reads the school from the token's `sch` claim, so an identity
 * token on its own would 403 across the app.
 *
 * Refresh tokens ROTATE: the reply's refresh_token replaces the stored one, and
 * presenting a spent one is read server-side as theft, revoking the whole family
 * (auth-service/app/services/token_service.py). Two tabs renewing in the same
 * instant would trip exactly that and sign the user out everywhere — so renewal
 * is single-flight within a tab and lock-guarded across tabs.
 */

import { ApiClientError, getAccessToken, setAccessToken, setUnauthorizedHandler } from "./client";
import { api } from "./endpoints";
import type { MyMembership, UserOut } from "./types";

/** Renew this far ahead of the stamped expiry, to cover clock skew and latency. */
const RENEW_SKEW_MS = 90_000;
/** How long another tab's renewal lock is honoured before we assume it died. */
const LOCK_TTL_MS = 15_000;
const LOCK_POLL_MS = 250;
/** setTimeout overflows past ~24.8 days and fires immediately; never go near it. */
const MAX_TIMEOUT_MS = 2_000_000_000;

export interface StoredSession {
  token: string;
  refresh: string | null;
  user: UserOut;
  /** Null for a platform-scoped session (super-admin outside any school). */
  school: MyMembership | null;
}

export type RestoreResult =
  | {
      ok: true;
      user: UserOut;
      school: MyMembership | null;
      /** True when the server could not be reached and this is the cached identity. */
      offline: boolean;
    }
  | { ok: false };

interface RenewResult {
  token: string | null;
  /** True only when the session is genuinely over — never for a network failure. */
  fatal: boolean;
}

export interface SessionStore {
  /** Persist a session after sign-in or a context switch. */
  save(next: {
    token: string;
    refresh?: string | null;
    user: UserOut;
    school?: MyMembership | null;
  }): void;
  /** Record the refresh token on its own — sign-in hands it over before the
   *  school (and therefore the scoped token) has been chosen. */
  setRefresh(refresh: string | null): void;
  /** Wipe local session state without calling the server. */
  clear(): void;
  /** Revoke the refresh token server-side, then wipe local state. */
  logout(): Promise<void>;
  /** Rebuild a session on page load. Renews first when the stored token is spent. */
  restore(): Promise<RestoreResult>;
  /** Force a renewal now. Returns the new access token, or null if it failed. */
  renew(): Promise<string | null>;
  /** Wire up the 401 handler, the renewal timer and cross-tab sync. Returns a teardown. */
  install(opts?: { onExpired?: () => void }): () => void;
  read(): StoredSession | null;
}

function storage(): Storage | null {
  // Safari in private mode throws on the very access, not just on write.
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function safeParse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Read a JWT's `exp` as epoch milliseconds. Null when it cannot be read — the
 * caller then falls back to renewing reactively on a 401 instead of on a timer.
 * This only reads the claim; the signature is still verified server-side.
 */
export function tokenExpiry(token: string): number | null {
  const part = token.split(".")[1];
  if (!part || typeof atob === "undefined") return null;
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const exp = (JSON.parse(atob(padded)) as { exp?: number }).exp;
    return typeof exp === "number" ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/** True when the token is expired, or close enough that using it would race. */
export function isTokenStale(token: string, skewMs = RENEW_SKEW_MS): boolean {
  const exp = tokenExpiry(token);
  return exp === null ? false : exp - Date.now() <= skewMs;
}

/**
 * @param namespace the portal's storage prefix — "principal", "student", …
 *   Keys stay `skolar.<namespace>.{token,refresh,user,school}` so sessions that
 *   predate this module keep working.
 */
export function createSessionStore(namespace: string): SessionStore {
  const K = {
    token: `skolar.${namespace}.token`,
    refresh: `skolar.${namespace}.refresh`,
    user: `skolar.${namespace}.user`,
    school: `skolar.${namespace}.school`,
    lock: `skolar.${namespace}.renewing`,
  };

  let inflight: Promise<RenewResult> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let onExpired: (() => void) | null = null;

  const readToken = () => storage()?.getItem(K.token) ?? null;
  const readRefresh = () => storage()?.getItem(K.refresh) ?? null;

  function read(): StoredSession | null {
    const s = storage();
    if (!s) return null;
    const token = s.getItem(K.token);
    const user = safeParse<UserOut>(s.getItem(K.user));
    if (!token || !user) return null;
    return {
      token,
      refresh: s.getItem(K.refresh),
      user,
      school: safeParse<MyMembership>(s.getItem(K.school)),
    };
  }

  function save(next: {
    token: string;
    refresh?: string | null;
    user: UserOut;
    school?: MyMembership | null;
  }): void {
    const s = storage();
    if (!s) return;
    s.setItem(K.token, next.token);
    s.setItem(K.user, JSON.stringify(next.user));
    // `refresh` omitted means "leave the stored one alone" — a context switch
    // re-scopes the access token and must not drop the refresh token with it.
    if (next.refresh) s.setItem(K.refresh, next.refresh);
    if (next.school === undefined) {
      /* untouched */
    } else if (next.school) {
      s.setItem(K.school, JSON.stringify(next.school));
    } else {
      s.removeItem(K.school);
    }
    schedule(next.token);
  }

  function setRefresh(refresh: string | null): void {
    const s = storage();
    if (!s) return;
    if (refresh) s.setItem(K.refresh, refresh);
    else s.removeItem(K.refresh);
  }

  function clear(): void {
    const s = storage();
    Object.values(K).forEach((k) => s?.removeItem(k));
    setAccessToken(null);
    if (timer) clearTimeout(timer);
    timer = null;
  }

  /** The session is over for real. Wipe it and tell the portal to show login. */
  function expire(): void {
    clear();
    onExpired?.();
  }

  // ------------------------------------------------------------ renewal ----

  function lockAgeMs(): number | null {
    const raw = storage()?.getItem(K.lock);
    const at = raw ? Number(raw) : NaN;
    return Number.isFinite(at) ? Date.now() - at : null;
  }

  /**
   * If a sibling tab is mid-renewal, wait for it and adopt its token rather than
   * spending our own copy of the (rotating, single-use) refresh token.
   */
  async function adoptPeerToken(): Promise<string | null> {
    const age = lockAgeMs();
    if (age === null || age > LOCK_TTL_MS) return null;
    const before = readToken();
    const deadline = Date.now() + LOCK_TTL_MS;
    while (Date.now() < deadline) {
      await sleep(LOCK_POLL_MS);
      const now = readToken();
      if (now && now !== before && !isTokenStale(now)) {
        setAccessToken(now);
        schedule(now);
        return now;
      }
      const held = lockAgeMs();
      if (held === null || held > LOCK_TTL_MS) return null; // holder finished or died
    }
    return null;
  }

  async function runRenew(): Promise<RenewResult> {
    const adopted = await adoptPeerToken();
    if (adopted) return { token: adopted, fatal: false };

    // A sibling tab may have finished renewing between our 401 and now: its
    // token is already published and ours is simply out of date. Adopt it
    // rather than spending another rotation on the same refresh token.
    const published = readToken();
    if (published && published !== getAccessToken() && !isTokenStale(published)) {
      setAccessToken(published);
      schedule(published);
      return { token: published, fatal: false };
    }

    storage()?.setItem(K.lock, String(Date.now()));
    try {
      const stored = read();
      // Only this session's own refresh token, never the httpOnly cookie. Every
      // portal is a path on one origin, so the cookie belongs to whoever last
      // signed in or renewed in this browser (a teacher in /staff, say):
      // renewing with it made this session that person, and spent their token.
      const refresh = readRefresh();
      if (!refresh) throw new Error("No refresh token for this session");
      const pair = await api.refreshTokens(refresh);
      // Rotation: the old refresh token is now spent. Persist the replacement
      // before anything else can fail, or the next renewal has nothing to spend.
      storage()?.setItem(K.refresh, pair.refresh_token);

      let token = pair.access_token;
      const school = stored?.school ?? null;
      if (school) {
        // Re-scope without installing the identity token first: a failed
        // re-scope then leaves the expired token (a clean 401), never an
        // unscoped one that answers every call with "Insufficient permissions".
        const scoped = await api.switchContext(school.school_id, school.role, pair.access_token);
        token = scoped.access_token;
      }
      setAccessToken(token);
      storage()?.setItem(K.token, token);
      schedule(token);
      return { token, fatal: false };
    } catch (err) {
      // A dead network is not an expired session. Signing the user out because
      // their wifi dropped is precisely the behaviour this module exists to end.
      if (err instanceof ApiClientError && err.status === 0) {
        return { token: null, fatal: false };
      }
      expire();
      return { token: null, fatal: true };
    } finally {
      storage()?.removeItem(K.lock);
    }
  }

  function renewInternal(): Promise<RenewResult> {
    if (!inflight) {
      inflight = runRenew().finally(() => {
        inflight = null;
      });
    }
    return inflight;
  }

  function schedule(token: string): void {
    if (timer) clearTimeout(timer);
    timer = null;
    if (typeof window === "undefined") return;
    const exp = tokenExpiry(token);
    if (exp === null) return; // unreadable — the 401 path still covers us
    const delay = Math.min(Math.max(exp - Date.now() - RENEW_SKEW_MS, 1_000), MAX_TIMEOUT_MS);
    timer = setTimeout(() => {
      // Background tabs have their timers throttled, and renewing one nobody is
      // looking at just burns rotations. The visibility listener catches up.
      if (typeof document !== "undefined" && document.hidden) return;
      void renewInternal();
    }, delay);
  }

  // ------------------------------------------------------------ lifecycle ----

  function install(opts: { onExpired?: () => void } = {}): () => void {
    onExpired = opts.onExpired ?? null;
    // The API client calls this on any 401 and retries once with what comes back.
    setUnauthorizedHandler(async () => (await renewInternal()).token);

    const catchUp = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const token = readToken();
      if (!token) return;
      if (isTokenStale(token)) void renewInternal();
      else schedule(token);
    };

    // Another tab renewed or signed out — adopt its result instead of racing it.
    const onStorage = (e: StorageEvent) => {
      if (e.key !== K.token) return;
      if (e.newValue) {
        setAccessToken(e.newValue);
        schedule(e.newValue);
      } else {
        setAccessToken(null);
        onExpired?.();
      }
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", catchUp);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("focus", catchUp);
      window.addEventListener("online", catchUp);
      window.addEventListener("storage", onStorage);
    }
    const current = readToken();
    if (current) schedule(current);

    return () => {
      setUnauthorizedHandler(null);
      onExpired = null;
      if (timer) clearTimeout(timer);
      timer = null;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", catchUp);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", catchUp);
        window.removeEventListener("online", catchUp);
        window.removeEventListener("storage", onStorage);
      }
    };
  }

  async function restore(): Promise<RestoreResult> {
    const s = read();
    if (!s) return { ok: false };
    setAccessToken(s.token);

    // Spending a request on a token we can already see is dead only buys a
    // guaranteed 401. Renew first, then confirm with the server.
    if (isTokenStale(s.token)) {
      const r = await renewInternal();
      if (!r.token) {
        // Fatal means the refresh token is spent, revoked or absent — a real
        // sign-in is the only way back. Otherwise we are simply offline: keep
        // the cached identity and let individual calls retry.
        return r.fatal ? { ok: false } : { ok: true, user: s.user, school: s.school, offline: true };
      }
    }

    try {
      const user = await api.me();
      const token = readToken();
      if (token) schedule(token);
      storage()?.setItem(K.user, JSON.stringify(user));
      return { ok: true, user, school: s.school, offline: false };
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 0) {
        return { ok: true, user: s.user, school: s.school, offline: true };
      }
      clear();
      return { ok: false };
    }
  }

  async function logout(): Promise<void> {
    const refresh = readRefresh();
    // Revoke server-side, not just locally: otherwise the refresh token stays
    // valid for its full week after the user asked to be signed out.
    // Never without one: an empty body makes auth-service revoke the shared
    // cookie's token, which may be another portal's sign-in.
    try {
      if (refresh) await api.logout(refresh);
    } catch {
      /* best effort — local state is cleared either way */
    }
    clear();
  }

  return {
    save,
    setRefresh,
    clear,
    logout,
    restore,
    renew: async () => (await renewInternal()).token,
    install,
    read,
  };
}
