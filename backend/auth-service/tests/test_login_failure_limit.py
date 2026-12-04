"""Sign-in is limited on wrong passwords, not on sign-ins.

The old limiter spent its 5-a-minute budget on successes too, so a demo
visitor opening a fifth portal — every password right — got a 429.

Each attempt is counted before the password is checked and a right one is
handed back (FailureLimiter.attempt / succeeded): reading the count first and
adding the failure afterwards let guesses sent at the same moment all pass.
"""
from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest
from skolar_common.exceptions import TooManyRequestsError
from skolar_common.ratelimit import FailureLimiter, client_bucket


class _FakeRedis:
    def __init__(self) -> None:
        self.data: dict[str, int] = {}

    async def get(self, k):
        await asyncio.sleep(0)  # let concurrent requests interleave, as a network hop does
        return self.data.get(k)

    async def incr(self, k):
        await asyncio.sleep(0)
        self.data[k] = self.data.get(k, 0) + 1
        return self.data[k]

    async def decr(self, k):
        self.data[k] = self.data.get(k, 0) - 1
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
            await lim.attempt(req, account="principal@x.edu")
            await lim.succeeded(req, account="principal@x.edu")

    asyncio.run(go())  # no 429


def test_wrong_passwords_lock_the_account():
    r, lim = _FakeRedis(), _limiter()

    async def go():
        for i in range(3):
            # different IPs each time — the ACCOUNT key is what stops this
            await lim.attempt(_request(f"2.2.2.{i}", r), account="victim@x.edu")
        await lim.attempt(_request("2.2.2.9", r), account="victim@x.edu")

    with pytest.raises(TooManyRequestsError):
        asyncio.run(go())


def test_one_mistyped_password_does_not_lock_out_a_shared_ip():
    r, lim = _FakeRedis(), _limiter()
    school = _request("3.3.3.3", r)

    async def go():
        await lim.attempt(school, account="teacher1@x.edu")  # wrong
        # everyone else in the building still signs in
        for n in range(2, 30):
            await lim.attempt(school, account=f"teacher{n}@x.edu")
            await lim.succeeded(school, account=f"teacher{n}@x.edu")

    asyncio.run(go())


def test_spraying_from_one_ip_is_stopped():
    r, lim = _FakeRedis(), _limiter()
    req = _request("4.4.4.4", r)

    async def go():
        for n in range(4):
            await lim.attempt(req, account=f"u{n}@x.edu")
        await lim.attempt(req, account="u99@x.edu")

    with pytest.raises(TooManyRequestsError):
        asyncio.run(go())


def test_a_correct_password_does_not_reset_the_ip_counter():
    r, lim = _FakeRedis(), _limiter()
    req = _request("5.5.5.5", r)

    async def go():
        for n in range(4):
            await lim.attempt(req, account=f"u{n}@x.edu")
        await lim.attempt(req, account="known@x.edu")  # sprayer knows one password
        await lim.succeeded(req, account="known@x.edu")

    with pytest.raises(TooManyRequestsError):
        asyncio.run(go())


def test_guesses_sent_at_once_do_not_all_get_through():
    """The race: 30 guesses fired together used to read the same count (0) and
    all reach the password check. Now only the account's allowance does."""
    r, lim = _FakeRedis(), _limiter()
    checked: list[int] = []

    async def guess(i: int) -> None:
        await lim.attempt(_request(f"6.6.6.{i}", r), account="victim@x.edu")
        checked.append(i)  # stands for the password check; it fails

    async def go():
        return await asyncio.gather(*(guess(i) for i in range(30)), return_exceptions=True)

    results = asyncio.run(go())
    assert len(checked) == 3
    assert sum(isinstance(x, TooManyRequestsError) for x in results) == 27


def test_a_blocked_ip_does_not_lock_other_peoples_accounts():
    r, lim = _FakeRedis(), _limiter()
    req = _request("7.7.7.7", r)

    async def go():
        for n in range(4):
            await lim.attempt(req, account=f"u{n}@x.edu")
        for _ in range(5):
            with pytest.raises(TooManyRequestsError):
                await lim.attempt(req, account="bystander@x.edu")
        # The bystander, from their own address, is not locked out.
        await lim.attempt(_request("8.8.8.8", r), account="bystander@x.edu")

    asyncio.run(go())


def test_an_ipv6_client_is_counted_by_its_slash_64():
    """One IPv6 subscriber gets a /64 and can use a new address for every
    guess; counting single addresses gave them unlimited guesses."""
    r, lim = _FakeRedis(), _limiter()

    async def go():
        for n in range(4):
            await lim.attempt(_request(f"2409:40c2:1001:5a::{n + 1:x}", r), account=f"u{n}@x.edu")
        await lim.attempt(_request("2409:40c2:1001:5a:ffff::99", r), account="u9@x.edu")

    with pytest.raises(TooManyRequestsError):
        asyncio.run(go())


def test_ip_buckets():
    r = _FakeRedis()
    assert client_bucket(_request("2409:40c2:1001:5a::1", r)) == "2409:40c2:1001:5a::/64"
    assert client_bucket(_request("2409:40c2:1001:5a:1:2:3:4", r)) == "2409:40c2:1001:5a::/64"
    assert client_bucket(_request("2409:40c2:1001:5b::1", r)) != "2409:40c2:1001:5a::/64"
    assert client_bucket(_request("49.36.10.20", r)) == "49.36.10.20"
