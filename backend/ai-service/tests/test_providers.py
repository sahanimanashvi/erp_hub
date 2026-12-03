"""The provider layer: which backend runs, how a request is adapted, who is billed.

OpenAI is the platform default, Gemini and the central AI gateway ride the same
OpenAI-compatible client, and every call's token counts are recorded per request
rather than on the shared provider object.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import asyncio  # noqa: E402
from types import SimpleNamespace  # noqa: E402

import pytest  # noqa: E402
from app import ai_context  # noqa: E402
from app.governor import Governor  # noqa: E402
from app.llm import (  # noqa: E402
    AiRefused,
    AnthropicProvider,
    MockProvider,
    OpenAIProvider,
    build_provider,
    model_pair,
    openai_client,
    parse_json_object,
)
from app.settings import AiSettings  # noqa: E402
from skolar_common.llm_compat import adapt_request, usage_of  # noqa: E402


def _settings(**kw) -> AiSettings:
    base = {"openai_api_key": "", "gemini_api_key": "", "anthropic_api_key": "",
            "ai_gateway_url": "", "ai_gateway_key": "", "ai_provider": "auto"}
    base.update(kw)
    return AiSettings(**base)


# ------------------------------------------------------------ selection ----
def test_openai_is_the_default_when_several_keys_are_set():
    p = build_provider(_settings(openai_api_key="sk", gemini_api_key="g", anthropic_api_key="a"))
    assert isinstance(p, OpenAIProvider) and p.name == "openai"


def test_gemini_runs_on_the_openai_compatible_endpoint():
    p = build_provider(_settings(gemini_api_key="g"))
    assert p.name == "gemini"
    assert "generativelanguage.googleapis.com" in str(p.raw.base_url)
    assert model_pair(p, _settings())[0].startswith("gemini")


def test_the_gateway_wins_and_holds_no_provider_key():
    p = build_provider(_settings(ai_gateway_url="http://cp/api/cp/ai/v1", ai_gateway_key="cell",
                                 openai_api_key="sk"))
    assert p.name == "gateway" and p.model == "auto"
    assert str(p.raw.base_url).startswith("http://cp/api/cp/ai/v1")
    assert model_pair(p, _settings()) == ("auto", "auto")


def test_a_named_provider_without_its_key_does_not_bill_another():
    p = build_provider(_settings(ai_provider="gemini", openai_api_key="sk"))
    assert isinstance(p, MockProvider)


def test_claude_is_still_available_when_chosen():
    p = build_provider(_settings(ai_provider="anthropic", anthropic_api_key="a",
                                 openai_api_key="sk"))
    assert isinstance(p, AnthropicProvider)
    assert openai_client(p) is None


# ------------------------------------------------------------ adaptation ----
_REQ = {
    "model": "m",
    "max_completion_tokens": 100,
    "messages": [{"role": "system", "content": "Be brief."}, {"role": "user", "content": "hi"}],
    "response_format": {"type": "json_schema",
                        "json_schema": {"name": "x", "strict": True, "schema": {
                            "type": "object", "properties": {"a": {"type": "string"}}}}},
}


def test_openai_keeps_the_strict_schema():
    assert adapt_request("openai", _REQ) == _REQ


def test_gemini_gets_json_object_and_the_schema_in_the_prompt():
    out = adapt_request("gemini", _REQ)
    assert out["response_format"] == {"type": "json_object"}
    assert out["max_tokens"] == 100 and "max_completion_tokens" not in out
    assert out["messages"][0]["content"].startswith("Be brief.")
    assert '"a"' in out["messages"][0]["content"]
    # The caller's own payload is untouched.
    assert _REQ["response_format"]["type"] == "json_schema"


def test_usage_is_read_from_objects_and_dicts():
    assert usage_of({"usage": {"prompt_tokens": 3, "completion_tokens": 4}}) == (3, 4)
    resp = SimpleNamespace(usage=SimpleNamespace(prompt_tokens=5, completion_tokens=6))
    assert usage_of(resp) == (5, 6)
    assert usage_of({}) == (0, 0)


def test_a_fenced_json_reply_is_still_read():
    assert parse_json_object('Here you go:\n```json\n{"a": 1}\n```') == {"a": 1}
    with pytest.raises(ValueError):
        parse_json_object("no json here")


# ------------------------------------------------------ per-request usage ----
class _FakeCompletions:
    def __init__(self, tokens, model="gpt-4o-2024-08-06"):
        self.tokens, self.model, self.seen = tokens, model, []

    async def create(self, **kw):
        self.seen.append(kw)
        await asyncio.sleep(0.01 * self.tokens[0] % 3)
        return SimpleNamespace(
            model=self.model,
            usage=SimpleNamespace(prompt_tokens=self.tokens[0], completion_tokens=self.tokens[1]),
            choices=[SimpleNamespace(message=SimpleNamespace(
                content="ok", refusal=None, tool_calls=None))],
        )


def _provider(tokens, name="openai", model="gpt-4o"):
    p = OpenAIProvider(api_key="x", model=model, name=name, base_url="http://x/")
    fake = _FakeCompletions(tokens)
    p._client = SimpleNamespace(chat=SimpleNamespace(completions=fake))
    return p, fake


def test_two_requests_in_flight_do_not_share_token_counts():
    async def one(tokens):
        p, _ = _provider(tokens)
        await p._complete(system="s", prompt="p", max_tokens=10)
        return p.last_usage

    async def both():
        return await asyncio.gather(
            asyncio.create_task(one((11, 1))), asyncio.create_task(one((22, 2))))

    assert asyncio.run(both()) == [(11, 1), (22, 2)]


def test_gateway_calls_carry_the_caller():
    async def run():
        p, fake = _provider((1, 1), name="gateway", model="auto")
        ai_context.bind(school_id="s1", user_id="u1", role="teacher", feature="quiz")
        await p._complete(system="s", prompt="p", max_tokens=10)
        return fake.seen[0]

    sent = asyncio.run(run())
    assert sent["extra_headers"] == {"X-Skolar-School": "s1", "X-Skolar-User": "u1",
                                     "X-Skolar-Role": "teacher", "X-Skolar-Feature": "quiz"}


def test_direct_calls_send_no_caller_headers():
    async def run():
        p, fake = _provider((1, 1))
        ai_context.bind(school_id="s1", user_id="u1")
        await p._complete(system="s", prompt="p", max_tokens=10)
        return fake.seen[0]

    assert asyncio.run(run())["extra_headers"] is None


# ----------------------------------------------------------- refusals ----
def test_a_gateway_limit_becomes_a_readable_refusal():
    exc = SimpleNamespace(status_code=429, body={
        "code": "ai_token_limit", "message": "Your school has used this month's AI allowance."})
    r = AiRefused.from_gateway(exc)
    assert r is not None and r.status == 429 and "allowance" in str(r)
    # An ordinary provider error is not a refusal.
    assert AiRefused.from_gateway(SimpleNamespace(status_code=500, body={})) is None


# ------------------------------------------------ governor + real model ----
class _GovSettings:
    ai_price_table = ""
    ai_monthly_budget_per_school = 0.0
    ai_cache_ttl_seconds = 60
    ai_model = "claude-opus-5"
    ai_model_small = "claude-haiku-4-5"


def test_behind_the_gateway_the_ledger_names_the_model_that_answered():
    rows = []

    async def record(**row):
        rows.append(row)

    async def run():
        gov = Governor(settings=_GovSettings(), record=record,
                       large_model="auto", small_model="auto")

        async def call(model):
            assert model == "auto"
            ai_context.record(10, 5, model="gpt-4o-mini")
            return "text", 10, 5

        async def fallback():
            return "offline"

        return await gov.run(feature="quiz", school_id="s", payload={}, call=call,
                             fallback=fallback, cacheable=False)

    _, decision = asyncio.run(run())
    assert decision.model == "gpt-4o-mini"
    assert rows[0]["model"] == "gpt-4o-mini" and rows[0]["tokens_in"] == 10


def test_a_direct_call_keeps_the_price_table_name():
    async def run():
        gov = Governor(settings=_GovSettings(), large_model="gpt-4o", small_model="gpt-4o")

        async def call(model):
            ai_context.record(1, 1, model="gpt-4o-2024-08-06")
            return "t", 1, 1

        async def fallback():
            return "o"

        return await gov.run(feature="quiz", school_id="s", payload={}, call=call,
                             fallback=fallback, cacheable=False)

    assert asyncio.run(run())[1].model == "gpt-4o"
