"""Security regression: a plan's AI allowance is never unlimited by accident.

ai_monthly_tokens and ai_user_monthly_tokens defaulted to 0, and 0 meant "no
cap", so the seeded plans and any plan saved with the field empty gave their
schools unmetered AI. A plan now starts at 5M tokens a month per school and
200k per person, and "no limit" is -1, set on purpose.
"""

from __future__ import annotations

import asyncio
import os
from datetime import date
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import pytest  # noqa: E402
from pydantic import ValidationError  # noqa: E402

from app import gateway, policy  # noqa: E402
from app.api.routes.admin import PlanIO  # noqa: E402
from app.models import Plan  # noqa: E402

TODAY = date(2026, 12, 4)


def _plan(school, person):
    return SimpleNamespace(code="basic", ai_enabled=True, ai_features=[], ai_trial_chats=0,
                           ai_monthly_tokens=school, ai_user_monthly_tokens=person)


def _school(school=None, person=None):
    return SimpleNamespace(status="active", subscription_status="active", period_end=None,
                           ai_enabled_override=None, ai_monthly_tokens_override=school,
                           ai_user_monthly_tokens_override=person)


def _caps(plan, school=None):
    pol = policy.effective(plan=plan, school=school or _school(), today=TODAY)
    return pol.monthly_tokens, pol.user_monthly_tokens


def test_the_defaults():
    assert (policy.DEFAULT_MONTHLY_TOKENS, policy.DEFAULT_USER_MONTHLY_TOKENS) == (5_000_000, 200_000)


def test_a_plan_with_no_number_gets_the_defaults_not_unmetered_ai():
    assert _caps(_plan(0, 0)) == (5_000_000, 200_000)
    assert _caps(_plan(None, None)) == (5_000_000, 200_000)


def test_no_limit_is_an_explicit_minus_one():
    assert _caps(_plan(-1, -1)) == (0, 0)          # 0 = no cap, as pushed and enforced


def test_a_plans_own_numbers_and_a_schools_overrides_still_win():
    assert _caps(_plan(900, 90)) == (900, 90)
    assert _caps(_plan(900, 90), _school(50, 5)) == (50, 5)
    # A school's "No limit" in the console is 0, picked on purpose.
    assert _caps(_plan(900, 90), _school(0, 0)) == (0, 0)


def test_a_new_plan_starts_with_the_defaults():
    p = PlanIO(code="pilot", name="Pilot")
    assert (p.ai_monthly_tokens, p.ai_user_monthly_tokens) == (5_000_000, 200_000)
    assert Plan.__table__.c.ai_monthly_tokens.default.arg == 5_000_000
    assert Plan.__table__.c.ai_user_monthly_tokens.default.arg == 200_000


@pytest.mark.parametrize("field", ["ai_monthly_tokens", "ai_user_monthly_tokens"])
def test_zero_is_refused_and_minus_one_accepted(field):
    with pytest.raises(ValidationError, match="above 0, or -1 for no limit"):
        PlanIO(code="pilot", name="Pilot", **{field: 0})
    assert getattr(PlanIO(code="pilot", name="Pilot", **{field: -1}), field) == -1


def test_marking_counts_against_the_school_not_the_teacher():
    pol = policy.effective(plan=_plan(1000, 100), school=_school(), today=TODAY)
    # The ERP marks every hand-in under the teacher who set the task.
    assert policy.refusal(pol, "grading", school_used=10, user_used=500) is None
    assert policy.refusal(pol, "grading", school_used=1000, user_used=0)[1] == "ai_token_limit"
    assert policy.refusal(pol, "assistant", school_used=10, user_used=100)[1] == "ai_user_token_limit"


def test_a_persons_own_use_leaves_out_marking():
    seen = []

    class _Db:
        async def scalar(self, q):
            seen.append(str(q.compile(compile_kwargs={"literal_binds": True})))
            return 0

    asyncio.run(gateway.tokens_used(_Db(), school_id=None, user_id="u1"))
    assert "feature_group != 'grading'" in seen[0]
