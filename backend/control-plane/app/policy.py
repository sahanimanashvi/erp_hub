"""What AI a school gets — computed from its plan, subscription and overrides.

Pure functions, no I/O: the same answer is pushed to the school's own server
(so it can refuse a feature without asking) and enforced again by the AI
gateway (so a school server cannot talk its way past it).
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import date

# Feature groups and the feature -> group mapping are shared with every school
# server's AI service (skolar_common.ai_features), so the two cannot drift.
from skolar_common.ai_features import FEATURE_GROUPS, group_of  # noqa: E402
from skolar_common.modules import MODULE_KEYS  # noqa: E402

_BLOCKING_SUBSCRIPTION = frozenset({"cancelled", "expired"})
_BLOCKING_STATUS = frozenset({"suspended", "archived"})

# A plan's token allowances. They used to default to 0, which meant "no cap":
# every plan nobody had set a number on, the three seeded plans included, gave
# its schools unmetered AI, and a plan saved with the field left empty did the
# same. A plan now starts with these, and "no limit" is a choice the super
# admin makes on purpose, stored as NO_LIMIT (migration 0005 moved the old 0s
# onto the defaults).
#
# 5M tokens a month is roughly 700-1,600 assistant chats (3,000-7,000 tokens
# each, measured; see ai-service app/trial.py). 200k a person is 30-60 chats,
# a fair share of the school's month for one person.
DEFAULT_MONTHLY_TOKENS = 5_000_000
DEFAULT_USER_MONTHLY_TOKENS = 200_000
NO_LIMIT = -1
# Marking is billed to the teacher who set the task (the ERP marks each
# hand-in under their name), but it is the whole class's work: a class's
# hand-ins would spend one teacher's personal allowance in a week. So it is
# held to the school's allowance only, never to a person's.
CLASS_WORK_GROUP = "grading"


@dataclass(frozen=True)
class Policy:
    enabled: bool
    features: list[str]  # empty = every feature
    # The effective caps, as pushed to the school's server and checked by the
    # gateway: 0 = no cap here, whatever marker the plan stores (see pick()).
    monthly_tokens: int  # per school; 0 = no cap
    user_monthly_tokens: int  # per person; 0 = no cap
    trial_chats: int
    plan: str
    reason: str | None = None  # why AI is off, when it is
    # The term's last day (ISO), so the school's server stops AI when it passes
    # even if nothing is pushed to it that day.
    ends_on: str | None = None

    def allows(self, group: str) -> bool:
        return self.enabled and (not self.features or group in self.features)

    def as_push(self) -> dict:
        """What the school's own server stores in schools.ai_policy — the reason
        included, so a refusal there can say why (a lapsed term, a suspension)."""
        return asdict(self)


def effective(*, plan, school, today: date | None = None) -> Policy:
    """The policy for one school. ``plan`` and ``school`` are ORM rows or look-alikes.

    A subscription past its end date counts as expired here, whatever its stored
    status says, so enforcement never waits on a sweep having run.
    """
    today = today or date.today()
    enabled = plan.ai_enabled if school.ai_enabled_override is None else school.ai_enabled_override
    # Blaming the plan when a super admin switched AI off for this one school
    # sent people to change a plan that already includes AI.
    if enabled:
        reason = None
    elif school.ai_enabled_override is False:
        reason = "AI is switched off for this school."
    else:
        reason = "AI is not included in this school's plan."
    if school.status in _BLOCKING_STATUS:
        enabled, reason = False, f"The school is {school.status}."
    elif school.subscription_status in _BLOCKING_SUBSCRIPTION:
        enabled, reason = False, f"The school's subscription is {school.subscription_status}."
    elif school.period_end is not None and school.period_end < today:
        enabled, reason = False, f"The school's subscription ended on {school.period_end:%d %b %Y}."

    def pick(override, base, default):
        """The cap in force, 0 meaning none. A school's override wins (0 or
        NO_LIMIT there is the console's "No limit", picked on purpose); a plan
        says no limit only with NO_LIMIT, and a plan row still holding 0 or
        nothing gets the default rather than unmetered AI."""
        if override is not None:
            return max(int(override), 0)
        if base is None or int(base) == 0:
            return default
        return max(int(base), 0)

    return Policy(
        enabled=bool(enabled),
        features=list(plan.ai_features or []),
        monthly_tokens=pick(
            school.ai_monthly_tokens_override, plan.ai_monthly_tokens, DEFAULT_MONTHLY_TOKENS
        ),
        user_monthly_tokens=pick(
            school.ai_user_monthly_tokens_override,
            plan.ai_user_monthly_tokens,
            DEFAULT_USER_MONTHLY_TOKENS,
        ),
        trial_chats=int(plan.ai_trial_chats or 0),
        plan=plan.code,
        reason=reason,
        ends_on=school.period_end.isoformat() if school.period_end else None,
    )


def modules_for(plan) -> list[str] | None:
    """The ERP modules the school's server should allow; None = every module.

    Unlike AI, modules do not switch off with a lapsed term or a suspension:
    a suspended school cannot sign in at all, and a school past its term keeps
    its records reachable while the renewal is sorted out.
    """
    if plan.modules is None:
        return None
    return [k for k in plan.modules if k in MODULE_KEYS]


def refusal(
    policy: Policy, group: str, *, school_used: int, user_used: int
) -> tuple[int, str, str] | None:
    """(status, code, message) when a call must be refused, else None.

    Messages are written for the person who pressed the button, because the
    school's server shows them as they are.
    """
    if not policy.enabled:
        return 403, "ai_disabled", policy.reason or "AI is switched off for this school."
    if not policy.allows(group):
        label = FEATURE_GROUPS.get(group, "This AI feature")
        return 403, "ai_feature_not_in_plan", f"{label} is not included in your school's plan."
    if policy.monthly_tokens and school_used >= policy.monthly_tokens:
        return (
            429,
            "ai_token_limit",
            (
                "Your school has used this month's AI allowance. It renews on the 1st, "
                "or your administrator can raise it."
            ),
        )
    if (
        policy.user_monthly_tokens
        and group != CLASS_WORK_GROUP
        and user_used >= policy.user_monthly_tokens
    ):
        return (
            429,
            "ai_user_token_limit",
            ("You have used your AI allowance for this month. It renews on the 1st."),
        )
    return None


def cost_micros(tokens_in: int, tokens_out: int, input_per_m, output_per_m) -> int:
    """Millionths of a dollar: tokens x (USD per million) is micro-dollars exactly."""
    return int(round(tokens_in * float(input_per_m or 0) + tokens_out * float(output_per_m or 0)))


__all__ = [
    "DEFAULT_MONTHLY_TOKENS",
    "DEFAULT_USER_MONTHLY_TOKENS",
    "CLASS_WORK_GROUP",
    "FEATURE_GROUPS",
    "NO_LIMIT",
    "Policy",
    "cost_micros",
    "effective",
    "group_of",
    "modules_for",
    "refusal",
]
