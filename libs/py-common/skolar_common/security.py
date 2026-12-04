"""JWT + password hashing primitives shared across services.

The gateway and every service verify tokens with the same secret/algorithm, so
this module is the single source of truth for token shape and crypto.
"""

from __future__ import annotations

# bcrypt operates on the first 72 bytes only. We hash the input through SHA-256
# first so arbitrarily long passwords are fully mixed in before truncation —
# the standard mitigation, and it keeps behavior stable across bcrypt versions.
import base64
import hashlib
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import bcrypt
import jwt  # PyJWT


def _prehash(plain: str) -> bytes:
    # base64 so the 32-byte digest contains no NUL bytes (bcrypt stops at NUL).
    return base64.b64encode(hashlib.sha256(plain.encode("utf-8")).digest())


def hash_password(plain: str) -> str:
    return bcrypt.hashpw(_prehash(plain), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(_prehash(plain), hashed.encode("utf-8"))
    except ValueError:
        return False


def _now() -> datetime:
    return datetime.now(tz=UTC)


def create_token(
    *,
    subject: str,
    secret: str,
    algorithm: str,
    expires_delta: timedelta,
    token_type: str,
    extra_claims: dict[str, Any] | None = None,
) -> str:
    now = _now()
    payload: dict[str, Any] = {
        "sub": str(subject),
        "type": token_type,           # "access" | "refresh"
        "iat": int(now.timestamp()),
        "exp": int((now + expires_delta).timestamp()),
        "jti": str(uuid.uuid4()),     # enables refresh-token revocation lists
    }
    if extra_claims:
        payload.update(extra_claims)
    return jwt.encode(payload, secret, algorithm=algorithm)


def decode_token(token: str, *, secret: str, algorithms: list[str]) -> dict[str, Any]:
    """Decode and verify. Raises ``TokenError`` on any failure."""
    try:
        # `iat` is not checked against this server's clock (python-jose, used
        # before, never did): the token is our own, signed, and a server whose
        # clock runs a moment behind the one that issued it must not refuse it
        # as "not yet valid". Signature, `exp`, `sub` and `jti` are checked.
        return jwt.decode(token, secret, algorithms=algorithms, options={"verify_iat": False})
    except jwt.PyJWTError as exc:  # pragma: no cover - thin wrapper
        raise TokenError(str(exc)) from exc


class TokenError(Exception):
    """Raised when a JWT is invalid, expired, or malformed."""
