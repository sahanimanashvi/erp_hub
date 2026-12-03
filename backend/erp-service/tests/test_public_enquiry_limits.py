"""The public enquiry form cannot be used to pump messages (follow-up to BUG-53).

- POST /public/enquiry is limited per address: 5 per 10 minutes, 20 a day,
  answered 429 in plain words.
- The acknowledgement goes once per phone and once per e-mail per school per
  24 hours, and at most PER_SCHOOL_DAILY_CAP a day per school.
- A filled honeypot is answered as accepted and dropped.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app import enquiry_ack  # noqa: E402
from app.api.routes import admissions  # noqa: E402
from app.schemas import PublicEnquiryCreate  # noqa: E402


class FakeRedis:
    def __init__(self) -> None:
        self.kv: dict[str, int | str] = {}
        self.ttls: dict[str, int] = {}

    async def get(self, k):
        return self.kv.get(k)

    async def set(self, k, v, nx=False, ex=None):
        if nx and k in self.kv:
            return None
        self.kv[k] = v
        if ex:
            self.ttls[k] = ex
        return True

    async def incr(self, k):
        self.kv[k] = int(self.kv.get(k, 0)) + 1
        return self.kv[k]

    async def ttl(self, k):
        return self.ttls.get(k, -1)

    async def expire(self, k, s):
        self.ttls[k] = s


def _request(redis, ip="203.0.113.7"):
    return types.SimpleNamespace(app=types.SimpleNamespace(state=types.SimpleNamespace(redis=redis)),
                                 headers={}, client=types.SimpleNamespace(host=ip))


def test_the_public_route_carries_both_limits() -> None:
    route = next(r for r in admissions.router.routes if r.path.endswith("/public/enquiry"))
    limits = [d.dependency for d in route.dependencies]
    assert admissions._public_burst in limits and admissions._public_daily in limits
    assert (admissions._public_burst.times, admissions._public_burst.seconds) == (5, 600)
    assert (admissions._public_daily.times, admissions._public_daily.seconds) == (20, 86400)


def test_the_sixth_enquiry_in_ten_minutes_is_refused_in_words() -> None:
    redis = FakeRedis()
    req = _request(redis)
    for _ in range(5):
        asyncio.run(admissions._public_burst(req))
    with pytest.raises(AppError, match="Too many enquiries") as e:
        asyncio.run(admissions._public_burst(req))
    assert e.value.status_code == 429
    # Another address has its own allowance.
    asyncio.run(admissions._public_burst(_request(redis, ip="198.51.100.9")))


def test_one_acknowledgement_per_phone_and_email_per_day() -> None:
    redis = FakeRedis()
    first = asyncio.run(enquiry_ack.gate(redis, "s1", phone="+91 98765 43210", email="A@x.com"))
    assert first == ("+91 98765 43210", "A@x.com")
    again = asyncio.run(enquiry_ack.gate(redis, "s1", phone="9876543210", email="a@x.com"))
    assert again == (None, None)
    other_school = asyncio.run(enquiry_ack.gate(redis, "s2", phone="9876543210", email=None))
    assert other_school == ("9876543210", None)


def test_the_school_daily_cap_holds(monkeypatch) -> None:
    monkeypatch.setattr(enquiry_ack, "PER_SCHOOL_DAILY_CAP", 3)
    redis = FakeRedis()
    sent = [asyncio.run(enquiry_ack.gate(redis, "s1", phone=f"98765000{i:02d}", email=None))[0] for i in range(5)]
    assert sum(1 for p in sent if p) == 3


def test_no_store_means_no_message() -> None:
    assert asyncio.run(enquiry_ack.gate(None, "s1", phone="9876543210", email="a@x.com")) == (None, None)


def test_a_filled_honeypot_is_accepted_and_dropped() -> None:
    class NoDb:
        async def execute(self, *_a, **_k):
            raise AssertionError("a honeypot submission touched the database")

    body = PublicEnquiryCreate(school_slug="green-valley", applicant_name="Bot Child", company="Acme Ltd")
    out = asyncio.run(admissions.public_enquiry(body, types.SimpleNamespace(), _request(FakeRedis()), NoDb()))
    assert out["message"] == "Enquiry submitted"
