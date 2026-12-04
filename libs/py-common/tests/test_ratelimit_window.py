"""A rate-limit window must be impossible to lose.

The limiter counted with INCR and opened the window with a separate EXPIRE,
sent only when the INCR came back 1. Anything that interrupted the pair left
the key with no expiry, and the count never returns to 1, so nothing ever set
one again — the counter simply never reset. Found in production as
``rl:login:127.0.0.1`` at 176 with TTL -1, past its limit of 60: every sign-in
on the platform answered "Rate limit exceeded" until the key was deleted by
hand.
"""
from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest
from skolar_common.exceptions import TooManyRequestsError
from skolar_common.ratelimit import FailureLimiter, RateLimiter, client_identity


class FakeRedis:
    """Enough Redis to tell "no expiry" (-1) from "has one"."""

    def __init__(self) -> None:
        self.counts: dict[str, int] = {}
        self.ttls: dict[str, int] = {}

    async def get(self, k):
        return self.counts.get(k)

    async def incr(self, k):
        self.counts[k] = self.counts.get(k, 0) + 1
        return self.counts[k]

    async def expire(self, k, seconds):
        self.ttls[k] = seconds
        return True

    async def ttl(self, k):
        if k not in self.counts:
            return -2
        return self.ttls.get(k, -1)

    async def delete(self, k):
        self.counts.pop(k, None)
        self.ttls.pop(k, None)


def _request(redis: FakeRedis, ip: str = "1.2.3.4"):
    return SimpleNamespace(
        headers={"x-forwarded-for": ip},
        client=None,
        app=SimpleNamespace(state=SimpleNamespace(redis=redis)),
    )


def test_first_hit_opens_the_window():
    limiter, r = RateLimiter(times=3, seconds=60, scope="t"), FakeRedis()
    asyncio.run(limiter(_request(r)))
    assert r.ttls["rl:t:1.2.3.4"] == 60


def test_a_counter_left_without_an_expiry_is_given_one():
    """The outage, in one test: a key stranded over its limit must not block
    for ever — the next request restores the window instead of 429-ing on a
    counter that can never drain."""
    limiter, r = RateLimiter(times=60, seconds=60, scope="login"), FakeRedis()
    key = "rl:login:1.2.3.4"
    r.counts[key] = 176  # what INCR left behind
    # no entry in r.ttls: TTL -1, the key never expires

    with pytest.raises(TooManyRequestsError):
        asyncio.run(limiter(_request(r)))

    # It still refused this request — it is genuinely over the limit — but the
    # window is open now, so the count drains instead of standing at 176 for ever.
    assert r.ttls[key] == 60


def test_an_interrupted_pair_is_repaired_by_the_next_request():
    limiter, r = RateLimiter(times=3, seconds=60, scope="t"), FakeRedis()
    key = "rl:t:1.2.3.4"
    r.counts[key] = 1  # INCR landed, the process died before the EXPIRE

    asyncio.run(limiter(_request(r)))
    assert r.ttls[key] == 60


def test_strikes_left_without_an_expiry_do_not_lock_out_for_ever():
    """Worse on this path than on the counter: a refused attempt is all that
    ever touches a locked key, so it must be the one that repairs it."""
    lim = FailureLimiter(scope="login", ip_failures=20, ip_seconds=300,
                         account_failures=10, account_seconds=900)
    r = FakeRedis()
    acct_key = "rlf:login:acct:head@x.edu"
    r.counts[acct_key] = 10  # at the limit, and with no expiry

    with pytest.raises(TooManyRequestsError):
        asyncio.run(lim.attempt(_request(r), account="head@x.edu"))

    assert r.ttls[acct_key] == 900


def test_identity_is_the_hop_our_proxy_appended_not_the_one_the_caller_sent():
    # A caller who prefixes the header cannot choose whose allowance to spend.
    # (More cases in test_ratelimit_identity.py.)
    req = SimpleNamespace(headers={"x-forwarded-for": "8.8.4.4, 49.36.10.20"},
                          client=None, app=None)
    assert client_identity(req) == "49.36.10.20"


def test_identity_falls_back_to_the_peer():
    req = SimpleNamespace(headers={}, client=SimpleNamespace(host="10.0.0.2"), app=None)
    assert client_identity(req) == "10.0.0.2"
