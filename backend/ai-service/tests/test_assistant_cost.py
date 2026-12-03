"""The assistant's cost accounting: what the SDK reports is what gets recorded.

This is the half of the credit system the user never sees. One credit is one
question, but a question is billed at three input rates at once (fresh,
cache-write, cache-read), so what a credit COSTS has to come from the provider's
own total rather than a flat per-million rate — and it has to reach ``ai_usage``,
which for a year it did not.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import asyncio  # noqa: E402

from app.governor import Governor  # noqa: E402
from app.portal_agent import Usage, _usage_of  # noqa: E402


class _Settings:
    ai_price_table = "claude-opus-5:15:75"
    ai_monthly_budget_per_school = 0.0
    ai_cache_ttl_seconds = 60
    ai_model = "claude-opus-5"
    ai_model_small = "claude-haiku-4-5"


class _Result:
    """Stands in for the SDK's terminal ResultMessage."""

    def __init__(self, usage, cost):
        self.usage = usage
        self.total_cost_usd = cost


# ------------------------------------------------------------- usage read ----

def test_every_billed_input_token_is_counted_not_just_the_uncached_ones():
    """The real shape of an agent turn: 4 fresh, 623 written, 4,960 read."""
    u = _usage_of(_Result(
        {"input_tokens": 4, "cache_creation_input_tokens": 623,
         "cache_read_input_tokens": 4960, "output_tokens": 68},
        0.011378,
    ))
    assert u.tokens_in == 5587          # not 4
    assert u.tokens_out == 68
    assert u.cost_micros == 11378


def test_a_run_that_reports_no_cost_records_zero_rather_than_guessing():
    u = _usage_of(_Result({"input_tokens": 10, "output_tokens": 5}, None))
    assert u.cost_micros == 0
    assert u.tokens_in == 10


def test_missing_usage_is_not_a_crash():
    assert _usage_of(_Result(None, None)) == Usage()


# --------------------------------------------------------------- governor ----

def _run(coro):
    return asyncio.run(coro)


def test_the_providers_own_price_beats_the_rate_table():
    """A flat per-million rate cannot price a request that is 88% cache-read."""
    rows = []

    async def record(**row):
        rows.append(row)

    gov = Governor(settings=_Settings(), record=record)

    async def call(model):
        return "ok", 5587, 68, 11378        # the measured figures

    async def fallback():
        return "offline"

    text, decision = _run(gov.run(
        feature="assistant:principal", school_id="s1",
        payload={}, call=call, fallback=fallback, cacheable=False,
        actor_id="g:person-1", model_override="claude-opus-5",
    ))
    assert text == "ok"
    # The table would have said 5587/1e6*15 + 68/1e6*75 = ~89 micros. Wrong by 127x.
    assert decision.cost_micros == 11378
    assert rows and rows[0]["cost_micros"] == 11378
    assert rows[0]["actor_id"] == "g:person-1"


def test_the_assistant_names_its_own_model_so_the_ledger_is_not_a_lie():
    """Routing would pick the gpt-* name; the assistant does not run on it."""
    rows = []

    async def record(**row):
        rows.append(row)

    gov = Governor(settings=_Settings(), record=record,
                   large_model="gpt-4o", small_model="gpt-4o")

    async def call(model):
        assert model == "claude-opus-5"     # what actually gets called
        return "ok", 1, 1, 5

    async def fallback():
        return "offline"

    _run(gov.run(feature="assistant:student", school_id="s1", payload={},
                 call=call, fallback=fallback, cacheable=False,
                 model_override="claude-opus-5"))
    assert rows[0]["model"] == "claude-opus-5"


def test_a_three_tuple_caller_still_works():
    """Every other feature returns (text, in, out) and must keep doing so."""
    gov = Governor(settings=_Settings())

    async def call(model):
        return "ok", 1_000_000, 0

    async def fallback():
        return "offline"

    # A large-model feature, so it prices from the table entry above.
    _, decision = _run(gov.run(feature="report_draft", school_id="s1", payload={},
                               call=call, fallback=fallback, cacheable=False))
    assert decision.model == "claude-opus-5"
    # 1M input tokens at 15 per million = 15 units, and the column is micros.
    assert decision.cost_micros == 15_000_000


def test_an_exhausted_budget_degrades_instead_of_failing():
    class _Capped(_Settings):
        ai_monthly_budget_per_school = 1.0      # 1 unit = 1_000_000 micros

    async def spend(school_id):
        return 2_000_000                        # already double the cap

    gov = Governor(settings=_Capped(), spend_fn=spend)

    async def call(model):
        raise AssertionError("must not reach the provider when over budget")

    async def fallback():
        return "budget used up"

    text, decision = _run(gov.run(feature="assistant:principal", school_id="s1",
                                  payload={}, call=call, fallback=fallback,
                                  cacheable=False, model_override="claude-opus-5"))
    assert text == "budget used up"
    assert decision.degraded
