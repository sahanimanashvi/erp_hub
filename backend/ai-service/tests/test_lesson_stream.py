"""The streamed lesson: each step reaches the student as soon as it is written,
and the lesson it adds up to is the one /lesson would have given."""

from __future__ import annotations

import json
import os
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import pytest  # noqa: E402
from app import ai_context, lesson  # noqa: E402
from app.api.routes import lesson as route  # noqa: E402
from app.governor import Governor  # noqa: E402
from skolar_common.exceptions import AppError  # noqa: E402

from tests.test_lesson import _op  # noqa: E402

SCRIPT = {
    "title": 'Solving "x^2 - 5x + 6 = 0"',
    "steps": [
        {"say": "Write it down. Braces } and quotes \" in speech are fine.",
         "ops": [_op("title", text="Quadratics {part 1}"),
                 _op("math", latex="\\frac{a}{b} = x^2-5x+6")]},
        {"say": "", "ops": [_op("nonsense")]},  # dropped, as /lesson drops it
        {"say": "Split the middle term.", "ops": [_op("math", latex="x^2-2x-3x+6=0")]},
        {"say": "So x is 2 or 3.", "ops": [_op("write", text="x = 2, 3", color="blue")]},
    ],
    "check_question": "What are the roots of x^2 - 7x + 12?",
}
TEXT = json.dumps(SCRIPT)


def _pieces(text: str, size: int) -> list[str]:
    return [text[i:i + size] for i in range(0, len(text), size)]


@pytest.mark.parametrize("size", [1, 7, 64, len(TEXT)])
def test_the_scanner_finds_each_step_as_it_closes_however_the_text_arrives(size):
    scanner = lesson.StepScanner()
    seen: list[tuple[str, object]] = []
    written = ""
    for piece in _pieces(TEXT, size):
        written += piece
        for kind, value in scanner.feed(piece):
            seen.append((kind, value))
            if kind == "step":
                # Found no later than the text that closes it.
                assert json.dumps(value) in written
    assert seen[0] == ("title", SCRIPT["title"])
    assert [v for k, v in seen if k == "step"] == SCRIPT["steps"]


def test_step_one_is_found_before_the_rest_is_written():
    scanner = lesson.StepScanner()
    cut = TEXT.index('{"say": "", ')  # the second step has not begun
    found = scanner.feed(TEXT[:cut])
    assert [k for k, _ in found] == ["title", "step"]


def test_a_streamed_script_is_the_same_as_a_whole_one():
    builder = lesson.ScriptBuilder(pictures=False, selection=False)
    scanner = lesson.StepScanner()
    for piece in _pieces(TEXT, 5):
        for kind, value in scanner.feed(piece):
            if kind == "step":
                builder.step(value)
    assert builder.rest(SCRIPT) == []  # nothing left over
    assert builder.script(SCRIPT) == lesson.script_out(SCRIPT, pictures=False, selection=False)


def test_steps_the_scanner_missed_are_taken_from_the_finished_text():
    # A model that wrote the steps under another key order still teaches.
    builder = lesson.ScriptBuilder(pictures=False, selection=False)
    builder.step(SCRIPT["steps"][0])
    rest = builder.rest(SCRIPT)
    assert [s["say"] for s in rest] == ["Split the middle term.", "So x is 2 or 3."]


# ─── the route ───────────────────────────────────────────────────────────────
class _Settings:
    ai_model = "gpt-4o"
    ai_model_small = "gpt-4o-mini"
    ai_cache_ttl_seconds = 60
    ai_price_table = ""
    ai_monthly_budget_per_school = 0


class _Redis:
    def __init__(self):
        self.kv: dict[str, str] = {}

    async def get(self, k):
        return self.kv.get(k)

    async def set(self, k, v, ex=None):
        self.kv[k] = v


def _le(cacheable: bool = True):
    le = route._Lesson()
    le.school_id, le.code, le.label, le.voice = "s1", "en", "English", "en-IN"
    le.pictures, le.image, le.conv, le.context = False, None, None, []
    le.system, le.prompt, le.cacheable = "sys", "prompt", cacheable
    le.payload = {"q": "roots"}
    return le


