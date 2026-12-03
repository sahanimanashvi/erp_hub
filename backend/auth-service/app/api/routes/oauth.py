"""OAuth sign-in routes (Google / Microsoft)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Response

from app.api.cookies import set_auth_cookies
from app.api.deps import get_auth_service
from app.schemas import OAuthLoginRequest, TokenPair
from app.services.auth_service import AuthService
from app.settings import AuthSettings, get_settings

router = APIRouter(prefix="/api/auth/oauth", tags=["oauth"])


@router.post("/{provider}", response_model=TokenPair)
async def oauth_login(
    provider: str,
    body: OAuthLoginRequest,
    response: Response,
    svc: AuthService = Depends(get_auth_service),
    settings: AuthSettings = Depends(get_settings),
) -> TokenPair:
    _, access, refresh = await svc.oauth_login(provider=provider, id_token=body.id_token)
    set_auth_cookies(response, access=access, refresh=refresh, settings=settings)
    return TokenPair(access_token=access, refresh_token=refresh,
                     expires_in=settings.access_token_expire_minutes * 60)
