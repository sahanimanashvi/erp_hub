"""OAuth sign-in: verify a provider ID token, then hand back who it names.

We verify tokens SERVER-SIDE (never trust the client's word on identity). For
both providers that means the full check, every time:

- the signature, against the provider's published signing keys (RS256 only);
- ``aud`` equal to OUR client id — a provider with no client id configured is
  switched off (404) rather than checked against nothing;
- ``exp`` present and in the future;
- ``iss`` the provider itself. Google: accounts.google.com. Microsoft: the
  tenant-specific v2.0 issuer, for a tenant on MICROSOFT_ALLOWED_TENANTS — an
  empty list refuses every Microsoft token.

Only an email the provider says it verified is returned as verified. Google:
``email_verified``. Microsoft: the ``xms_edov`` optional claim (the email's
domain is verified by the tenant); ``preferred_username`` is a free-text sign-in
name any tenant admin can set, so it is never read as an email.

Before this, ``aud`` was skipped whenever the client id was blank (the default),
Microsoft tokens from ANY tenant were accepted with ``email_verified`` forced to
True, and the caller then signed straight into the existing account with that
email — the super admin's included ("nOAuth").

The JWKS fetch is injectable so tests don't hit the network.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass
from typing import Any

import httpx
import jwt  # PyJWT
from skolar_common.exceptions import NotFoundError, UnauthorizedError

from app.settings import AuthSettings

GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_ISSUERS = ("https://accounts.google.com", "accounts.google.com")
MICROSOFT_JWKS_URL = "https://login.microsoftonline.com/common/discovery/v2.0/keys"
_MICROSOFT_ISSUER = "https://login.microsoftonline.com/{tid}/v2.0"

PROVIDER_LABELS = {"google": "Google", "microsoft": "Microsoft"}


@dataclass(frozen=True, slots=True)
class OAuthUserInfo:
    email: str
    full_name: str | None
    provider: str
    email_verified: bool


Verifier = Callable[[str], Awaitable[OAuthUserInfo]]
JwksFetcher = Callable[[str], Awaitable[dict]]


async def fetch_jwks(url: str) -> dict:
    """The provider's current signing keys (a JWK Set)."""
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(url)
    if resp.status_code != 200:
        raise UnauthorizedError("Could not verify the sign-in token right now")
    return resp.json()


def _truthy(value: Any) -> bool:
    return value is True or (isinstance(value, (str, int)) and str(value).lower() in ("true", "1"))


def _decode(id_token: str, jwks: dict, *, audience: str, label: str,
            issuer: str | Iterable[str] | None = None) -> dict:
    """Verify signature, audience, expiry (and issuer when given) or raise 401."""
    if not audience:  # defence in depth: never verify against "any audience"
        raise NotFoundError(f"{label} sign-in is not available")
    keys = jwks.get("keys") if isinstance(jwks, dict) else None
    if not isinstance(keys, list) or not keys:
        raise UnauthorizedError(f"Invalid {label} token")
    try:
        kid = jwt.get_unverified_header(id_token).get("kid")
    except (jwt.PyJWTError, ValueError, TypeError, AttributeError) as exc:
        raise UnauthorizedError(f"Invalid {label} token") from exc
    candidates = [k for k in keys if isinstance(k, dict) and (kid is None or k.get("kid") == kid)]
    if not candidates:
        raise UnauthorizedError(f"Invalid {label} token")
    issuers = list(issuer) if issuer is not None and not isinstance(issuer, str) else issuer
    # Each candidate key in turn: with no `kid`, any published key may be the
    # one that signed it. Only a bad signature moves on to the next key; any
    # other failure (expired, wrong audience or issuer) is final.
    bad_signature: Exception | None = None
    for candidate in candidates:
        try:
            key = jwt.PyJWK(candidate, algorithm="RS256")
            return jwt.decode(
                id_token, key, algorithms=["RS256"],
                audience=audience, issuer=issuers,
                # A few seconds of clock skew between us and the provider.
                leeway=30,
                options={
                    "verify_signature": True, "verify_aud": True, "verify_exp": True,
                    "verify_iss": True, "require": ["aud", "exp", "iss"],
                },
            )
        except jwt.InvalidSignatureError as exc:
            bad_signature = exc
        except (jwt.PyJWTError, ValueError, TypeError, KeyError) as exc:
            raise UnauthorizedError(f"Invalid {label} token") from exc
    raise UnauthorizedError(f"Invalid {label} token") from bad_signature


