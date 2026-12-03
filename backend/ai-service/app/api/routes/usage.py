"""AI cost reporting — §2 and §9 of the AI Opportunity Review.

§2 asks: "What does the AI currently cost to run per student, per year, compared
to the Rs. 49 we charge?" §9 asks to "track cost per feature so we're sequencing
by value and running cost together". Both are a GROUP BY over ``ai_usage``.

The endpoint reports ``prices_configured: false`` when no rate table is set, and
every cost then reads 0. That is deliberate: an invented cost figure is worse
than an admitted unknown when it is the input to a pricing decision.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends
from skolar_common.rbac import Permission, Principal
from sqlalchemy import Integer, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import current_principal, get_tenant_db, require
from app.governor import parse_price_table
from app.models import AiUsage
from app.settings import get_settings

router = APIRouter(prefix="/api/ai", tags=["ai-usage"])

_settings = get_settings()
_view = require(Permission.ANALYTICS_VIEW)

_MICROS = 1_000_000
# Enough for a school's whole AI-using roll, so the page can filter by role and
# export everyone (Principal BUG-158, BUG-159); it was 25.
ACTOR_LIMIT = 500


def summarise_actors(rows) -> list[dict]:
    """(actor, feature, calls, last_at) rows → one entry per person, busiest first.

    Each entry carries the person's total calls, when they last used AI, and the
    feature they used most, so the table can say "mostly the tutor" without a
    second query.
    """
    by: dict[str, dict] = {}
    for actor_id, feature, calls, last_at in rows:
        key = str(actor_id)
        entry = by.setdefault(key, {"actor_id": key, "calls": 0, "last_at": None,
                                    "_features": {}})
        entry["calls"] += int(calls or 0)
        entry["_features"][feature] = entry["_features"].get(feature, 0) + int(calls or 0)
        if last_at is not None and (entry["last_at"] is None or last_at > entry["last_at"]):
            entry["last_at"] = last_at
    out = []
    for entry in by.values():
        feats = entry.pop("_features")
        entry["top_feature"] = max(feats.items(), key=lambda kv: (kv[1], kv[0]))[0] if feats else None
        # Every feature the person used, busiest first, not only the top one (BUG-159).
        entry["features"] = [
            {"feature": f, "calls": n} for f, n in sorted(feats.items(), key=lambda kv: (-kv[1], kv[0]))
        ]
        entry["last_at"] = entry["last_at"].isoformat() if entry["last_at"] else None
        out.append(entry)
    out.sort(key=lambda e: (-e["calls"], e["actor_id"]))
    return out


ACTOR_RECENT = 200


@router.get("/usage/actor")
async def ai_usage_of(
    actor_id: str,
    days: int = 30,
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db),
) -> dict:
    """One person's AI use in this school (Principal BUG-158): each request's
    feature, when, and whether it was answered, refused or failed, newest first,
    with a count per day. The ledger keeps no prompts or answers, so "what was
    asked" is answered by the feature, never the words."""
    days = min(max(days, 1), 365)
    since = datetime.now(UTC) - timedelta(days=days)
    rows = (
        await db.execute(
            select(AiUsage.feature, AiUsage.created_at, AiUsage.status, AiUsage.cached, AiUsage.error)
            .where(AiUsage.actor_id == actor_id, AiUsage.created_at >= since)
            .order_by(AiUsage.created_at.desc())
            .limit(ACTOR_RECENT)
        )
    ).all()
    per_day = (
        await db.execute(
            select(func.date(AiUsage.created_at).label("day"), func.count().label("calls"))
            .where(AiUsage.actor_id == actor_id, AiUsage.created_at >= since, AiUsage.status == "ok")
            .group_by(func.date(AiUsage.created_at))
            .order_by(func.date(AiUsage.created_at))
        )
    ).all()
    return {
        "actor_id": actor_id,
        "window_days": days,
        "recent": [
            {"feature": f, "at": at.isoformat() if at else None, "status": st, "cached": bool(c),
             "reason": (err or "")[:200] if st != "ok" else ""}
            for f, at, st, c, err in rows
        ],
        "by_day": [{"day": str(d), "calls": int(n)} for d, n in per_day],
    }