@pytest.fixture
def wired(monkeypatch):
    """The route with its database and model replaced; returns what was recorded."""
    state = {"calls": 0, "saved": [], "records": [], "fail_after": None, "refuse": None}

    async def prepare(*_a):
        return _le()

    async def save(_db, _p, _body, _le, script):
        state["saved"].append(script)
        return "conv-1"

    async def stream(_provider, **_kw):
        state["calls"] += 1
        if state["refuse"]:
            raise state["refuse"]
        for i, piece in enumerate(_pieces(TEXT, 9)):
            if state["fail_after"] is not None and i >= state["fail_after"]:
                raise RuntimeError("connection reset")
            yield piece
        ai_context.record(900, 400, model="gpt-4o")

    async def record(**kw):
        state["records"].append(kw)

    monkeypatch.setattr(route, "_prepare", prepare)
    monkeypatch.setattr(route, "_save", save)
    monkeypatch.setattr(route.lesson, "stream", stream)
    state["governor"] = Governor(settings=_Settings(), redis=_Redis(), record=record)
    return state


async def _events(state) -> list[dict]:
    body = route.LessonIn(question="How do I find the roots?")
    p = SimpleNamespace(user_id="u1", school_id="s1", is_superadmin=False)
    resp = await route.teach_live(body, p, db=None, provider=None, governor=state["governor"])
    assert resp.media_type == "application/x-ndjson"
    return [json.loads(line) async for line in resp.body_iterator]


async def test_the_lesson_arrives_a_step_at_a_time_and_is_kept(wired):
    events = await _events(wired)
    kinds = [e["type"] for e in events]
    assert kinds == ["lesson", "title", "step", "step", "step", "done"]
    whole = lesson.script_out(SCRIPT, pictures=False, selection=False)
    assert [e["step"] for e in events if e["type"] == "step"] == whole["steps"]
    assert events[-1] == {"type": "done", "title": whole["title"],
                          "check_question": whole["check_question"],
                          "conversation_id": "conv-1"}
    assert wired["saved"] == [whole]
    (rec,) = wired["records"]
    assert (rec["tokens_in"], rec["tokens_out"], rec["cached"]) == (900, 400, False)


async def test_the_same_question_is_taught_from_the_cache_the_second_time(wired):
    await _events(wired)
    again = await _events(wired)
    assert wired["calls"] == 1
    assert [e["type"] for e in again].count("step") == 3
    assert wired["records"][-1]["cached"] is True


async def test_a_refusal_before_anything_is_written_is_an_ordinary_error(wired):
    wired["refuse"] = AppError("AI pictures are not included in your school's plan.")
    with pytest.raises(AppError, match="not included"):
        await _events(wired)


async def test_a_stream_that_breaks_part_way_keeps_its_steps_and_says_so(wired):
    wired["fail_after"] = TEXT.index('{"say": "", ') // 9 + 1  # just after step one
    events = await _events(wired)
    assert events[-1]["type"] == "error" and "part-way" in events[-1]["message"]
    assert [e["type"] for e in events].count("step") == 1
    assert wired["saved"] == []  # a broken lesson is not kept as if it were whole
    assert wired["records"][-1]["degraded"] is True


async def test_the_provider_reads_the_gateways_stream_and_records_its_usage():
    import httpx
    from app.llm import OpenAIProvider
    from openai import AsyncOpenAI

    sent = {}
    chunks = [{"id": "c", "object": "chat.completion.chunk", "created": 0, "model": "gpt-4o",
               "choices": [{"index": 0, "delta": {"content": p}}]} for p in _pieces(TEXT, 40)]
    chunks.append({"id": "c", "object": "chat.completion.chunk", "created": 0, "model": "gpt-4o",
                   "choices": [], "usage": {"prompt_tokens": 50, "completion_tokens": 20,
                                            "total_tokens": 70}})
    body = "".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n"

    def handler(request: httpx.Request) -> httpx.Response:
        sent["body"] = json.loads(request.content)
        sent["feature"] = request.headers.get("X-Skolar-Feature")
        return httpx.Response(200, text=body, headers={"content-type": "text/event-stream"})

    provider = OpenAIProvider(api_key="k", model="auto", name="gateway",
                              base_url="http://gw.test/v1/")
    provider._client = AsyncOpenAI(api_key="k", base_url="http://gw.test/v1/",
                                   http_client=httpx.AsyncClient(
                                       transport=httpx.MockTransport(handler)))
    token = ai_context.bind(feature="tutor.lesson")
    try:
        out = [p async for p in lesson.stream(provider, system="s", prompt="p", image=None,
                                              max_tokens=100)]
    finally:
        ai_context.reset(token)
    assert "".join(out) == TEXT
    assert sent["body"]["stream"] is True
    assert sent["body"]["stream_options"] == {"include_usage": True}
    assert sent["feature"] == "tutor.lesson"
    assert ai_context.last_usage() == (50, 20) and ai_context.last_model() == "gpt-4o"
