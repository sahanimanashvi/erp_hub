"""OTP issue/verify, backed by Redis with TTL + brute-force protection.

Module 2 delivers the email channel (send is stubbed/logged; real delivery lands
in the Communication module). Codes are single-use and expire after ``ttl``.

Wrong guesses are counted per IDENTIFIER, across codes. They used to be counted
per code: issuing a new code (allowed every 30 s) reset the counter, so a
script could alternate "request code" and "five guesses" forever, and the only
other limit was per IP. Now the fifth wrong guess inside the window locks the
identifier for 15 minutes — no guessing and no new codes — however many codes
or addresses the guesses came from.

Nothing about a code is ever logged: not even a prefix (two digits of six took
a guess from one in a million to one in ten thousand for anyone with log
access).
"""

from __future__ import annotations

import secrets

from redis.asyncio import Redis
from skolar_common.exceptions import TooManyRequestsError, UnauthorizedError
from skolar_common.logging import get_logger

log = get_logger("otp")

_CODE_TTL = 300          # 5 minutes
_MAX_FAILURES = 5        # wrong guesses per identifier before it locks
_FAILURE_WINDOW = 900    # seconds the wrong guesses are counted over
_LOCK_SECONDS = 900      # 15 minutes locked after _MAX_FAILURES
_RESEND_COOLDOWN = 30    # seconds between sends

_LOCKED_MESSAGE = "Too many wrong codes. Try again in 15 minutes."


class OtpService:
    def __init__(self, redis: Redis) -> None:
        self.redis = redis

    @staticmethod
    def _code_key(identifier: str) -> str:
        return f"otp:code:{identifier.lower()}"

    @staticmethod
    def _failures_key(identifier: str) -> str:
        return f"otp:failures:{identifier.lower()}"

    @staticmethod
    def _lock_key(identifier: str) -> str:
        return f"otp:lock:{identifier.lower()}"

    @staticmethod
    def _cooldown_key(identifier: str) -> str:
        return f"otp:cooldown:{identifier.lower()}"

    async def is_locked(self, identifier: str) -> bool:
        return bool(await self.redis.get(self._lock_key(identifier)))

    async def _lock(self, identifier: str) -> None:
        await self.redis.set(self._lock_key(identifier), "1", ex=_LOCK_SECONDS)
        await self.redis.delete(self._code_key(identifier), self._failures_key(identifier))

    async def issue(self, identifier: str) -> None:
        if await self.is_locked(identifier):
            raise TooManyRequestsError(_LOCKED_MESSAGE, details={"retry_after": _LOCK_SECONDS})
        if await self.redis.get(self._cooldown_key(identifier)):
            raise UnauthorizedError("Please wait before requesting another code")

        code = f"{secrets.randbelow(1_000_000):06d}"
        await self.redis.set(self._code_key(identifier), code, ex=_CODE_TTL)
        # The failure count is deliberately NOT reset here: a new code is not a
        # new allowance of guesses.
        await self.redis.set(self._cooldown_key(identifier), "1", ex=_RESEND_COOLDOWN)

        # TODO(Communication module): send via email/SMS provider.
        log.info("otp_issued", identifier=identifier)

    async def verify(self, identifier: str, code: str) -> bool:
        if await self.is_locked(identifier):
            raise TooManyRequestsError(_LOCKED_MESSAGE, details={"retry_after": _LOCK_SECONDS})

        # Reserve the attempt BEFORE comparing, so concurrent guesses cannot all
        # slip in under the limit.
        failures_key = self._failures_key(identifier)
        attempt = await self.redis.incr(failures_key)
        ttl = await self.redis.ttl(failures_key)
        if ttl is None or ttl < 0:
            await self.redis.expire(failures_key, _FAILURE_WINDOW)
        if attempt > _MAX_FAILURES:
            await self._lock(identifier)
            raise TooManyRequestsError(_LOCKED_MESSAGE, details={"retry_after": _LOCK_SECONDS})

        stored = await self.redis.get(self._code_key(identifier))
        if stored is not None and secrets.compare_digest(
            str(stored).encode(), str(code).encode()
        ):
            # Single-use: consume on success; a right code clears the count.
            await self.redis.delete(self._code_key(identifier), failures_key)
            return True

        if attempt >= _MAX_FAILURES:
            await self._lock(identifier)
            log.warning("otp_locked", identifier=identifier)
        return False