async def verify_google(id_token: str, *, client_id: str,
                        fetch: JwksFetcher = fetch_jwks) -> OAuthUserInfo:
    if not client_id:
        raise NotFoundError("Google sign-in is not available")
    claims = _decode(id_token, await fetch(GOOGLE_JWKS_URL), audience=client_id,
                     label="Google", issuer=GOOGLE_ISSUERS)
    email = claims.get("email")
    if not isinstance(email, str) or not email.strip():
        raise UnauthorizedError("Google token missing email")
    if not _truthy(claims.get("email_verified")):
        raise UnauthorizedError("Your Google account's email address is not verified")
    return OAuthUserInfo(
        email=email.strip().lower(), full_name=claims.get("name"),
        provider="google", email_verified=True,
    )


async def verify_microsoft(id_token: str, *, client_id: str, allowed_tenants: Iterable[str],
                           fetch: JwksFetcher = fetch_jwks) -> OAuthUserInfo:
    if not client_id:
        raise NotFoundError("Microsoft sign-in is not available")
    tenants = {str(t).strip().lower() for t in allowed_tenants if str(t).strip()}
    if not tenants:
        # Checked before any network call: with no allowlist there is nothing a
        # token could ever prove.
        raise UnauthorizedError("Microsoft sign-in is not set up for any organisation")
    claims = _decode(id_token, await fetch(MICROSOFT_JWKS_URL), audience=client_id,
                     label="Microsoft")
    tid = claims.get("tid")
    if not isinstance(tid, str) or tid.strip().lower() not in tenants:
        raise UnauthorizedError("This Microsoft organisation cannot sign in to Skolar")
    if claims.get("iss") != _MICROSOFT_ISSUER.format(tid=tid):
        raise UnauthorizedError("Invalid Microsoft token")
    # `email` only. `preferred_username` is a display sign-in name a tenant
    # admin can set to anything, including someone else's address.
    email = claims.get("email")
    if not isinstance(email, str) or not email.strip():
        raise UnauthorizedError("Microsoft token missing email")
    return OAuthUserInfo(
        email=email.strip().lower(), full_name=claims.get("name"),
        provider="microsoft", email_verified=_truthy(claims.get("xms_edov")),
    )


class OAuthService:
    """Resolves a provider ID token to OAuthUserInfo via the right verifier.

    A provider is enabled only when its client id is configured; otherwise it
    answers 404 whatever verifier is installed (tests inject fakes).
    """

    def __init__(
        self,
        settings: AuthSettings,
        verifiers: dict[str, Verifier] | None = None,
        *,
        fetch: JwksFetcher = fetch_jwks,
    ) -> None:
        self.s = settings
        self._verifiers: dict[str, Verifier] = verifiers or {
            "google": lambda t: verify_google(t, client_id=settings.google_client_id, fetch=fetch),
            "microsoft": lambda t: verify_microsoft(
                t, client_id=settings.microsoft_client_id,
                allowed_tenants=settings.microsoft_allowed_tenants, fetch=fetch,
            ),
        }

    def enabled(self, provider: str) -> bool:
        client_ids = {
            "google": self.s.google_client_id,
            "microsoft": self.s.microsoft_client_id,
        }
        return bool((client_ids.get(provider) or "").strip())

    async def verify(self, provider: str, id_token: str) -> OAuthUserInfo:
        verifier = self._verifiers.get(provider)
        if verifier is None or not self.enabled(provider):
            raise NotFoundError("This sign-in method is not available")
        info = await verifier(id_token)
        if not info.email:
            raise UnauthorizedError("OAuth token missing email")
        if not info.email_verified:
            raise UnauthorizedError(
                f"Your {PROVIDER_LABELS.get(provider, provider)} account's email address "
                "is not verified"
            )
        return info
