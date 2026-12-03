"""Secrets at rest: provider API keys and cell secrets.

Encrypted with Fernet (AES + HMAC) under a key derived from ``CP_SECRET_KEY``
(or, failing that, the JWT secret). A cell secret is also stored as a SHA-256
hash, which is what an incoming AI-gateway call is matched against — the
plaintext is only ever needed for calls the control plane makes OUT to a cell.
"""

from __future__ import annotations

import base64
import hashlib
import secrets

from cryptography.fernet import Fernet, InvalidToken

from app.settings import get_settings


def _fernet() -> Fernet:
    s = get_settings()
    material = (s.cp_secret_key or s.jwt_secret_key).encode()
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(b"skolar-cp:" + material).digest()))


def encrypt(plain: str) -> str:
    return _fernet().encrypt(plain.encode()).decode()


def decrypt(token: str | None) -> str | None:
    if not token:
        return None
    try:
        return _fernet().decrypt(token.encode()).decode()
    except InvalidToken:
        return None


def digest(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def new_secret() -> str:
    return "cell_" + secrets.token_urlsafe(36)


def last4(secret: str | None) -> str | None:
    return secret[-4:] if secret else None
