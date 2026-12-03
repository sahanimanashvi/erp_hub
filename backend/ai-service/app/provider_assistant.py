"""The portal chatbot on the configured provider's own tool-calling loop.

The same read-only ERP tools and per-persona system prompts as
``app.portal_agent`` (both come from ``app.assistant``), driven by
``OpenAIProvider.agent`` / ``AnthropicProvider.agent`` instead of the Claude
Agent SDK. This is the default engine: it runs on OpenAI, Gemini, the central
AI gateway or Claude alike, and needs no CLI on the host. The SDK harness stays
available behind ``AI_ASSISTANT_ENGINE=claude-agent-sdk``.

Tools run in this process against the caller's own RLS-scoped session, exactly
as they do under the SDK, so a teacher's question reads only their own school.
"""

from __future__ import annotations

import logging
import re

from skolar_common.rbac import Principal
from sqlalchemy.ext.asyncio import AsyncSession

from app import ai_context
from app.assistant import system_for, tools_for

log = logging.getLogger("skolar.provider_assistant")

_FIGURE = re.compile(r"\d")


class AssistantUnavailable(RuntimeError):
    """No provider that can run a tool-calling loop is configured."""


async def ask(
    *,
    provider,
    persona: str,
    question: str,
    history: list[dict],
    db: AsyncSession,
    principal: Principal,
    max_rounds: int = 6,
) -> str:
    """One turn of the assistant. Token counts land in ``app.ai_context``."""
    if not hasattr(provider, "agent"):
        raise AssistantUnavailable(
            "No AI provider is configured — set OPENAI_API_KEY, GEMINI_API_KEY or the AI gateway."
        )
    schemas, execmap = tools_for(persona)
    ran: list[str] = []

    async def execute(name: str, args: dict) -> str:
        ran.append(name)
        fn = execmap.get(name)
        if fn is None:
            return f"No tool called {name}."
        try:
            return str(await fn(db, principal, **(args or {})))
        except Exception as exc:  # noqa: BLE001 — a failed lookup is an answer
            log.warning("assistant tool %s failed: %r", name, exc)
            return f"That lookup failed: {exc}"

    # Earlier turns, oldest first, as real chat messages rather than a transcript
    # pasted into one prompt: the model keeps who-said-what straight.
    messages = [{"role": m["role"], "content": m["content"]}
                for m in history[-12:] if m.get("role") in ("user", "assistant")]
    messages.append({"role": "user", "content": question})
    turn = dict(system=system_for(persona), messages=messages, tools=schemas,
                execute=execute, max_rounds=max_rounds, max_tokens=1200)
    answer = await provider.agent(**turn)
    # A follow-up carries only the earlier replies' text, not the tool results behind
    # them, and asked for billed and paid after a reply that gave only outstanding, the
    # model worked out new figures from that one number, different on every ask, without
    # calling anything (PAI-007). A figure no tool produced this turn is not an answer, so
    # it is thrown away and the turn asked again with a tool required. A reply with no
    # figure in it, like a greeting, costs nothing extra.
    if schemas and not ran and _FIGURE.search(answer):
        tin, tout = ai_context.last_usage()
        answer = await provider.agent(**turn, require_tool=True)
        more_in, more_out = ai_context.last_usage()
        ai_context.record(tin + more_in, tout + more_out, model=ai_context.last_model())
    return answer


__all__ = ["AssistantUnavailable", "ask"]
