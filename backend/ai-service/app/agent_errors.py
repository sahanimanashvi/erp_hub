"""Turning an agent-SDK failure into a sentence a person can act on.

Its own module because two unrelated agents need it — the portal assistant and
the website assistant — and it belongs to neither. It used to live in
``site_agent``, which meant the portal chatbot could not start unless the whole
website-editing feature imported cleanly. That is a real coupling, not a
theoretical one: it took the entire AI service down when one module beneath
``site_agent`` went missing.

Nothing here touches the SDK; it reads the text of an exception. That is on
purpose — the causes worth naming (no CLI, not signed in, out of credits) surface
as different exception types across SDK versions but say the same words.
"""

from __future__ import annotations


def friendly_error(exc: Exception) -> str:
    low = str(exc).lower()
    if "no ai provider is configured" in low:
        return ("The assistant is not available — no AI provider is set up for this "
                "server yet. Your administrator can add one.")
    if getattr(exc, "is_ai_refusal", False):
        # The central AI gateway's own refusal (a plan or token limit). Its
        # message is written for the person asking, so pass it through.
        return str(exc)
    if any(k in low for k in ("not found", "enoent", "cli")) and "claude" in low:
        return ("The assistant is not available — the Claude Code CLI is not "
                "installed on this server.")
    if any(k in low for k in
           ("api key", "authentication", "401", "unauthorized", "oauth", "credential")):
        return ("The assistant is not available — the Claude Code CLI on this "
                "server is not signed in, and no ANTHROPIC_API_KEY is set.")
    if any(k in low for k in ("credit", "quota", "429", "rate limit", "billing")):
        return ("The assistant is temporarily unavailable — the AI account is out "
                "of credits or rate limited.")
    return "The assistant hit a problem. Try asking again."


__all__ = ["friendly_error"]
