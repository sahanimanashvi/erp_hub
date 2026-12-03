"""Phase 4-cost — cheap, cached natural-language reasons for at-risk students.

The three cost levers from the strategy doc, in one place:
  1. CACHE by input-hash — identical risk signals never pay for inference twice.
  2. SMALL MODEL by default — only escalate to a large model for 'high' risk.
  3. DETERMINISTIC fallback — with no LLM key configured, compose the reason from
     the flags for free, so the feature works at zero inference cost.

The cache is in-process here (fine per replica); swap for Redis to share it across
replicas — the interface stays the same.
"""
from __future__ import annotations

import hashlib
import logging
import os

log = logging.getLogger("skolar.narrate")

# input-hash -> (reason, model). In-process; replace with Redis in prod.
_cache: dict[str, tuple[str, str]] = {}

_LEAD = {"high": "Needs attention now", "watch": "Worth a check-in"}


def _key(profile: dict) -> str:
    """Hash only the risk-relevant signal, so two students with the same flags
    share one cached reason (and a restated-but-unchanged profile is a cache hit)."""
    basis = profile.get("risk", "") + "|" + "|".join(sorted(profile.get("flags") or []))
    return hashlib.sha1(basis.encode()).hexdigest()


def _template(profile: dict) -> str:
    flags = profile.get("flags") or []
    if not flags:
        return "No concerns flagged."
    lead = _LEAD.get(profile.get("risk", ""), "Review")
    return f"{lead} — {'; '.join(flags).lower()}."


def _model_for(risk: str) -> str:
    """Small model by default; escalate to the large model only for 'high' risk."""
    if risk == "high":
        return os.getenv("AI_MODEL", "claude-opus-4-8")
    return os.getenv("AI_MODEL_SMALL", "claude-haiku-4-5")


def _generate(profile: dict) -> tuple[str, str]:
    # No LLM key configured on analytics-service -> deterministic template (free).
    # When a key IS present, this is where the small/large model call slots in;
    # the routing + cache above already bound the spend.
    if not (os.getenv("ANTHROPIC_API_KEY") or os.getenv("OPENAI_API_KEY")):
        return _template(profile), "template"
    model = _model_for(profile.get("risk", ""))
    try:
        # Placeholder for the actual call — kept out until keys/SDK are wired so
        # this never fails a request. Falls back to the template meanwhile.
        raise NotImplementedError
    except Exception:  # noqa: BLE001
        return _template(profile), f"{model}:fallback-template"


def narrate(profile: dict) -> dict:
    """Return a one-line reason for the student's risk. Cached by input-hash."""
    k = _key(profile)
    if k in _cache:
        reason, model = _cache[k]
        return {"reason": reason, "model": model, "cached": True}
    reason, model = _generate(profile)
    _cache[k] = (reason, model)
    return {"reason": reason, "model": model, "cached": False}


def cache_stats() -> dict:
    return {"entries": len(_cache)}
