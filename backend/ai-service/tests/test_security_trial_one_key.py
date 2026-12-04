"""Security regression: one person gets one trial, and leads cannot be flooded.

A user who sent their own access token in X-Skolar-Identity was counted as
``g:<id>``, and the same user without the header as ``u:<id>``: two buckets,
so every user had twice the free chats. And /assistant/lead, open to every
signed-in caller by design, had no throttle at all.
"""

from __future__ import annotations

import asyncio
import os
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace as NS

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import jwt  # noqa: E402
import pytest  # noqa: E402
from skolar_common.exceptions import TooManyRequestsError  # noqa: E402
from skolar_common.rbac import Principal  # noqa: E402

from app import trial  # noqa: E402
from app.api.routes import assistant  # noqa: E402

SECRET = "test-secret-key-0123456789abcdef"


def _token(sub: str, kind: str) -> str:
    now = datetime.now(UTC)
    return jwt.encode({"sub": sub, "type": kind, "iat": now,
                       "exp": now + timedelta(minutes=15)}, SECRET, algorithm="HS256")


def _who(user_id: str, header: str | None):
    req = NS(headers={trial.IDENTITY_HEADER: header} if header else {})
    return trial.identity_of(req, Principal(user_id=user_id, school_id="s"),
                             secret=SECRET, algorithm="HS256")


def test_a_user_with_or_without_the_header_is_one_bucket():
    with_header = _who("user-7", _token("user-7", "access"))
    without = _who("user-7", None)
    assert with_header.key == without.key == "u:user-7"
    assert with_header.verified


def test_demo_visitors_are_still_counted_apart():
    a = _who("shared-demo", _token("visitor:a", "identity"))
    b = _who("shared-demo", _token("visitor:b", "identity"))
    assert a.key == "v:visitor:a" and b.key == "v:visitor:b"


class _Redis:
    def __init__(self) -> None:
        self.n: dict[str, int] = {}

    async def incr(self, key):
        self.n[key] = self.n.get(key, 0) + 1
        return self.n[key]

    async def ttl(self, key):
        return 3600

    async def expire(self, key, seconds):
        pass


def test_the_lead_route_is_throttled():
    route = next(r for r in assistant.router.routes
                 if r.path == "/api/ai/assistant/lead" and "POST" in r.methods)
    assert assistant._lead_limit in [d.call for d in route.dependant.dependencies]

    redis = _Redis()
    req = NS(app=NS(state=NS(redis=redis)), client=NS(host="203.0.113.9"), headers={})
    for _ in range(assistant._lead_limit.times):
        asyncio.run(assistant._lead_limit(req))
    with pytest.raises(TooManyRequestsError, match="several times"):
        asyncio.run(assistant._lead_limit(req))
