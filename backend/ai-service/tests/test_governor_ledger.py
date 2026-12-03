"""The governor's ledger: every call is a row, including the ones it refuses.

AI spec §2.1 ("RECORD — every call lands in the usage ledger, including
refusals"), §3 ("Usage row written on success, on error and on refusal") and §9
("Refusals and errors are kept because 'why did AI stop for this school' must be
answerable"). The refusals that matter most are the ones a school server decides
itself — a group its plan leaves out, an allowance spent, a feature on the
won't-build list — because those never reach the gateway that would record them.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.boundaries import ProhibitedFeatureError  # noqa: E402
from app.governor import Governor  # noqa: E402
from app.llm import AiRefused  # noqa: E402

SCHOOL = "11111111-1111-1111-1111-111111111111"


class _Settings:
    ai_model = "gpt-5"
    ai_model_small = "gpt-5-mini"
    ai_price_table = "gpt-5:1:2"
    ai_cache_ttl_seconds = 60
    ai_monthly_budget_per_school = 0


def _governor(rows: list[dict], *, policy_fn=None) -> Governor:
    async def record(**row):
        rows.append(row)

    return Governor(settings=_Settings(), record=record, policy_fn=policy_fn)


async def _ok_call(model):
    return "an answer", 10, 20


async def _fallback():
    return "offline answer"


@pytest.mark.asyncio
async def test_success_writes_an_ok_row():
    rows: list[dict] = []
    text, decision = await _governor(rows).run(
        feature="teacher.assignment", school_id=SCHOOL, payload={"t": 1},
        call=_ok_call, fallback=_fallback, cacheable=False,
    )
    assert text == "an answer"
    assert decision.status == "ok"
    assert len(rows) == 1
    assert rows[0]["status"] == "ok"
    assert rows[0]["error"] is None
    assert rows[0]["tokens_in"] == 10 and rows[0]["tokens_out"] == 20


@pytest.mark.asyncio
async def test_plan_refusal_writes_a_refused_row_and_calls_no_provider():
    rows: list[dict] = []
    called = False

    async def call(model):
        nonlocal called
        called = True
        return "should never happen", 1, 1

    async def policy(school_id, feature, actor_id):
        return (403, "ai_feature_off", "AI assignment check is not included in this school's plan.")

    with pytest.raises(AiRefused) as exc:
        await _governor(rows, policy_fn=policy).run(
            feature="grading", school_id=SCHOOL, payload={}, call=call,
            fallback=_fallback, cacheable=False, actor_id="teacher-1",
        )
    assert exc.value.code == "ai_feature_off"
    assert called is False, "a refused call must not reach a provider"
    assert len(rows) == 1
    row = rows[0]
    assert row["status"] == "refused"
    assert row["provider"] == "refused"
    assert row["cost_micros"] == 0
    assert "ai_feature_off" in row["error"]
    assert "not included in this school's plan" in row["error"]
    assert row["actor_id"] == "teacher-1"
    assert row["feature"] == "grading"
    assert row["school_id"] == SCHOOL


@pytest.mark.asyncio
async def test_boundary_refusal_writes_a_row_before_a_prompt_exists():
    rows: list[dict] = []
    with pytest.raises(ProhibitedFeatureError):
        await _governor(rows).run(
            feature="behaviour_score", school_id=SCHOOL, payload={},
            call=_ok_call, fallback=_fallback, cacheable=False,
        )
    assert len(rows) == 1
    assert rows[0]["status"] == "refused"
    assert "ai_prohibited" in rows[0]["error"]


@pytest.mark.asyncio
async def test_provider_failure_writes_an_error_row_and_still_answers():
    rows: list[dict] = []

    async def boom(model):
        raise RuntimeError("provider is down")

    text, decision = await _governor(rows).run(
        feature="tutor_answer", school_id=SCHOOL, payload={}, call=boom,
        fallback=_fallback, cacheable=False,
    )
    assert text == "offline answer", "a provider outage degrades, it does not fail"
    assert decision.status == "error"
    assert rows[0]["status"] == "error"
    assert "provider is down" in rows[0]["error"]


@pytest.mark.asyncio
async def test_stream_refusal_writes_a_row():
    rows: list[dict] = []

    async def policy(school_id, feature, actor_id):
        return (429, "ai_over_budget", "This school's AI budget for the month is used up.")

    async def call(model):
        yield "never"
        raise AssertionError("a refused stream must not reach a provider")

    with pytest.raises(AiRefused):
        async for _ in _governor(rows, policy_fn=policy).stream(
            feature="tutor.lesson", school_id=SCHOOL, payload={}, call=call,
            fallback=_fallback, cacheable=False,
        ):
            pass
    assert len(rows) == 1
    assert rows[0]["status"] == "refused"
    assert "ai_over_budget" in rows[0]["error"]
