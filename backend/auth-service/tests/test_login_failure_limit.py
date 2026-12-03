"""Sign-in is limited on wrong passwords, not on sign-ins.

The old limiter spent its 5-a-minute budget on successes too, so a demo
visitor opening a fifth portal — every password right — got a 429.
"""
from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest
from skolar_common.exceptions import TooManyRequestsError
from skolar_common.ratelimit import FailureLimiter


class _FakeRedis:
    def __init__(self) -> None:
        self.data: dict[str, int] = {}

    async def get(self, k):
        return self.data.get(k)

    async def incr(self, k):
        self.data[k] = self.data.get(k, 0) + 1
        return self.data[k]

    async def expire(self, k, s):
        return True

    async def ttl(self, k):
        return 60

    async def delete(self, k):
        self.data.pop(k, None)


def _request(ip: str, redis: _FakeRedis):
    return SimpleNamespace(
        headers={"x-forwarded-for": ip},
        client=None,
        app=SimpleNamespace(state=SimpleNamespace(redis=redis)),
    )


def _limiter() -> FailureLimiter:
    return FailureLimiter(scope="t", ip_failures=4, ip_seconds=300,
                          account_failures=3, account_seconds=900)


def test_successful_sign_ins_are_never_limited():
    r, lim = _FakeRedis(), _limiter()
    req = _request("1.1.1.1", r)

    async def go():
        for _ in range(50):
            await lim.check(req, account="principal@x.edu")
            await lim.clear(req, account="principal@x.edu")

    asyncio.run(go())  # no 429


def test_wrong_passwords_lock_the_account():
    r, lim = _FakeRedis(), _limiter()

    async def go():
        for i in range(3):
            # different IPs each time — the ACCOUNT key is what stops this
            req = _request(f"2.2.2.{i}", r)
            await lim.check(req, account="victim@x.edu")
            await lim.fail(req, account="victim@x.edu")
        await lim.check(_request("2.2.2.9", r), account="victim@x.edu")

    with pytest.raises(TooManyRequestsError):
        asyncio.run(go())


def test_one_mistyped_password_does_not_lock_out_a_shared_ip():
    r, lim = _FakeRedis(), _limiter()
    school = _request("3.3.3.3", r)

    async def go():
        await lim.check(school, account="teacher1@x.edu")
        await lim.fail(school, account="teacher1@x.edu")
        # everyone else in the building still signs in
        for n in range(2, 30):
            await lim.check(school, account=f"teacher{n}@x.edu")
            await lim.clear(school, account=f"teacher{n}@x.edu")

    asyncio.run(go())


def test_spraying_from_one_ip_is_stopped():
    r, lim = _FakeRedis(), _limiter()
    req = _request("4.4.4.4", r)

    async def go():
        for n in range(4):
            await lim.check(req, account=f"u{n}@x.edu")
            await lim.fail(req, account=f"u{n}@x.edu")
        await lim.check(req, account="u99@x.edu")

    with pytest.raises(TooManyRequestsError):
        asyncio.run(go())


def test_a_correct_password_does_not_reset_the_ip_counter():
    r, lim = _FakeRedis(), _limiter()
    req = _request("5.5.5.5", r)

    async def go():
        for n in range(4):
            await lim.fail(req, account=f"u{n}@x.edu")
        await lim.clear(req, account="known@x.edu")  # sprayer knows one password
        await lim.check(req, account="u5@x.edu")

    with pytest.raises(TooManyRequestsError):
        asyncio.run(go())
