"""httpOnly cookie helpers so browser clients never touch tokens in JS.

Access token cookie is short-lived; refresh cookie is path-scoped to the refresh
endpoint so it isn't sent on every request.

The Secure flag used to follow ENVIRONMENT=production alone, and ENVIRONMENT
defaults to development — so a deployment that never set it sent session
cookies that a browser would also hand over plain http. Now (see
``cookie_secure``): COOKIE_SECURE decides when set; otherwise Secure everywhere
except development, and in development whenever the request itself is https.
"""

from __future__ import annotations

from fastapi import Request, Response
from skolar_common.ratelimit import _parse, _trusted

from app.settings import AuthSettings

ACCESS_COOKIE = "access_token"
REFRESH_COOKIE = "refresh_token"


def _request_is_https(request: Request) -> bool:
    """Did the browser reach us over https?

    ``X-Forwarded-Proto`` is believed only from one of our own proxies — the
    same trust rule the rate limiter applies to X-Forwarded-For
    (skolar_common.ratelimit): from anyone else it is just a header the caller
    typed.
    """
    if request.url.scheme == "https":
        return True
    peer = request.client.host if request.client else ""
    peer_ip = _parse(peer) if peer else None
    if peer_ip is None or not _trusted(peer_ip):
        return False
    proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
    return proto == "https"


def cookie_secure(settings: AuthSettings, request: Request | None = None) -> bool:
    override = getattr(settings, "cookie_secure", None)
    if override is not None:
        return bool(override)
    if settings.environment != "development":
        return True
    return request is not None and _request_is_https(request)


def set_auth_cookies(
    resp: Response, *, access: str, refresh: str, settings: AuthSettings,
    request: Request | None = None,
) -> None:
    secure = cookie_secure(settings, request)
    resp.set_cookie(
        ACCESS_COOKIE, access, httponly=True, secure=secure, samesite="lax",
        max_age=settings.access_token_expire_minutes * 60, path="/",
    )
    resp.set_cookie(
        REFRESH_COOKIE, refresh, httponly=True, secure=secure, samesite="lax",
        max_age=settings.refresh_token_expire_days * 86400, path="/api/auth",
    )


def clear_auth_cookies(resp: Response) -> None:
    resp.delete_cookie(ACCESS_COOKIE, path="/")
    resp.delete_cookie(REFRESH_COOKIE, path="/api/auth")
