"""OTP issue/verify, backed by Redis with TTL + brute-force protection.

Module 2 delivers the email channel (send is stubbed/logged; real delivery lands
in the Communication module). Codes are single-use, expire after ``ttl``, and
lock out after too many failed attempts.
"""

from __future__ import annotations

import secrets

from redis.asyncio import Redis
from skolar_common.exceptions import UnauthorizedError
from skolar_common.logging import get_logger

log = get_logger("otp")

_CODE_TTL = 300          # 5 minutes
_MAX_ATTEMPTS = 5
_RESEND_COOLDOWN = 30    # seconds between sends


class OtpService:
    def __init__(self, redis: Redis) -> None:
        self.redis = redis

    @staticmethod
    def _code_key(identifier: str) -> str:
        return f"otp:code:{identifier.lower()}"

    @staticmethod
    def _attempts_key(identifier: str) -> str:
        return f"otp:attempts:{identifier.lower()}"

    @staticmethod
    def _cooldown_key(identifier: str) -> str:
        return f"otp:cooldown:{identifier.lower()}"

    async def issue(self, identifier: str) -> None:
        if await self.redis.get(self._cooldown_key(identifier)):
            raise UnauthorizedError("Please wait before requesting another code")

        code = f"{secrets.randbelow(1_000_000):06d}"
        await self.redis.set(self._code_key(identifier), code, ex=_CODE_TTL)
        await self.redis.delete(self._attempts_key(identifier))
        await self.redis.set(self._cooldown_key(identifier), "1", ex=_RESEND_COOLDOWN)

        # TODO(Communication module): send via email/SMS provider.
        log.info("otp_issued", identifier=identifier, code_preview=code[:2] + "****")

    async def verify(self, identifier: str, code: str) -> bool:
        attempts = await self.redis.incr(self._attempts_key(identifier))
        if attempts == 1:
            await self.redis.expire(self._attempts_key(identifier), _CODE_TTL)
        if attempts > _MAX_ATTEMPTS:
            await self.redis.delete(self._code_key(identifier))
            raise UnauthorizedError("Too many attempts. Request a new code.")

        stored = await self.redis.get(self._code_key(identifier))
        if stored is None:
            return False
        if not secrets.compare_digest(stored, code):
            return False

        # Single-use: consume on success.
        await self.redis.delete(self._code_key(identifier))
        await self.redis.delete(self._attempts_key(identifier))
        return True
