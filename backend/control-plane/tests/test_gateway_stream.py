"""A streamed chat through the gateway: relayed as it arrives, metered when it ends."""

from __future__ import annotations

import json

import httpx
import pytest
from app import gateway
from app.models import AiModel, AiRoute

from tests.test_gateway_media import DEPLOYMENT, FakeDb, _headers, _model, _school_rows


def _sse(*chunks: dict) -> bytes:
    return b"".join(f"data: {json.dumps(c)}\n\n".encode() for c in chunks) + b"data: [DONE]\n\n"


def _rows(primary: AiModel, fallback: AiModel | None = None) -> dict:
    route = AiRoute(feature="tutor", primary_model_id=primary.id,
                    fallback_model_id=fallback.id if fallback else None)
    rows = {**_school_rows(["tutor"]), (AiRoute, "tutor"): route, (AiModel, primary.id): primary}
    if fallback:
        rows[(AiModel, fallback.id)] = fallback
    return rows


class CommitDb(FakeDb):
    committed = 0

    async def commit(self) -> None:
        self.committed += 1


@pytest.fixture
def provider(monkeypatch):
    """Answers every provider call with ``provider.reply(request)``; keeps what was sent."""
    state = {"sent": [], "reply": None}
    real = httpx.AsyncClient

    def handler(request: httpx.Request) -> httpx.Response:
        state["sent"].append((str(request.url), json.loads(request.content)))
        return state["reply"](request)

    monkeypatch.setattr(gateway.httpx, "AsyncClient",
                        lambda **kw: real(transport=httpx.MockTransport(handler), **kw))

    async def key(_db, provider):
        return "sk-test", gateway.BASE_URLS[provider]

    monkeypatch.setattr(gateway, "provider_key", key)
    return state


async def _collect(relay: gateway.Relay) -> list[dict | str]:
    out = []
    async for raw in relay.chunks():
        data = raw.decode().removeprefix("data: ").strip()
        out.append(data if data == "[DONE]" else json.loads(data))
    return out


async def test_a_streamed_answer_is_relayed_renamed_and_metered(provider):
    gpt = _model("openai", "gpt-4o")
    provider["reply"] = lambda _r: httpx.Response(200, content=_sse(
        {"model": "gpt-4o-2024-08-06", "choices": [{"delta": {"content": '{"ti'}}]},
        {"model": "gpt-4o-2024-08-06", "choices": [{"delta": {"content": 'tle":1}'}}]},
        {"model": "gpt-4o-2024-08-06", "choices": [],
         "usage": {"prompt_tokens": 120, "completion_tokens": 30}},
    ), headers={"content-type": "text/event-stream"})
    db = CommitDb(_rows(gpt))

    relay = await gateway.complete_stream(db, DEPLOYMENT, _headers("tutor.lesson"),
                                          {"messages": [], "stream": True})
    # Nothing is recorded until the stream has ended: its usage comes last.
    assert db.added == []
    chunks = await _collect(relay)

    assert "".join(c["choices"][0]["delta"]["content"] for c in chunks[:2]) == '{"title":1}'
    assert all(c["model"] == "gpt-4o" for c in chunks[:3]) and chunks[-1] == "[DONE]"
    url, sent = provider["sent"][0]
    assert url.endswith("/chat/completions") and sent["stream"] is True
    assert sent["stream_options"] == {"include_usage": True}
    (event,) = db.added
    assert (event.status, event.tokens_in, event.tokens_out) == ("ok", 120, 30)
    assert event.model == "gpt-4o" and db.committed == 1


async def test_gemini_is_not_sent_the_openai_only_stream_option(provider):
    gemini = _model("gemini", "gemini-2.5-flash")
    provider["reply"] = lambda _r: httpx.Response(200, content=_sse(
        {"choices": [{"delta": {"content": "hi"}}]}))
    db = CommitDb(_rows(gemini))
    relay = await gateway.complete_stream(db, DEPLOYMENT, _headers("tutor.lesson"),
                                          {"messages": [], "stream": True,
                                           "stream_options": {"include_usage": True}})
    await _collect(relay)
    assert "stream_options" not in provider["sent"][0][1]


async def test_the_fallback_model_answers_when_the_first_refuses(provider):
    first, second = _model("openai", "gpt-4o"), _model("anthropic", "claude-sonnet-5")
    provider["reply"] = lambda r: (
        httpx.Response(429, text="slow down") if "openai" in str(r.url)
        else httpx.Response(200, content=_sse({"choices": [{"delta": {"content": "ok"}}]}))
    )
    db = CommitDb(_rows(first, second))
    relay = await gateway.complete_stream(db, DEPLOYMENT, _headers("tutor.lesson"),
                                          {"messages": [], "stream": True})
    assert relay.model is second
    chunks = await _collect(relay)
    assert chunks[0]["model"] == "claude-sonnet-5"


async def test_a_stream_no_model_will_open_is_refused_and_recorded(provider):
    gpt = _model("openai", "gpt-4o")
    provider["reply"] = lambda _r: httpx.Response(500, text="boom")
    db = CommitDb(_rows(gpt))
    with pytest.raises(gateway.GatewayError) as e:
        await gateway.complete_stream(db, DEPLOYMENT, _headers("tutor.lesson"),
                                      {"messages": [], "stream": True})
    assert e.value.code == "provider_error" and "500" in e.value.message
    (event,) = db.added
    assert event.status == "error"


async def test_a_plan_without_the_feature_is_refused_before_any_provider_call(provider):
    gpt = _model("openai", "gpt-4o")
    rows = _rows(gpt)
    rows.update(_school_rows(["reports"]))  # the plan leaves the tutor out
    with pytest.raises(gateway.GatewayError) as e:
        await gateway.complete_stream(CommitDb(rows), DEPLOYMENT, _headers("tutor.lesson"),
                                      {"messages": [], "stream": True})
    assert e.value.status == 403 and provider["sent"] == []

