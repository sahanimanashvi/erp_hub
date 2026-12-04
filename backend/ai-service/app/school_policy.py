"""This school's AI policy, as the central control plane last pushed it.

``schools.ai_policy`` (tenancy migration 0008) holds whether AI is on, the
features the plan includes, the monthly token allowances and the free-trial
chat count. NULL means the control plane never set one, and the school behaves
exactly as it did before plans carried AI — except for the Student AI tutor,
which is sold as its own plan (AI Tutor) and so is off until a plan names it.

This server enforces it itself — features always, token allowances when it
calls a provider directly — so a feature outside the plan is refused before a
prompt is built. Behind the AI gateway the allowances are enforced centrally
too, against the platform-wide ledger.
"""

from __future__ import annotations

from datetime import UTC, datetime

from skolar_common.ai_features import FEATURE_GROUPS, group_of
from skolar_common.database import enter_platform_scope
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import EXTERNAL_PROVIDER, AiUsage
from app.settings import get_settings

# Marking is billed to the teacher who set the task, once per hand-in, but it
# is the class's work: it counts against the school's allowance, never against
# the teacher's own (the control plane applies the same rule, app.policy).
_CLASS_WORK = "grading"

# A school with no policy has not taken the AI Tutor plan.
_TUTOR_NOT_TAKEN = (
    403,
    "ai_feature_not_in_plan",
    "The Student AI tutor comes with the AI Tutor plan. Ask your school about it.",
)


async def load(session: AsyncSession, school_id) -> dict | None:
    row = (
        await session.execute(
            text("SELECT ai_policy FROM schools WHERE id = CAST(:s AS uuid)"), {"s": str(school_id)}
        )
    ).first()
    return row[0] if row and isinstance(row[0], dict) else None


def refusal(
    policy: dict | None, feature: str, *, school_used: int = 0, user_used: int = 0
) -> tuple[int, str, str] | None:
    """(status, code, message) when the policy refuses this call, else None."""
    group = group_of(feature)
    if not policy:
        return _TUTOR_NOT_TAKEN if group == "tutor" else None
    ends_on = policy.get("ends_on")
    if ends_on and ends_on < datetime.now(UTC).date().isoformat():
        return 403, "ai_disabled", f"The school's subscription ended on {ends_on}."
    if not policy.get("enabled", True):
        return 403, "ai_disabled", policy.get("reason") or "AI is switched off for this school."
    features = policy.get("features") or []
    if features and group not in features:
        label = FEATURE_GROUPS.get(group, "This AI feature")
        return 403, "ai_feature_not_in_plan", f"{label} is not included in your school's plan."
    cap = int(policy.get("monthly_tokens") or 0)
    if cap and school_used >= cap:
        return (
            429,
            "ai_token_limit",
            (
                "Your school has used this month's AI allowance. It renews on the 1st, "
                "or your administrator can raise it."
            ),
        )
    user_cap = int(policy.get("user_monthly_tokens") or 0)
    if user_cap and group != _CLASS_WORK and user_used >= user_cap:
        return 429, "ai_user_token_limit", "You have used your AI allowance for this month."
    return None


def summary(policy: dict | None) -> dict:
    """Whether AI is on, why not, and each feature group's yes/no — for the portals.

    Uses the same refusal() the governor applies, so a tool the portal shows is
    one the server will run, and a lapsed term reads as off without a push.
    """
    off = refusal(policy, "") if policy else None
    enabled = off is None or off[1] != "ai_disabled"
    reason = None if enabled else off[2]
    features = (policy or {}).get("features") or []

    def in_plan(g: str) -> bool:
        if not policy:
            return g != "tutor"
        return not features or g in features

    return {
        "enabled": enabled,
        "reason": reason,
        "features": features,
        "allowed": {g: enabled and in_plan(g) for g in FEATURE_GROUPS},
    }


def trial_limit(policy: dict | None, default: int) -> int:
    """Free assistant chats per person: the plan's number, else the server default."""
    if policy and policy.get("trial_chats") is not None:
        return int(policy["trial_chats"])
    return default


def _month_start() -> datetime:
    return datetime.now(UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)


async def tokens_used(session: AsyncSession, school_id, actor_id: str | None = None) -> int:
    """This month's tokens in this server's own ledger (for direct-provider mode)."""
    q = select(func.coalesce(func.sum(AiUsage.tokens_in + AiUsage.tokens_out), 0)).where(
        AiUsage.school_id == school_id, AiUsage.created_at >= _month_start(),
        # The Skolar AI app's calls are its own to limit.
        AiUsage.provider != EXTERNAL_PROVIDER,
    )
    if actor_id:
        q = q.where(AiUsage.actor_id == actor_id, AiUsage.feature != _CLASS_WORK)
    return int(await session.scalar(q) or 0)


def default_allowances() -> dict:
    """The caps for a school no plan has been pushed to (settings)."""
    st = get_settings()
    return {"monthly_tokens": st.ai_default_monthly_tokens,
            "user_monthly_tokens": st.ai_default_user_monthly_tokens}


def checker(session_factory: async_sessionmaker[AsyncSession], *, enforce_tokens: bool):
    """The governor's policy hook: async (school_id, feature, actor_id) -> refusal | None."""

    async def check(school_id, feature: str, actor_id: str | None):
        if not school_id:
            return None
        async with session_factory() as s:
            await enter_platform_scope(s)
            policy = await load(s, school_id)
            if not policy:
                no = refusal(None, feature)
                if no or not enforce_tokens:
                    return no
                # No plan pushed yet. This used to mean no allowance at all,
                # so a server calling a provider directly spent without limit
                # until someone set a plan; it gets the default caps instead.
                policy = default_allowances()
            school_used = user_used = 0
            if enforce_tokens:
                if policy.get("monthly_tokens"):
                    school_used = await tokens_used(s, school_id)
                if policy.get("user_monthly_tokens") and actor_id:
                    user_used = await tokens_used(s, school_id, actor_id)
        return refusal(policy, feature, school_used=school_used, user_used=user_used)

    return check


__all__ = ["checker", "default_allowances", "load", "refusal", "summary", "tokens_used",
           "trial_limit"]
