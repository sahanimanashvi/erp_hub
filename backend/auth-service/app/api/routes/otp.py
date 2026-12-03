"""Passwordless OTP routes.

Off unless OTP_ENABLED=1: no client uses them, and a sign-in path nobody uses
is attack surface with no upside. While off, both answer 404 before anything
else runs (rate limiters included).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response
from skolar_common import sites
from skolar_common.exceptions import NotFoundError
from skolar_common.ratelimit import RateLimiter

from app.api.cookies import set_auth_cookies
from app.api.deps import get_auth_service, get_session
from app.schemas import MessageOut, OtpRequest, OtpVerifyRequest, TokenPair
from app.services.auth_service import AuthService
from app.settings import AuthSettings, get_settings
from app.site_binding import binding_for, db_lookup


def _require_otp_enabled(settings: AuthSettings = Depends(get_settings)) -> None:
    if not settings.otp_enabled:
        raise NotFoundError("Not Found")


# Router-level, so it runs before each route's own dependencies.
router = APIRouter(prefix="/api/auth/otp", tags=["otp"],
                   dependencies=[Depends(_require_otp_enabled)])

# Per IP. The per-identifier count (5 wrong codes → 15 minutes locked, across
# codes) lives in OtpService, so spreading guesses over many IPs gains nothing.
_otp_limit = RateLimiter(times=5, seconds=300, scope="otp")
_otp_verify_limit = RateLimiter(times=10, seconds=300, scope="otp_verify")


@router.post("/request", response_model=MessageOut, dependencies=[Depends(_otp_limit)])
async def request_otp(
    body: OtpRequest, svc: AuthService = Depends(get_auth_service),
) -> MessageOut:
    await svc.otp_request(identifier=str(body.identifier))
    # Never reveal whether the identifier exists.
    return MessageOut(message="If the account exists, a code has been sent.")


@router.post("/verify", response_model=TokenPair, dependencies=[Depends(_otp_verify_limit)])
async def verify_otp(
    body: OtpVerifyRequest,
    request: Request,
    response: Response,
    svc: AuthService = Depends(get_auth_service),
    session=Depends(get_session),
    settings: AuthSettings = Depends(get_settings),
) -> TokenPair:
    site, lookup = sites.request_site(request), db_lookup(session)

    async def binder(user):
        return await binding_for(user, site, lookup)

    _, access, refresh = await svc.otp_login(
        identifier=str(body.identifier), code=body.code, binder=binder,
    )
    set_auth_cookies(response, access=access, refresh=refresh, settings=settings,
                     request=request)
    return TokenPair(access_token=access, refresh_token=refresh,
                     expires_in=settings.access_token_expire_minutes * 60)
