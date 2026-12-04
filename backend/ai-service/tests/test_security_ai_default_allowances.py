"""Security regression: a school with no plan pushed is not unmetered.

When the control plane had not pushed a plan to a school, this server applied
no token allowance at all, so a server calling a provider directly spent
without limit until someone set one. It now holds such a school to the
platform's default allowances. And marking, billed to the teacher who set the
task, counts against the school's allowance but not the teacher's own.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app import school_policy  # noqa: E402
from app.settings import AiSettings  # noqa: E402

SCHOOL = str(uuid.uuid4())


class _Row:
    def first(self):
        return None          # schools.ai_policy is NULL: no plan pushed


class _Session:
    def __init__(self, used: int) -> None:
        self.used = used
        self.sums: list[str] = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_a):
        return False

    async def execute(self, *_a, **_k):
        return _Row()

    async def scalar(self, q):
        c = q.compile()
        self.sums.append((str(c), set(map(str, c.params.values()))))
        return self.used


def _check(used: int, *, enforce_tokens: bool, feature: str = "assistant:student"):
    session = _Session(used)
    check = school_policy.checker(lambda: session, enforce_tokens=enforce_tokens)
    return asyncio.run(check(SCHOOL, feature, "actor-1")), session


def test_the_defaults_are_set():
    s = AiSettings()
    assert (s.ai_default_monthly_tokens, s.ai_default_user_monthly_tokens) == (5_000_000, 200_000)


def test_a_school_with_no_plan_is_held_to_the_default_allowance():
    no, _ = _check(5_000_000, enforce_tokens=True)
    assert no is not None and no[1] == "ai_token_limit"


def test_under_the_default_it_runs():
    no, _ = _check(1_000, enforce_tokens=True)
    assert no is None


def test_behind_the_gateway_the_control_plane_counts_instead():
    no, session = _check(10**12, enforce_tokens=False)
    assert no is None and session.sums == []


def test_marking_is_the_schools_spend_not_the_teachers():
    pol = {"enabled": True, "monthly_tokens": 1000, "user_monthly_tokens": 100}
    assert school_policy.refusal(pol, "grading", school_used=10, user_used=500) is None
    assert school_policy.refusal(pol, "grading", school_used=1000)[1] == "ai_token_limit"
    assert school_policy.refusal(pol, "assistant:teacher", user_used=100)[1] == "ai_user_token_limit"


def test_a_persons_own_use_leaves_out_marking():
    _, session = _check(0, enforce_tokens=True)
    personal = [(sql, params) for sql, params in session.sums if "actor_id" in sql]
    assert personal
    assert all("ai_usage.feature !=" in sql and "grading" in params for sql, params in personal)
