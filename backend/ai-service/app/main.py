"""ai-service entrypoint.

Module 13: AI Engine — the AI Tutor (grounded RAG chat), a tenant-scoped knowledge
corpus, AI-generated performance reports, the portal assistant, homework marking
and the teacher's AI tools. Provider-agnostic (see ``app.llm.build_provider``):
OpenAI by default, Gemini or Claude when configured, or the central AI gateway on
a school server that holds no provider key; a deterministic offline provider
otherwise, so every endpoint works in a live demo. All data is RLS-scoped.
"""

import logging

from skolar_common.app_factory import create_app
from skolar_common.database import create_engine, create_session_factory
from skolar_common.health import build_health_router
from skolar_common.redis import create_redis

from app.api import deps
from app.api.routes import (
    assistant, board, documents, grading, internal_usage, lesson, reports, teacher, tutor,
    tutor_files, usage,
)

# The website-editing assistant is loaded SEPARATELY and tolerantly, because it
# is the only part of this service with a hard dependency on a module that can go
# missing (app/site_api.py, which is not in version control). When it did go
# missing, that one import took down the whole AI service: the portal chatbot,
# the tutor, grading, reports and the usage ledger all 404'd because a feature
# none of them use could not be imported.
#
# backend/server.py already refuses to let one bad service sink the others; this
# is the same rule one level down. If site_api returns, the router mounts again
# on the next restart with no code change.
try:
    from app.api.routes import site_agent
except ImportError as exc:  # pragma: no cover - depends on deployment contents
    site_agent = None
    logging.getLogger("skolar.ai").error(
        "website assistant unavailable, serving the rest of the AI service: %s", exc
    )
from datetime import UTC

from app import school_policy
from app.governor import Governor
from app.llm import build_provider, model_pair
from app.schemas import ProviderInfo
from app.settings import get_settings

settings = get_settings()

engine = create_engine(settings.database_url)
session_factory = create_session_factory(engine)
redis_client = create_redis(settings.redis_url)
provider = build_provider(settings)


async def _record_usage(**row) -> None:
    """Persist one ai_usage row. Own short-lived session with RLS bypassed: this
    is service-internal accounting, not a tenant request, and it must not depend
    on (or hold open) the caller's transaction — a request that fails after the
    model was billed still has to leave a record of the spend."""
    from sqlalchemy import text as _text

    from app.models import AiUsage

    async with session_factory() as s:
        await s.execute(_text("SET LOCAL app.bypass_rls = \'on\'"))
        s.add(AiUsage(**row))
        await s.commit()


async def _spent_this_month(school_id: str) -> int:
    """Micros this school has spent since the start of the current month."""
    from datetime import datetime

    from sqlalchemy import func, select
    from sqlalchemy import text as _text

    from app.models import AiUsage

    start = datetime.now(UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    async with session_factory() as s:
        await s.execute(_text("SET LOCAL app.bypass_rls = \'on\'"))
        return int(
            await s.scalar(
                select(func.coalesce(func.sum(AiUsage.cost_micros), 0)).where(
                    AiUsage.school_id == school_id,
                    AiUsage.created_at >= start,
                    # Refused and failed calls are rows too, and cost nothing.
                    # Summing them would let a month of refusals read as a month
                    # of spend and degrade a school that never got an answer.
                    AiUsage.status == "ok",
                )
            )
            or 0
        )


# The governor prices and records whatever the active provider actually calls.
_large, _small = model_pair(provider, settings)

# The school's plan, as the control plane pushed it. Token allowances are
# checked here only when this server calls a provider directly; behind the
# gateway they are enforced centrally, against the platform-wide ledger.
governor = Governor(settings=settings, redis=redis_client,
                    record=_record_usage, spend_fn=_spent_this_month,
                    large_model=_large, small_model=_small,
                    policy_fn=school_policy.checker(
                        session_factory, enforce_tokens=provider.name != "gateway"))

deps.configure(session_factory=session_factory, provider=provider, governor=governor)


async def _shutdown() -> None:
    await engine.dispose()
    await redis_client.aclose()


app = create_app(settings=settings, version="0.13.0", on_shutdown=_shutdown,
                 redis=redis_client)
app.include_router(
    build_health_router(service_name=settings.service_name, version="0.13.0",
                        engine=engine, redis_client=redis_client)
)
app.include_router(documents.router)
app.include_router(tutor.router)
app.include_router(lesson.router)
app.include_router(tutor_files.router)
app.include_router(assistant.router)
if site_agent is not None:
    app.include_router(site_agent.router)
app.include_router(reports.router)
app.include_router(grading.router)
app.include_router(usage.router)
app.include_router(internal_usage.router)
app.include_router(teacher.router)
app.include_router(board.router)


@app.get("/api/ai/boundaries", tags=["meta"])
async def ai_boundaries() -> dict:
    """What Skolar AI will not do, and why — §8's "selling point, not a limitation".

    Unauthenticated on purpose: a commitment a school cannot read before signing
    is not a commitment. These are refused in code by the governor, so this list
    and the system's behaviour cannot drift apart.
    """
    from app.boundaries import as_public_list

    return {"will_not_build": as_public_list()}


@app.get("/api/ai/provider", response_model=ProviderInfo, tags=["meta"])
async def provider_info() -> ProviderInfo:
    """Which LLM backend is active — lets portals show a live/offline badge."""
    return ProviderInfo(provider=provider.name, model=provider.model, live=provider.live)


@app.get("/", tags=["meta"])
async def root() -> dict:
    return {"service": settings.service_name, "status": "running", "docs": "/docs"}
