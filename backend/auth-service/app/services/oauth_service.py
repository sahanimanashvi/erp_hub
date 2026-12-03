"""OAuth sign-in: verify a provider ID token, then find-or-create the user.

We verify tokens SERVER-SIDE (never trust the client's word on identity):
- Google: validate the id_token via Google's tokeninfo endpoint and check `aud`.
- Microsoft: validate the id_token signature against the tenant JWKS.

The verifier is injectable so tests don't hit the network.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass

import httpx
from jose import jwt
from skolar_common.exceptions import UnauthorizedError

from app.settings import AuthSettings


@dataclass(frozen=True, slots=True)
class OAuthUserInfo:
    email: str
    full_name: str | None
    provider: str
    email_verified: bool


Verifier = Callable[[str], Awaitable[OAuthUserInfo]]


async def verify_google(id_token: str, *, client_id: str) -> OAuthUserInfo:
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(
            "https://oauth2.googleapis.com/tokeninfo", params={"id_token": id_token}
        )
    if resp.status_code != 200:
        raise UnauthorizedError("Invalid Google token")
    data = resp.json()
    if client_id and data.get("aud") != client_id:
        raise UnauthorizedError("Google token audience mismatch")
    return OAuthUserInfo(
        email=data["email"],
        full_name=data.get("name"),
        provider="google",
        email_verified=str(data.get("email_verified", "false")).lower() == "true",
    )


async def verify_microsoft(id_token: str, *, client_id: str) -> OAuthUserInfo:
    async with httpx.AsyncClient(timeout=10.0) as client:
        jwks = (await client.get(
            "https://login.microsoftonline.com/common/discovery/v2.0/keys"
        )).json()
    try:
        claims = jwt.decode(
            id_token, jwks, algorithms=["RS256"], audience=client_id or None,
            options={"verify_aud": bool(client_id)},
        )
    except Exception as exc:  # noqa: BLE001
        raise UnauthorizedError("Invalid Microsoft token") from exc
    return OAuthUserInfo(
        email=claims.get("email") or claims.get("preferred_username"),
        full_name=claims.get("name"),
        provider="microsoft",
        email_verified=True,
    )


class OAuthService:
    """Resolves a provider ID token to OAuthUserInfo via the right verifier."""

    def __init__(
        self, settings: AuthSettings, verifiers: dict[str, Verifier] | None = None
    ) -> None:
        self.s = settings
        self._verifiers: dict[str, Verifier] = verifiers or {
            "google": lambda t: verify_google(t, client_id=settings.google_client_id),
            "microsoft": lambda t: verify_microsoft(t, client_id=settings.microsoft_client_id),
        }

    async def verify(self, provider: str, id_token: str) -> OAuthUserInfo:
        verifier = self._verifiers.get(provider)
        if verifier is None:
            raise UnauthorizedError(f"Unsupported OAuth provider: {provider}")
        info = await verifier(id_token)
        if not info.email:
            raise UnauthorizedError("OAuth token missing email")
        return info
