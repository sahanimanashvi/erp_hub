"""Security regression: one person cannot call the paid AI routes without limit.

The plan's allowance caps a school's month, but nothing capped one person: a
script holding a student's token could call the lesson, voice or picture
routes in a loop and spend the school's month (or, with no allowance set, run
the bill up) in an afternoon. Each paid route now counts calls per user, per
minute and per day.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace as NS

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from skolar_common.exceptions import TooManyRequestsError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

from app.api import ratelimit  # noqa: E402
from app.api.routes import assistant, board, grading, lesson, teacher, tutor  # noqa: E402


class _Redis:
    """INCR / TTL / EXPIRE in memory: the three commands the counter uses."""

    def __init__(self) -> None:
        self.n: dict[str, int] = {}
        self.ttls: dict[str, int] = {}

    async def incr(self, key):
        self.n[key] = self.n.get(key, 0) + 1
        return self.n[key]

    async def ttl(self, key):
        return self.ttls.get(key, -1)

    async def expire(self, key, seconds):
        self.ttls[key] = seconds


class _Down:
    async def incr(self, key):
        raise ConnectionError("redis is down")


def _req(redis) -> NS:
    return NS(app=NS(state=NS(redis=redis)))


def _student() -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4()), role=Role.STUDENT)


def _hit(limiter, redis, who) -> None:
    asyncio.run(limiter(_req(redis), principal=who))


def test_the_next_call_past_the_minute_limit_is_refused():
    limiter = ratelimit.UserRateLimiter(scope="t", per_minute=3, per_day=100)
    redis, me = _Redis(), _student()
    for _ in range(3):
        _hit(limiter, redis, me)
    with pytest.raises(TooManyRequestsError, match="too quickly") as err:
        _hit(limiter, redis, me)
    assert err.value.details["retry_after"] == 60


def test_one_person_at_the_limit_does_not_stop_the_next():
    limiter = ratelimit.UserRateLimiter(scope="t", per_minute=1, per_day=100)
    redis, me = _Redis(), _student()
    _hit(limiter, redis, me)
    with pytest.raises(TooManyRequestsError):
        _hit(limiter, redis, me)
    _hit(limiter, redis, _student())        # a classmate is unaffected


def test_the_day_limit_holds_too():
    limiter = ratelimit.UserRateLimiter(scope="t", per_minute=100, per_day=2)
    redis, me = _Redis(), _student()
    _hit(limiter, redis, me)
    _hit(limiter, redis, me)
    with pytest.raises(TooManyRequestsError, match="today's limit"):
        _hit(limiter, redis, me)


def test_calls_refused_in_one_minute_are_not_taken_off_the_day():
    limiter = ratelimit.UserRateLimiter(scope="t", per_minute=1, per_day=100)
    redis, me = _Redis(), _student()
    _hit(limiter, redis, me)
    for _ in range(5):
        with pytest.raises(TooManyRequestsError):
            _hit(limiter, redis, me)
    assert redis.n[f"rl:ai:t:d:{me.user_id}"] == 1


def test_a_redis_outage_fails_open():
    limiter = ratelimit.UserRateLimiter(scope="t", per_minute=1, per_day=1)
    me = _student()
    for _ in range(3):
        _hit(limiter, _Down(), me)
        _hit(limiter, None, me)


def test_zero_turns_a_limit_off():
    limiter = ratelimit.UserRateLimiter(scope="t", per_minute=0, per_day=0)
    redis, me = _Redis(), _student()
    for _ in range(50):
        _hit(limiter, redis, me)


def test_the_defaults_are_generous_but_set():
    from app.settings import AiSettings

    s = AiSettings()
    assert s.ai_user_per_minute == 20 and s.ai_user_per_day == 300
    assert 0 < s.ai_picture_per_minute <= s.ai_user_per_minute
    assert s.ai_grading_per_minute >= 60


@pytest.mark.parametrize("router, path, limiter", [
    (tutor.router, "/api/ai/tutor/ask", ratelimit.tutor),
    (lesson.router, "/api/ai/tutor/lesson", ratelimit.tutor),
    (lesson.router, "/api/ai/tutor/lesson/stream", ratelimit.tutor),
    (lesson.router, "/api/ai/tutor/speech", ratelimit.speech),
    (lesson.router, "/api/ai/tutor/picture", ratelimit.picture),
    (assistant.router, "/api/ai/assistant/ask", ratelimit.assistant),
    (grading.router, "/api/ai/grade-homework", ratelimit.grading),
    (teacher.router, "/api/ai/teacher/generate", ratelimit.tools),
    (board.router, "/api/ai/board/notes", ratelimit.tools),
    (board.router, "/api/ai/board/lookup", ratelimit.tools),
])
def test_every_paid_route_is_limited(router, path, limiter):
    route = next(r for r in router.routes if r.path == path and "POST" in r.methods)
    assert limiter in [d.call for d in route.dependant.dependencies], path
