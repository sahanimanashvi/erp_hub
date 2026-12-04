"""Sign-in codes from an authenticator app (TOTP, RFC 6238).

Who needs one: an account that has switched an authenticator on, and, with
ADMIN_REQUIRE_2FA=1, every platform administrator (the account that runs every
school).

How it fits the sign-in:

* ``/api/auth/login`` answers a right password for such an account with a
  challenge instead of a session: a five-minute token of type ``2fa`` naming the
  account (and the school address it was made on), with ``setup`` set when the
  account has no authenticator yet.
* ``/api/auth/2fa/setup`` (setup challenges only) makes a new secret and returns
  it with its ``otpauth://`` address, for the QR code. It is stored encrypted but
  is not in force until a code from it has been checked.
* ``/api/auth/login/2fa`` takes the challenge and a code. A right code issues the
  session the password alone would have; the first right code from a new secret
  switches it on.
* Every other way in (one-time codes by SMS or email, Google, Microsoft) is
  refused for such an account (``AuthService.issue_pair``), so none of them
  skips the code.

A lost phone: on the server, ``python deploy/backend/admin_tool.py reset-2fa
<email>`` clears it, and the next sign-in sets up a new one.

The secret is stored encrypted (Fernet) under a key derived from
JWT_SECRET_KEY, so a copy of the database alone does not give the codes away.
Each code works once: the time step of the last accepted code is kept and an
equal or earlier one is refused, with a compare-and-set
(``UserRepository.claim_totp_step``) so two requests with the same code cannot
both pass. A challenge takes CHALLENGE_ATTEMPTS codes at most; after that the
password has to be entered again.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import struct
import time
from datetime import timedelta
from urllib.parse import quote, urlencode

import structlog
from cryptography.fernet import Fernet, InvalidToken
from skolar_common.exceptions import UnauthorizedError
from skolar_common.ratelimit import _bump
from skolar_common.security import TokenError, create_token, decode_token

STEP = 30
DIGITS = 6
# One step either side: a phone whose clock is up to 30 seconds off still works.
WINDOW = 1
CHALLENGE_TTL = timedelta(minutes=5)
# Codes one challenge may be tried with. The per-account limit (10 wrong in 15
# minutes, routes/auth.py) bounds the guessing overall; this makes each right
# password worth a handful of tries rather than all ten.
CHALLENGE_ATTEMPTS = 5
CHALLENGE_TYPE = "2fa"
ISSUER = "Skolar"
EXPIRED = "This sign-in has expired. Enter your password again."


def new_secret() -> str:
    """160 random bits, base32 without padding (what authenticator apps expect)."""
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _key(secret_b32: str) -> bytes:
    secret_b32 = secret_b32.strip().upper()
    return base64.b32decode(secret_b32 + "=" * (-len(secret_b32) % 8))


def code_at(secret_b32: str, step: int) -> str:
    """The code for one 30-second time step (RFC 6238 with SHA-1, 6 digits)."""
    mac = hmac.new(_key(secret_b32), struct.pack(">Q", step), hashlib.sha1).digest()
    offset = mac[-1] & 0x0F
    value = struct.unpack(">I", mac[offset:offset + 4])[0] & 0x7FFFFFFF
    return str(value % 10**DIGITS).zfill(DIGITS)


def matching_step(secret_b32: str, code: str, *, after: int | None,
                  now: float | None = None) -> int | None:
    """The time step ``code`` belongs to, if it is right and newer than ``after``."""
    digits = "".join(ch for ch in (code or "") if ch.isdigit())
    if len(digits) != DIGITS:
        return None
    current = int((time.time() if now is None else now) // STEP)
    for step in range(current - WINDOW, current + WINDOW + 1):
        if after is not None and step <= after:
            continue
        if hmac.compare_digest(code_at(secret_b32, step), digits):
            return step
    return None


def otpauth_uri(secret_b32: str, account: str, issuer: str = ISSUER) -> str:
    """What the QR code holds; every authenticator app reads this form."""
    label = quote(f"{issuer}:{account}", safe="@:")
    query = urlencode({"secret": secret_b32, "issuer": issuer, "algorithm": "SHA1",
                       "digits": DIGITS, "period": STEP})
    return f"otpauth://totp/{label}?{query}"


def _fernet(jwt_secret: str) -> Fernet:
    digest = hashlib.sha256(b"skolar-2fa-secret:" + jwt_secret.encode()).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def seal(secret_b32: str, jwt_secret: str) -> str:
    return _fernet(jwt_secret).encrypt(secret_b32.encode()).decode()


def unseal(sealed: str | None, jwt_secret: str) -> str | None:
    if not sealed:
        return None
    try:
        return _fernet(jwt_secret).decrypt(sealed.encode()).decode()
    except (InvalidToken, ValueError):
        return None


def is_on(user) -> bool:
    return getattr(user, "totp_enabled_at", None) is not None


def needed(user, *, require_admin: bool) -> bool:
    """Must this account give a code to sign in?"""
    return is_on(user) or (require_admin and bool(getattr(user, "is_superadmin", False)))


def challenge(user, settings, binding: dict | None) -> str:
    """The five-minute token a right password earns such an account."""
    claims: dict = {"setup": not is_on(user)}
    if binding:
        claims.update(binding)
    return create_token(
        subject=str(user.id), secret=settings.jwt_secret_key, algorithm=settings.jwt_algorithm,
        expires_delta=CHALLENGE_TTL, token_type=CHALLENGE_TYPE, extra_claims=claims,
    )


def read_challenge(token: str, settings) -> dict:
    try:
        claims = decode_token(token, secret=settings.jwt_secret_key,
                              algorithms=[settings.jwt_algorithm])
    except TokenError:
        raise UnauthorizedError(EXPIRED) from None
    if claims.get("type") != CHALLENGE_TYPE or not claims.get("sub"):
        raise UnauthorizedError(EXPIRED)
    return claims


_log = structlog.get_logger("auth.2fa")


async def spend_attempt(redis, claims: dict) -> None:
    """Count one code tried on this challenge; past CHALLENGE_ATTEMPTS it is spent.

    Counted (INCR) before the code is checked, so codes sent together cannot
    all be tried. Fails open on a Redis outage, like the rate limiters: the
    per-account limit and the challenge's five minutes still hold.
    """
    if redis is None:
        return
    key = f"2fa:challenge:{claims.get('jti')}"
    try:
        # _bump re-applies a lost expiry on any hit (see skolar_common.ratelimit).
        tried, _ = await _bump(redis, key, int(CHALLENGE_TTL.total_seconds()))
    except Exception:  # noqa: BLE001
        _log.warning("2fa_challenge_count_unavailable")
        return
    if tried > CHALLENGE_ATTEMPTS:
        raise UnauthorizedError(EXPIRED)


def binding_of(claims: dict) -> dict | None:
    """The school address the password step tied this sign-in to, if any."""
    return {k: claims[k] for k in ("bnd", "site") if claims.get(k)} or None
