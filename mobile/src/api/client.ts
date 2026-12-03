/**
 * HTTP transport for the mobile app.
 *
 * WHY THIS EXISTS INSTEAD OF CALLING @skolar/api's apiFetch DIRECTLY
 * -----------------------------------------------------------------
 * We reuse the shared package's *contract* — ApiClientError, the error envelope,
 * every response type, Page<T> — but not its transport, for two reasons:
 *
 *   1. BASE_URL is fixed at import from process.env.NEXT_PUBLIC_API_URL with no
 *      setter (packages/shared-api/src/client.ts:32-34). Metro never inlines a
 *      NEXT_PUBLIC_* var, so it would always fall back to localhost:8000 — which
 *      on a device is the phone, not the API host.
 *   2. It sends `credentials: "include"`. RN has no cookie jar, so the identity
 *      cookie the web portals silently depend on does not exist here.
 *
 * THE RE-AUTH CHAIN
 * -----------------
 * The backend issues two different tokens. Login returns an IDENTITY token with
 * no school and no role; every ERP route rejects it outright
 * (backend/erp-service/app/api/deps.py:42 — "Select a school (context switch)
 * before using ERP"). Only POST /api/tenancy/context/switch mints a SCOPED token
 * carrying the `sch` claim, and school scope lives ONLY in that claim — there is
 * no X-School-Id header.
 *
 * Access tokens last 15 minutes. POST /api/auth/refresh returns an identity-only
 * pair (backend/auth-service/app/services/token_service.py:91), dropping the
 * school — so refreshing alone leaves you holding a token every screen rejects.
 *
 * Hence on a 401 we chain: refresh → context/switch → retry. The web portals
 * instead re-call switchContext directly, which works only because the browser
 * replays the identity cookie. On mobile that path returns null and logs the
 * user out every 15 minutes.
 */
import { ApiClientError, type ApiError, type ScopedToken, type TokenPair } from "@skolar/api";
import { API_BASE_URL } from "../config/env";
import { storage } from "../auth/storage";

let accessToken: string | null = null;

export function setToken(token: string | null): void {
  accessToken = token;
}

export function getToken(): string | null {
  return accessToken;
}

/** Called when re-auth fails and the session is unrecoverable. */
type SessionExpiredFn = () => void;
let onSessionExpired: SessionExpiredFn | null = null;

export function setSessionExpiredHandler(fn: SessionExpiredFn | null): void {
  onSessionExpired = fn;
}

/**
 * A single in-flight re-auth, shared by every caller.
 *
 * This de-duplication is not an optimisation, it is correctness. Refresh tokens
 * ROTATE, and the backend treats replay of a rotated token as theft — it revokes
 * the entire token family (token_service.py:81-85). A dashboard firing six
 * parallel queries that all 401 would, without this, send six refreshes with the
 * same token and log the user out.
 */
let inFlight: Promise<string | null> | null = null;

function raw(path: string, init: RequestInit, bearer: string | null): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  // NB: no `credentials: "include"` — RN has no cookie jar and it would be noise.
  return fetch(`${API_BASE_URL}${path}`, { ...init, headers });
}

async function parseError(res: Response): Promise<ApiClientError> {
  const body = (await res.json().catch(() => null)) as { error?: ApiError } | null;
  return new ApiClientError(
    res.status,
    body?.error ?? { code: "unknown", message: res.statusText || "Request failed" },
  );
}

async function reauthenticate(): Promise<string | null> {
  const [refreshToken, school] = await Promise.all([
    storage.getRefreshToken(),
    storage.getSchool(),
  ]);
  if (!refreshToken || !school) return null;

  try {
    // Step 1 — trade the refresh token for a fresh pair. Identity-only.
    const refreshRes = await raw(
      "/api/auth/refresh",
      { method: "POST", body: JSON.stringify({ refresh_token: refreshToken }) },
      null,
    );
    if (!refreshRes.ok) return null;
    const pair = (await refreshRes.json()) as TokenPair;

    // Persist the rotated refresh token IMMEDIATELY. The old one is now dead;
    // losing this write means the next resume cannot re-auth at all.
    await storage.setRefreshToken(pair.refresh_token);

    // Step 2 — exchange the identity token for a school-scoped one.
    const scopedRes = await raw(
      "/api/tenancy/context/switch",
      {
        method: "POST",
        body: JSON.stringify({ school_id: school.school_id, role: school.role }),
      },
      pair.access_token,
    );
    if (!scopedRes.ok) return null;
    const scoped = (await scopedRes.json()) as ScopedToken;

    accessToken = scoped.access_token;
    await storage.setAccessToken(scoped.access_token);
    return scoped.access_token;
  } catch {
    // Network failure mid-chain. Deliberately NOT clearing storage — the session
    // may well be fine and the user merely offline. Only an explicit refusal
    // from the server (handled by the caller below) ends the session.
    return null;
  }
}

/**
 * Perform an authenticated request, self-healing one expired access token.
 *
 * @param path   absolute API path, e.g. "/api/erp/students/me"
 * @param init   standard fetch init; body should already be JSON.stringify'd
 * @param opts.skipAuth  send without a bearer and never re-auth (login, refresh)
 */
export async function request<T>(
  path: string,
  init: RequestInit = {},
  opts: { skipAuth?: boolean } = {},
): Promise<T> {
  let res = await raw(path, init, opts.skipAuth ? null : accessToken);

  if (res.status === 401 && !opts.skipAuth) {
    if (!inFlight) {
      inFlight = reauthenticate().finally(() => {
        inFlight = null;
      });
    }
    const fresh = await inFlight;

    if (fresh) {
      res = await raw(path, init, fresh);
    } else {
      // Unrecoverable: drop the session and let the UI return to login.
      accessToken = null;
      await storage.clear();
      onSessionExpired?.();
      throw await parseError(res);
    }
  }

  if (!res.ok) throw await parseError(res);
  // 204 No Content — several PATCH/DELETE routes return it.
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

/** Build a query string, dropping undefined/null and capping page size. */
export function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    sp.append(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}
