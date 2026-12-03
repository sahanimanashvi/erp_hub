"""PAI-007 — the assistant quotes fees as they are.

Two problems were left after the cancelled-invoice fix. "(16 due)" beside rupee
figures came back as "₹16 due". And on a follow-up the model, which sees only earlier
replies' text, invented billed and paid without calling a tool: a new pair on every
ask, while the same question in a new conversation gave the page's exact figures.

A prompt can only ask, so a reply quoting figures with no tool behind it is thrown
away and the turn asked again with a tool required. These pin that with scripted
models; how a real model answers once it has the figures is for the re-test.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace as Row

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app import ai_context, assistant, llm, provider_assistant  # noqa: E402

CHILD = Row(id=uuid.uuid4(), section_id=uuid.uuid4(), first_name="QA Student", last_name="One")


class _Result:
    def __init__(self, row):
        self._row = row

    def first(self):
        return self._row


class _Db:
    def __init__(self, row):
        self.row = row

    async def execute(self, *_a, **_k):
        return _Result(self.row)


def _fees(monkeypatch, due):
    async def children(_db, _p):
        return [CHILD]

    monkeypatch.setattr(assistant, "_children", children)
    row = Row(billed=27358, paid=1903, outstanding=25455, due=due)
    return asyncio.run(assistant.parent_child_fees(_Db(row), None))


def test_pai_007_the_tool_states_all_three_figures_as_on_the_fees_page(monkeypatch):
    out = _fees(monkeypatch, 16)
    assert "₹27,358 billed" in out and "₹1,903 paid" in out and "₹25,455 outstanding" in out


def test_pai_007_a_count_of_invoices_cannot_be_read_as_rupees(monkeypatch):
    out = _fees(monkeypatch, 16)
    assert "16 unpaid invoices" in out
    assert "16 due" not in out
    assert "1 unpaid invoice" in _fees(monkeypatch, 1)


def test_pai_007_the_rules_require_the_tool_for_every_figure():
    rules = assistant.system_for("parent")
    assert "must come from a tool called for THIS question" in rules
    assert "never work a figure out" in rules


# --- A figure with no tool behind it --------------------------------------------

INVENTED = "The **total billed is ₹60,455** and the **total paid is ₹35,000**."
RIGHT = "**₹27,358 billed** and **₹1,903 paid**."
HISTORY = [
    {"role": "user", "content": "How much fee is outstanding for QA Student One?"},
    {"role": "assistant", "content": "**₹25,455 outstanding** for QA Student One."},
]


class _Scripted:
    """A model that answers from memory unless a tool is required, as production's did."""

    def __init__(self, memory_reply=INVENTED, calls_tool_itself=False):
        self.memory_reply, self.calls_tool_itself = memory_reply, calls_tool_itself
        self.required: list[bool] = []

    async def agent(self, *, execute, require_tool=False, **_):
        self.required.append(require_tool)
        if require_tool or self.calls_tool_itself:
            await execute("parent_child_fees", {})
            return RIGHT
        return self.memory_reply


def _ask(provider, monkeypatch, question="What is the total billed and total paid?"):
    async def tool(_db, _p, **_):
        return "QA Student One: ₹27,358 billed"

    monkeypatch.setattr(provider_assistant, "tools_for", lambda _p: ([{"name": "parent_child_fees"}], {"parent_child_fees": tool}))
    return asyncio.run(provider_assistant.ask(
        provider=provider, persona="parent", question=question, history=HISTORY, db=None, principal=None,
    ))


def test_pai_007_figures_with_no_tool_behind_them_never_reach_the_parent(monkeypatch):
    model = _Scripted()
    assert _ask(model, monkeypatch) == RIGHT
    assert model.required == [False, True]


def test_pai_007_a_turn_whose_tool_ran_is_not_asked_twice(monkeypatch):
    model = _Scripted(calls_tool_itself=True)
    assert _ask(model, monkeypatch) == RIGHT
    assert model.required == [False]


def test_pai_007_a_reply_with_no_figure_costs_nothing_extra(monkeypatch):
    model = _Scripted(memory_reply="Hello! Ask me about attendance, homework or fees.")
    assert _ask(model, monkeypatch, "hi").startswith("Hello")
    assert model.required == [False]


def test_pai_007_both_attempts_are_counted_in_what_the_chat_cost(monkeypatch):
    class Costed(_Scripted):
        async def agent(self, **kw):
            ai_context.record(100, 10, model="m")
            return await super().agent(**kw)

    async def tool(_db, _p, **_):
        return "figures"

    monkeypatch.setattr(provider_assistant, "tools_for", lambda _p: ([{"name": "parent_child_fees"}], {"parent_child_fees": tool}))

    async def turn():
        # Read inside the task: the counts are context-local, as the route reads them.
        await provider_assistant.ask(provider=Costed(), persona="parent", question="q", history=[], db=None, principal=None)
        return ai_context.last_usage()

    assert asyncio.run(turn()) == (200, 20)


def _openai_reply(*, content="", tool=None):
    calls = [Row(id="c1", function=Row(name=tool, arguments="{}"))] if tool else None
    return Row(choices=[Row(message=Row(content=content, tool_calls=calls))])


def _anthropic_reply(*, content="", tool=None):
    blocks = [Row(type="text", text=content)] if content else []
    if tool:
        blocks.append(Row(type="tool_use", id="c1", name=tool, input={}))
    return Row(content=blocks, usage=Row(input_tokens=1, output_tokens=1))


def _run_agent(provider, **kw):
    async def execute(_n, _a):
        return "figures"

    return asyncio.run(provider.agent(
        system="s", messages=[{"role": "user", "content": "q"}],
        tools=[{"name": "t", "description": "", "input_schema": {}}], execute=execute, **kw,
    ))


def _openai(monkeypatch):
    seen = []
    replies = iter([_openai_reply(tool="t"), _openai_reply(content="done")])

    async def create(**payload):
        seen.append(payload["tool_choice"])
        return next(replies)

    p = llm.OpenAIProvider(api_key="k", model="m")
    monkeypatch.setattr(p, "create", create)
    return p, seen


def test_pai_007_openai_requires_a_tool_on_the_first_round_only(monkeypatch):
    p, seen = _openai(monkeypatch)
    assert _run_agent(p, require_tool=True) == "done"
    assert seen == ["required", "auto"]


def test_pai_007_openai_is_left_to_choose_otherwise(monkeypatch):
    p, seen = _openai(monkeypatch)
    _run_agent(p)
    assert seen == ["auto", "auto"]


def _anthropic():
    seen = []
    replies = iter([_anthropic_reply(tool="t"), _anthropic_reply(content="done")])

    async def create(**payload):
        seen.append(payload)
        return next(replies)

    p = llm.AnthropicProvider.__new__(llm.AnthropicProvider)
    p.model = "m"
    p._client = Row(messages=Row(create=create))
    return p, seen


def test_pai_007_claude_is_forced_without_thinking_for_the_whole_turn():
    p, seen = _anthropic()
    assert _run_agent(p, require_tool=True) == "done"
    assert seen[0]["tool_choice"] == {"type": "any"}
    assert "tool_choice" not in seen[1]
    assert all("thinking" not in call for call in seen)


def test_pai_007_claude_keeps_thinking_otherwise():
    p, seen = _anthropic()
    _run_agent(p)
    assert all(call["thinking"] == {"type": "adaptive"} and "tool_choice" not in call for call in seen)
