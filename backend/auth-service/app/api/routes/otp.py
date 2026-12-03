"""Passwordless OTP routes."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Response
from redis.asyncio import Redis
from skolar_common.ratelimit import RateLimiter

from app.api.cookies import set_auth_cookies
from app.api.deps import get_auth_service, get_redis
from app.schemas import MessageOut, OtpRequest, OtpVerifyRequest, TokenPair
from app.services.auth_service import AuthService
from app.services.otp_service import OtpService
from app.settings import AuthSettings, get_settings

router = APIRouter(prefix="/api/auth/otp", tags=["otp"])

_otp_limit = RateLimiter(times=5, seconds=300, scope="otp")
_otp_verify_limit = RateLimiter(times=10, seconds=300, scope="otp_verify")


@router.post("/request", response_model=MessageOut, dependencies=[Depends(_otp_limit)])
async def request_otp(body: OtpRequest, redis: Redis = Depends(get_redis)) -> MessageOut:
    await OtpService(redis).issue(body.identifier)
    # Never reveal whether the identifier exists.
    return MessageOut(message="If the account exists, a code has been sent.")


@router.post("/verify", response_model=TokenPair, dependencies=[Depends(_otp_verify_limit)])
async def verify_otp(
    body: OtpVerifyRequest,
    response: Response,
    svc: AuthService = Depends(get_auth_service),
    settings: AuthSettings = Depends(get_settings),
) -> TokenPair:
    _, access, refresh = await svc.otp_login(identifier=body.identifier, code=body.code)
    set_auth_cookies(response, access=access, refresh=refresh, settings=settings)
    return TokenPair(access_token=access, refresh_token=refresh,
                     expires_in=settings.access_token_expire_minutes * 60)
