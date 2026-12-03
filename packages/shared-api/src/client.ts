/**
 * Typed API client shared by every portal. All requests go through the gateway
 * (NEXT_PUBLIC_API_URL). A module-level access token (set by the auth layer) is
 * attached as a Bearer header. Errors normalize to the backend envelope.
 */

export interface ApiError {
  code: string;
  message: string;
  request_id?: string;
  details?: Record<string, unknown>;
}

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly error: ApiError,
  ) {
    super(error.message);
    this.name = "ApiClientError";
  }
}

// `??` (not `||`) so an explicitly empty NEXT_PUBLIC_API_URL means "same-origin"
// (production behind nginx: each portal calls its own /api). Unset → dev default.
//
// Must be the literal `process.env.NEXT_PUBLIC_API_URL` expression (guarded by
// `typeof process`, not routed through a cast/globalThis lookup) — Next.js's
// build-time env inlining only replaces that exact syntactic pattern. Hiding it
// behind an indirect property access defeats the inlining, so this always
// evaluated to undefined in the actual browser bundle.
const _envBase =
  typeof process !== "undefined" ? process.env.NEXT_PUBLIC_API_URL : undefined;
const BASE_URL = _envBase ?? "http://localhost:8000";

let accessToken: string | null = null;

/** Set/clear the Bearer token used for subsequent requests. */
export function apiBaseUrl(): string {
  return BASE_URL;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

/**
 * Permissions carried by the current scoped access token (the JWT's `perms`
 * claim), e.g. "student:read", "lms:manage".
 *
 * This is for deciding whether it is worth ASKING — a portal that fires a
 * staff-only request for every user pays a guaranteed 403 and a console error
 * on every page load. It is not a security boundary: the claim is read from a
 * token the client already holds and the server re-checks every call. Never
 * gate anything on this that the backend does not also enforce.
 *
 * Returns an empty set for a missing or malformed token, so callers degrade to
 * "assume not allowed" rather than throwing.
 */
export function tokenPermissions(): ReadonlySet<string> {
  const token = accessToken;
  if (!token) return new Set();
  try {
    const payload = token.split(".")[1];
    if (!payload) return new Set();
    // base64url -> base64, then pad. atob rejects the URL-safe alphabet.
    const b64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const json = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    const claims = JSON.parse(json) as { perms?: unknown };
    return new Set(Array.isArray(claims.perms) ? claims.perms.map(String) : []);
  } catch {
    return new Set();
  }
}

/** Convenience wrapper over {@link tokenPermissions}. Same caveat: a hint, not a guard. */
export function hasTokenPermission(perm: string): boolean {
  return tokenPermissions().has(perm);
}

// Optional re-authentication hook. The auth layer registers a function that
// re-mints a fresh access token (e.g. re-login + context-switch). On a 401 the
// client calls it ONCE, then retries the request with the new token — so a
// scoped token expiring mid-session self-heals instead of erroring the page.
type RefreshFn = () => Promise<string | null>;
let refreshHandler: RefreshFn | null = null;
let refreshing: Promise<string | null> | null = null;

export function setUnauthorizedHandler(fn: RefreshFn | null): void {
  refreshHandler = fn;
}

// A stalled request must never hang the UI forever: without a deadline a fetch
// that connects but never responds leaves callers (e.g. the auth bootstrap's
// api.me()) permanently pending, which shows as an infinite loading spinner.
// AbortController turns that into a normal error the caller can handle.
const REQUEST_TIMEOUT_MS = 20_000;

/** `init.timeoutMs` overrides the deadline for one call. A large upload over a
 *  slow link legitimately takes longer than any ordinary request should. */
export type ApiFetchInit = RequestInit & { timeoutMs?: number };

// Endpoints the refresh handler itself calls. The 401-retry must NEVER run for
// these: a re-scope that 401s would re-enter apiFetch and `await` the very
// refresh promise it is already inside — a self-deadlock that hangs the request
// (and the spinner) forever. Skipping refresh here breaks that cycle.
const NO_REFRESH_PATHS = ["/api/auth/login", "/api/auth/refresh", "/api/tenancy/context/switch"];

const VISITOR_KEY = "skolar.demo.visitor";

/**
 * The demo visitor this browser was identified as, if any.
 *
 * Every demo session signs into the SAME seeded account, so the portal's own
 * token cannot tell two people apart. The website's door mints a per-visitor
 * token and hands it over on the launch URL (see the portal login page, which
 * stores it); this puts it on every request so the AI's free credits are counted
 * per person rather than once for everyone.
 *
 * It authorises nothing — `Authorization` is still the only thing that grants
 * access, and the backend verifies this one separately before believing it.
 */
function identityToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(VISITOR_KEY);
    if (!raw) return null;
    return (JSON.parse(raw) as { identity_token?: string }).identity_token ?? null;
  } catch {
    return null;
  }
}

export async function apiFetch<T>(
  path: string,
  init: ApiFetchInit = {},
  tokenOverride?: string | null,
): Promise<T> {
  const identity = identityToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(identity ? { "X-Skolar-Identity": identity } : {}),
    ...(init.headers as Record<string, string>),
  };
  // A multipart upload must carry the boundary the browser generates, so the
  // JSON default above has to go — set by hand it would name no boundary and
  // the server would read an empty form.
  if (typeof FormData !== "undefined" && init.body instanceof FormData) {
    delete headers["Content-Type"];
  }
  // A superadmin viewing platform-wide data passes their no-school token here so
  // the call isn't scoped to whatever school they're currently managing.
  const token = tokenOverride ?? accessToken;

  const send = async (bearer: string | null): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? REQUEST_TIMEOUT_MS);
    // Honour a caller-supplied signal too, without dropping the timeout.
    const external = init.signal as AbortSignal | undefined;
    if (external) {
      if (external.aborted) controller.abort();
      else external.addEventListener("abort", () => controller.abort(), { once: true });
    }
    try {
      return await fetch(`${BASE_URL}${path}`, {
        ...init,
        headers: bearer ? { ...headers, Authorization: `Bearer ${bearer}` } : headers,
        credentials: "include",
        signal: controller.signal,
      });
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === "AbortError";
      throw new ApiClientError(0, {
        code: aborted ? "timeout" : "network",
        message: aborted
          ? "The server took too long to respond. Please try again."
          : "Could not reach the server. Check your connection and try again.",
      });
    } finally {
      clearTimeout(timer);
    }
  };

  let res = await send(token);

  // Self-heal an expired token: refresh once and retry. Skipped when the caller
  // passed an explicit tokenOverride (that token is managed by the caller), and
  // for the refresh endpoints themselves (see NO_REFRESH_PATHS above).
  const mayRefresh =
    refreshHandler && tokenOverride === undefined && !NO_REFRESH_PATHS.some((p) => path.startsWith(p));
  if (res.status === 401 && mayRefresh) {
    if (!refreshing) refreshing = refreshHandler!().finally(() => { refreshing = null; });
    const fresh = await refreshing;
    if (fresh) res = await send(fresh);
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: ApiError; detail?: unknown } | null;
    // Routes that raise FastAPI's HTTPException answer {"detail": "..."} rather
    // than the {error} envelope; their message is the reason the user needs
    // ("This section still has 10 students…"), not the bare status text.
    const detail = typeof body?.detail === "string" ? body.detail : null;
    throw new ApiClientError(
      res.status,
      body?.error ?? { code: "unknown", message: detail ?? res.statusText },
    );
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}
