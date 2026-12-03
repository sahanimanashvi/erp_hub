"""Forgot-password links: single-use, short-lived, stored only as a hash.

"Forgot password" used to set a new temporary password the moment anyone typed
an address and email it. So anyone who knew an email could change that person's
password, and on a server with no mail configured the new one went nowhere: the
owner was simply locked out. Now a request only mails a LINK; nothing about the
account changes until the owner opens it and chooses a password.

The token:
  * 32 random bytes (``secrets.token_urlsafe``), mailed once and never stored or
    logged: Redis holds only its SHA-256, so a dump of Redis cannot be replayed;
  * expires after ``RESET_TTL_SECONDS`` (Redis TTL, so it is gone, not merely
    marked);
  * single use: ``GETDEL`` claims it, so two submits of one link cannot both win;
  * one per account: asking again replaces the earlier link;
  * dead once the password changes by ANY route (change-password, an admin
    reset, a previous link): it carries a fingerprint of the password hash it was
    issued against, and a mismatch refuses it.
"""

from __future__ import annotations

import hashlib
import json
import secrets
from dataclasses import dataclass

from redis.asyncio import Redis

RESET_TTL_SECONDS = 30 * 60
# Mails per address per window, on top of the per-IP limit on the route: one
# address cannot be flooded with reset mails from many IPs.
EMAIL_REQUESTS = 3
EMAIL_WINDOW_SECONDS = 60 * 60


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def password_fingerprint(user_id: object, hashed_password: str | None) -> str:
    """Changes whenever the password does, without revealing the hash."""
    return _digest(f"{user_id}:{hashed_password or ''}")[:32]


@dataclass(frozen=True)
class ResetClaim:
    user_id: str
    fingerprint: str


class PasswordResetService:
    def __init__(self, redis: Redis) -> None:
        self.redis = redis

    @staticmethod
    def _token_key(digest: str) -> str:
        return f"pwreset:token:{digest}"

    @staticmethod
    def _user_key(user_id: object) -> str:
        return f"pwreset:user:{user_id}"

    @staticmethod
    def _email_key(email: str) -> str:
        return f"pwreset:rate:{_digest(email.strip().lower())}"

    async def allow_request(self, email: str) -> bool:
        """Count a request for this address; False once it is over the limit."""
        key = self._email_key(email)
        count = await self.redis.incr(key)
        if count == 1:
            await self.redis.expire(key, EMAIL_WINDOW_SECONDS)
        return count <= EMAIL_REQUESTS

    async def issue(self, *, user_id: object, hashed_password: str | None) -> str:
        """A new link token for this account; any earlier one stops working."""
        token = secrets.token_urlsafe(32)
        digest = _digest(token)
        previous = await self.redis.get(self._user_key(user_id))
        if previous:
            await self.redis.delete(self._token_key(previous))
        record = json.dumps({
            "uid": str(user_id),
            "fp": password_fingerprint(user_id, hashed_password),
        })
        await self.redis.set(self._token_key(digest), record, ex=RESET_TTL_SECONDS)
        await self.redis.set(self._user_key(user_id), digest, ex=RESET_TTL_SECONDS)
        return token

    async def consume(self, token: str) -> ResetClaim | None:
        """Claim a token (once). None when unknown, expired or already used."""
        if not token:
            return None
        digest = _digest(token)
        raw = await self.redis.getdel(self._token_key(digest))
        if not raw:
            return None
        try:
            data = json.loads(raw)
            claim = ResetClaim(user_id=str(data["uid"]), fingerprint=str(data["fp"]))
        except (ValueError, KeyError, TypeError):
            return None
        if await self.redis.get(self._user_key(claim.user_id)) == digest:
            await self.redis.delete(self._user_key(claim.user_id))
        return claim
