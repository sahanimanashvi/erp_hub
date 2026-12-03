"""The portal chatbot — the same Claude Code harness, with the ERP as its tools.

This is the floating assistant every portal carries (see the shared ChatWidget):
a principal asks "how many students were absent today" and gets an answer read
out of their own school's data. It used to route through ``app.llm``, which on
an unconfigured machine meant ``MockProvider`` — a canned "offline demo mode"
paragraph about course material, produced for questions that had nothing to do
with course material. That fallback is gone. If the assistant cannot run, it
says so in one sentence, because an assistant that invents a reply is worse than
one that admits it is not available.

The difference from ``app.site_agent``: there, the tools are the principal's
browser and every call crosses the wire. Here the tools are database reads, so
they run in this process against the caller's own RLS-scoped session — the same
functions the old provider loop called, in ``app.assistant``, unchanged.

One turn per request. A conversation's history is replayed into the prompt from
the messages already persisted by the route, so no subprocess is held between
questions — a chat window open on six portals must not mean six live agents.
"""

from __future__ import annotations

import logging
import tempfile
from dataclasses import dataclass
from functools import lru_cache
from typing import Any

from claude_agent_sdk import (
    AssistantMessage,
    ClaudeAgentOptions,
    PermissionResultAllow,
    PermissionResultDeny,
    ResultMessage,
    TextBlock,
    create_sdk_mcp_server,
    query,
    tool,
)
from skolar_common.rbac import Principal
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent_errors import friendly_error
from app.assistant import system_for, tools_for

log = logging.getLogger("skolar.portal_agent")

SERVER_NAME = "skolar"
TOOL_PREFIX = f"mcp__{SERVER_NAME}__"


@lru_cache(maxsize=1)
def _workdir() -> str:
    """A directory the agent has no tool to reach, because it needs a cwd anyway."""
    return tempfile.mkdtemp(prefix="skolar-portal-")


def _bind(schema: dict, fn, db: AsyncSession, principal: Principal):
    """One catalogue entry, as a tool bound to this caller's session.

    A function of its own rather than a loop body: the decorator closes over
    ``fn``, and every tool in a loop would otherwise end up calling the last one.
    """

    @tool(schema["name"], schema["description"], schema["input_schema"])
    async def run(args: dict[str, Any]) -> dict[str, Any]:
        try:
            out = await fn(db, principal, **(args or {}))
        except Exception as exc:  # noqa: BLE001 — a failed lookup is an answer
            log.warning("portal tool %s failed: %r", schema["name"], exc)
            out = f"That lookup failed: {exc}"
        return {"content": [{"type": "text", "text": str(out)}]}

    return run


async def _guard(tool_name: str, args: dict, context: Any):
    if tool_name.startswith(TOOL_PREFIX):
        return PermissionResultAllow(updated_input=args)
    log.warning("portal_agent blocked tool %s", tool_name)
    return PermissionResultDeny(message="Not available here.", interrupt=False)


def _prompt(question: str, history: list[dict]) -> str:
    """The turn, with whatever came before it.

    Replayed as text rather than resumed as a session: a chat window that has
    been open all afternoon must not pin a subprocess, and these conversations
    are short enough that the whole thing costs less than keeping one alive.
    """
    if not history:
        return question
    prior = "\n".join(
        f"{'They' if m['role'] == 'user' else 'You'}: {m['content']}" for m in history[-12:]
    )
    return f"Earlier in this conversation:\n{prior}\n\nThey now ask: {question}"


@dataclass(frozen=True)
class Usage:
    """What one turn of the agent actually cost.

    ``tokens_in`` is EVERY billed input token — fresh, cache-write and cache-read
    summed — because the ledger's question is "what did this cost", and a figure
    that counted only the uncached remainder would report a 5,600-token request
    as 4 tokens. The three are billed at different rates, which is exactly why
    ``cost_micros`` is taken from the SDK's own total rather than re-derived from
    a flat per-million price: no single rate can price a request that is 88%
    cache-read.

    ``cost_micros`` is therefore in millionths of a US DOLLAR, since that is what
    the SDK reports. If you set ``AI_PRICE_TABLE`` for the other features, price
    it in USD too, or one column will hold two currencies.
    """

    tokens_in: int = 0
    tokens_out: int = 0
    cost_micros: int = 0


def _usage_of(message: ResultMessage) -> Usage:
    """Read the SDK's own accounting off the terminal message."""
    raw = getattr(message, "usage", None) or {}
    billed_in = sum(
        int(raw.get(k) or 0)
        for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")
    )
    cost_usd = getattr(message, "total_cost_usd", None)
    return Usage(
        tokens_in=billed_in,
        tokens_out=int(raw.get("output_tokens") or 0),
        cost_micros=int(round(float(cost_usd) * 1_000_000)) if cost_usd else 0,
    )


async def ask(
    *,
    persona: str,
    question: str,
    history: list[dict],
    db: AsyncSession,
    principal: Principal,
    model: str,
) -> tuple[str, Usage]:
    schemas, execmap = tools_for(persona)
    server = create_sdk_mcp_server(
        name=SERVER_NAME,
        version="1.0.0",
        tools=[_bind(s, execmap[s["name"]], db, principal) for s in schemas],
    )

    options = ClaudeAgentOptions(
        model=model,
        system_prompt=system_for(persona),
        mcp_servers={SERVER_NAME: server},
        allowed_tools=[f"{TOOL_PREFIX}{s['name']}" for s in schemas],
        # The same five latches as the website assistant: no built-in tools, no
        # MCP server this file did not pass, nothing loaded from the host's
        # settings, nothing auto-approved, and a deny-by-name backstop.
        tools=[],
        strict_mcp_config=True,
        setting_sources=[],
        permission_mode="dontAsk",
        can_use_tool=_guard,
        cwd=_workdir(),
        thinking={"type": "adaptive"},
        # A headcount is not a reasoning problem, and the person is watching a
        # spinner in a 380px panel.
        effort="low",
        max_turns=12,
    )

    # One entry per assistant turn, not per block. A turn that narrates before
    # calling tools ("I'll pull it all now.") and then reports after them is two
    # messages, and joining those with nothing ran the sentences together.
    turns: list[str] = []
    usage = Usage()
    async for message in query(prompt=_prompt(question, history), options=options):
        if isinstance(message, AssistantMessage):
            said = "".join(b.text for b in message.content if isinstance(b, TextBlock)).strip()
            if said:
                turns.append(said)
        elif isinstance(message, ResultMessage):
            # The last message of the run, carrying the totals for every turn
            # inside it. This used to be dropped, which is why the assistant —
            # the most-used AI surface in the product — wrote no row to
            # ai_usage and cost an amount nobody could name.
            usage = _usage_of(message)

    answer = "\n\n".join(turns).strip()
    return answer or "I couldn't find an answer for that.", usage


__all__ = ["Usage", "ask", "friendly_error"]
