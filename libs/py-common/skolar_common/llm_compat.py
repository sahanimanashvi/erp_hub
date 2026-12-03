"""One request shape, three providers.

Every AI call in the platform is written as an OpenAI chat-completions request.
OpenAI takes it as-is; Gemini and Claude both publish an OpenAI-compatible
endpoint that accepts the same shape with a few differences. This module is the
one place those differences are handled, so neither the school's ai-service nor
the central AI gateway has to know them:

* ``response_format: json_schema`` — OpenAI enforces it. The compatible
  endpoints do not reliably accept a strict schema (Gemini rejects
  ``additionalProperties``), so it is downgraded to ``json_object`` and the
  schema is stated in the system prompt instead. Callers coerce every field of
  the reply anyway, so the result is the same shape either way.
* ``max_completion_tokens`` — OpenAI's newer name. The compatible endpoints
  take ``max_tokens``.

A request adapted here is still an ordinary chat-completions payload, so the
gateway can forward it with an unchanged client.
"""

from __future__ import annotations

import copy
import json

#: Where each provider's OpenAI-compatible API lives. OpenAI's is the SDK default.
BASE_URLS: dict[str, str | None] = {
    "openai": None,
    "gemini": "https://generativelanguage.googleapis.com/v1beta/openai/",
    "anthropic": "https://api.anthropic.com/v1/",
}

PROVIDERS = tuple(BASE_URLS)

#: Providers that enforce ``response_format: json_schema`` themselves.
_STRICT_SCHEMA = frozenset({"openai"})


def adapt_request(provider: str, payload: dict) -> dict:
    """Return a copy of ``payload`` that ``provider`` will accept."""
    out = copy.deepcopy(payload)
    if provider in _STRICT_SCHEMA:
        return out

    tokens = out.pop("max_completion_tokens", None)
    if tokens is not None and "max_tokens" not in out:
        out["max_tokens"] = tokens

    fmt = out.get("response_format")
    if isinstance(fmt, dict) and fmt.get("type") == "json_schema":
        schema = (fmt.get("json_schema") or {}).get("schema") or {}
        out["response_format"] = {"type": "json_object"}
        note = (
            "Reply with one JSON object only, no prose and no code fence, matching "
            "this JSON Schema exactly:\n" + json.dumps(schema, separators=(",", ":"))
        )
        messages = out.get("messages") or []
        first = messages[0] if messages else {}
        if first.get("role") == "system" and isinstance(first.get("content"), str):
            messages[0] = {**messages[0], "content": messages[0]["content"] + "\n\n" + note}
        else:
            messages.insert(0, {"role": "system", "content": note})
        out["messages"] = messages
    return out


def usage_of(response) -> tuple[int, int]:
    """(prompt_tokens, completion_tokens) from a chat-completions response or dict."""
    u = response.get("usage") if isinstance(response, dict) else getattr(response, "usage", None)
    if u is None:
        return 0, 0
    get = u.get if isinstance(u, dict) else (lambda k, d=None: getattr(u, k, d))
    return int(get("prompt_tokens", 0) or 0), int(get("completion_tokens", 0) or 0)


__all__ = ["BASE_URLS", "PROVIDERS", "adapt_request", "usage_of"]
