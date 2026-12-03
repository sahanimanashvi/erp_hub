"""Who an AI call is for, and what it cost — carried per request, not per process.

The provider is a process-wide singleton, so anything written on it is shared
by every request in flight. ``last_usage`` used to live there: two chats
finishing together could each record the other's token count. A ContextVar is
private to the asyncio task serving one request, so the counts a route reads
back are the ones its own call produced.

The same context names the caller (school, user, role, feature). When the
school's ai-service sends its calls through the central AI gateway, these become
request headers, which is how the gateway meters tokens per school and per user
without a second bookkeeping path.
"""

from __future__ import annotations

from contextvars import ContextVar, Token

_caller: ContextVar[dict | None] = ContextVar("skolar_ai_caller", default=None)
_usage: ContextVar[tuple[int, int] | None] = ContextVar("skolar_ai_usage", default=None)
_model: ContextVar[str | None] = ContextVar("skolar_ai_model", default=None)

HEADER_PREFIX = "X-Skolar-"
_HEADERS = {
    "school_id": "School",
    "user_id": "User",
    "role": "Role",
    "email": "Email",
    "feature": "Feature",
}


def bind(**fields) -> Token:
    """Add caller fields to the current context. Returns the token for ``reset``."""
    merged = dict(_caller.get() or {})
    merged.update({k: v for k, v in fields.items() if v is not None})
    return _caller.set(merged)


def reset(token: Token) -> None:
    _caller.reset(token)


def caller() -> dict:
    return dict(_caller.get() or {})


def gateway_headers() -> dict[str, str]:
    """The caller as HTTP headers, for a call routed through the AI gateway."""
    c = _caller.get() or {}
    return {HEADER_PREFIX + name: str(c[key]) for key, name in _HEADERS.items() if c.get(key)}


def record(tokens_in: int, tokens_out: int, model: str | None = None) -> None:
    """What the call this task just made was billed, and which model answered."""
    _usage.set((int(tokens_in or 0), int(tokens_out or 0)))
    if model:
        _model.set(model)


def clear() -> None:
    _usage.set(None)
    _model.set(None)


def last_usage() -> tuple[int, int]:
    return _usage.get() or (0, 0)


def last_model() -> str | None:
    return _model.get()


__all__ = ["bind", "caller", "clear", "gateway_headers", "last_model", "last_usage",
           "record", "reset"]