@router.get("/usage")
async def ai_usage(
    days: int = 30,
    students: int = 0,
    _: Principal = Depends(_view),
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db),
) -> dict:
    """Spend for the caller's school over the last `days`, broken down by feature.

    Pass `students=<roster size>` to project the annualised per-student cost —
    the number to hold against the Rs. 49 per-student-per-year price.
    """
    days = min(max(days, 1), 365)
    since = datetime.now(UTC) - timedelta(days=days)

    rows = (
        await db.execute(
            select(
                AiUsage.feature,
                func.count().label("calls"),
                func.sum(func.cast(AiUsage.cached, Integer)).label("cached"),
                func.sum(func.cast(AiUsage.degraded, Integer)).label("degraded"),
                func.coalesce(func.sum(AiUsage.tokens_in), 0),
                func.coalesce(func.sum(AiUsage.tokens_out), 0),
                func.coalesce(func.sum(AiUsage.cost_micros), 0),
            )
            .where(AiUsage.created_at >= since, AiUsage.status == "ok")
            .group_by(AiUsage.feature)
            .order_by(func.coalesce(func.sum(AiUsage.cost_micros), 0).desc())
        )
    ).all()

    features = [
        {
            "feature": f,
            "calls": calls,
            "cached": int(cached or 0),
            # The lever §9 cares about most: every cache hit is a call not paid for.
            "cache_hit_rate": round((cached or 0) / calls, 3) if calls else 0.0,
            "degraded": int(degraded or 0),
            "tokens_in": int(tin),
            "tokens_out": int(tout),
            "cost": round(int(cost) / _MICROS, 6),
        }
        for f, calls, cached, degraded, tin, tout, cost in rows
    ]

    # Why AI stopped, when it did. A refusal costs nothing, so it is kept out of
    # the spend rows above and reported on its own — the question this answers is
    # "the teacher says AI is not working", not "what did we spend".
    refused = (
        await db.execute(
            select(AiUsage.feature, AiUsage.error, func.count().label("calls"))
            .where(AiUsage.created_at >= since, AiUsage.status.in_(("refused", "error")))
            .group_by(AiUsage.feature, AiUsage.error)
            .order_by(func.count().desc())
            .limit(20)
        )
    ).all()

    # Who is using it. The principal's AI Tutor screen used to show six invented
    # pupils here; these are the people in this school's ledger, by user id. The
    # portal turns an id into a name from its own roster — this service does not
    # hold the roster, and must not guess at one.
    actor_rows = (
        await db.execute(
            select(
                AiUsage.actor_id,
                AiUsage.feature,
                func.count().label("calls"),
                func.max(AiUsage.created_at).label("last_at"),
            )
            .where(AiUsage.created_at >= since, AiUsage.status == "ok",
                   AiUsage.actor_id.is_not(None))
            .group_by(AiUsage.actor_id, AiUsage.feature)
        )
    ).all()
    actors = summarise_actors(actor_rows)

    total_cost = sum(x["cost"] for x in features)
    total_calls = sum(x["calls"] for x in features)
    total_cached = sum(x["cached"] for x in features)

    # "Are the numbers below real?" — true when a rate table is configured, and
    # ALSO when the rows carry a cost the provider itself reported. The portal
    # assistant is priced by the Claude SDK rather than by the table (an agent
    # turn is billed at three input rates at once, so no flat per-million figure
    # can price it), and reporting those real costs as unconfigured would send an
    # operator hunting for a setting that would not change them.
    table_set = bool(parse_price_table(_settings.ai_price_table))
    priced = table_set or total_cost > 0

    out: dict = {
        "window_days": days,
        "prices_configured": priced,
        "price_source": ("rate table" if table_set else
                         "provider-reported" if priced else "none"),
        "monthly_budget_per_school": _settings.ai_monthly_budget_per_school or None,
        "totals": {
            "calls": total_calls,
            "cost": round(total_cost, 6),
            "cache_hit_rate": round(total_cached / total_calls, 3) if total_calls else 0.0,
        },
        "by_feature": features,
        "refusals": [
            {"feature": f, "reason": err or "", "calls": int(n)} for f, err, n in refused
        ],
        "active_users": len(actors),
        "by_actor": actors[:ACTOR_LIMIT],
    }

    if students > 0:
        annual = total_cost * (365.0 / days)
        out["per_student"] = {
            "students": students,
            "annual_cost_per_student": round(annual / students, 4),
            # Compared against the main tier's Rs. 49/student/year (report §1).
            "price_per_student_year": 49.0,
            "share_of_price": round((annual / students) / 49.0, 4) if students else None,
        }
    if not priced:
        out["note"] = (
            "AI_PRICE_TABLE is not configured and no provider reported a cost, "
            "so every cost reads 0. Set it "
            "(model:input_per_million:output_per_million,...) to get real figures."
        )
    elif not table_set:
        out["note"] = (
            "Costs are the provider's own reported figures, in USD. Features that "
            "run through app.llm still need AI_PRICE_TABLE to be priced; set it in "
            "USD so one column does not hold two currencies."
        )
    return out
