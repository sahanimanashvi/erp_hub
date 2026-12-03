"""httpOnly cookie helpers so browser clients never touch tokens in JS.

Access token cookie is short-lived; refresh cookie is path-scoped to the refresh
endpoint so it isn't sent on every request.
"""

from __future__ import annotations

from fastapi import Response

from app.settings import AuthSettings

ACCESS_COOKIE = "access_token"
REFRESH_COOKIE = "refresh_token"


def set_auth_cookies(resp: Response, *, access: str, refresh: str, settings: AuthSettings) -> None:
    secure = settings.is_production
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
