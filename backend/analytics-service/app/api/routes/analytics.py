"""Cross-domain analytics endpoints — one call, server-aggregated."""

from __future__ import annotations

from functools import partial

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi import APIRouter, Depends
from skolar_common.exceptions import ForbiddenError
from skolar_common.rbac import Permission, Principal

from app.aggregator import build_academic, build_finance, build_overview, build_platform
from app.deps import bearer_token, current_principal, get_tenant_db, require, require_school
from app.platform_scope import platform_token
from app.schemas import Academic, Finance, Overview, PlatformOverview
from app.settings import get_settings
from app.student360 import build_student_360
from app.earlywarning import (
    build_early_warning,
    build_early_warning_cached,
    fill_missing_names,
)
from app.store import get_profile, student_history

router = APIRouter(prefix="/api/analytics", tags=["analytics"])

_view = require(Permission.ANALYTICS_VIEW)
# Learner-risk endpoints use a narrower grant so a class teacher can act on a
# struggling student without also being given the school's finance analytics.
_risk_view = require(Permission.STUDENT_RISK_VIEW)
_settings = get_settings()

# One shared client for downstream fan-out.
_client = httpx.AsyncClient()


async def aclose() -> None:
    await _client.aclose()


@router.get("/platform", response_model=PlatformOverview)
async def platform(
    principal: Principal = Depends(current_principal),
    token: str = Depends(bearer_token),
) -> PlatformOverview:
    # Superadmin only: aggregates across EVERY school. The caller should hold a
    # no-school token so downstream services return un-scoped (all-tenant) totals.
    if not principal.is_superadmin:
        raise ForbiddenError("Platform analytics are super-admin only")
    # A school picked in the Topbar must not narrow these (BUG-008).
    data = await build_platform(_client, _settings, platform_token(_settings, principal, token))
    return PlatformOverview.model_validate(data)


@router.get("/overview", response_model=Overview)
async def overview(
    _: Principal = Depends(_view),
    __: Principal = Depends(require_school),
    token: str = Depends(bearer_token),
) -> Overview:
    # strict: an unreachable service is a 503, never "0 students" with a 200.
    data = await build_overview(_client, _settings, token, strict=True)
    return Overview.model_validate(data)


@router.get("/academic", response_model=Academic)
async def academic(
    _: Principal = Depends(_view),
    __: Principal = Depends(require_school),
    token: str = Depends(bearer_token),
) -> Academic:
    data = await build_academic(_client, _settings, token, strict=True)
    return Academic.model_validate(data)


@router.get("/finance", response_model=Finance)
async def finance(
    _: Principal = Depends(_view),
    __: Principal = Depends(require_school),
    token: str = Depends(bearer_token),
) -> Finance:
    data = await build_finance(_client, _settings, token)
    return Finance.model_validate(data)


@router.get("/students/{student_id}/360")
async def student_360(
    student_id: str,
    _: Principal = Depends(_view),
    __: Principal = Depends(require_school),
    token: str = Depends(bearer_token),
) -> dict:
    """Phase 2/3 — the joined Student-360 view: identity + attendance + grades +
    fees + a first-pass risk flag, composed across modules in one call. The shape
    every AI feature (early-warning, personalisation) reads."""
    return await build_student_360(_client, _settings, token, student_id)


@router.get("/students/{student_id}/profile")
async def student_profile(
    student_id: str,
    _: Principal = Depends(_risk_view),
    principal: Principal = Depends(require_school),
    token: str = Depends(bearer_token),
) -> dict:
    """Phase 2 (materialise) — the SAME 360 shape, served from the event-fed
    `student_profiles` store: one indexed read, no HTTP fan-out. Returns
    materialized=False when the student has no folded events yet (fall back to
    the live /360).

    The read is RLS-scoped to the caller's school, so a cross-school student id
    is indistinguishable from an unmaterialised one."""
    import asyncio

    profile = await asyncio.to_thread(
        partial(
            get_profile,
            student_id,
            school_id=principal.school_id,
            bypass=principal.is_superadmin and principal.school_id is None,
        )
    )
    return profile or {"student_id": student_id, "materialized": False}


@router.get("/students/{student_id}/history")
async def student_history_route(
    student_id: str,
    limit: int = 50,
    _: Principal = Depends(_risk_view),
    principal: Principal = Depends(require_school),
    token: str = Depends(bearer_token),
) -> dict:
    """The audited events behind a learner's profile — newest first.

    Answers "who recorded this, and when", which the risk score alone cannot.
    Same narrow grant as the flags themselves: pastoral staff, never the student
    or parent."""
    import asyncio

    events = await asyncio.to_thread(
        partial(
            student_history,
            student_id,
            school_id=principal.school_id,
            bypass=principal.is_superadmin and principal.school_id is None,
            limit=min(max(limit, 1), 200),
        )
    )
    return {"student_id": student_id, "count": len(events), "events": events}


@router.get("/class-results")
async def class_results(
    _: Principal = Depends(_view),
    __: Principal = Depends(require_school),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Average mark and failure rate for every class-section.

    The early-warning list answers "which students are in trouble". This answers
    the question a principal asks next — "which CLASS is in trouble" — which no
    screen showed: a section averaging 61% with 15% failing needs a conversation
    with its teacher, not with fifteen children.

    Marks are normalised to a percentage of each exam's max_marks before they are
    averaged. Exams are not all out of 100, so averaging the raw figures would
    quietly rank a class sitting easier papers above one sitting harder ones.
    """
    rows = (await db.execute(text(
        "SELECT c.name AS class_name, se.name AS section, "
        "       count(*) AS results, "
        "       round(avg(r.marks_obtained * 100.0 / nullif(e.max_marks, 0)), 1) AS average_pct, "
        "       sum(CASE WHEN r.marks_obtained * 100.0 / nullif(e.max_marks, 0) < 40 THEN 1 ELSE 0 END) AS failing, "
        "       count(DISTINCT r.student_id) AS students "
        "FROM exam_results r "
        "JOIN students s ON s.id = r.student_id "
        "JOIN sections se ON se.id = s.section_id "
        "JOIN classes c ON c.id = se.class_id "
        "JOIN exams e ON e.id = r.exam_id "
        "WHERE e.max_marks > 0 "
        "GROUP BY c.name, se.name "
        "ORDER BY average_pct ASC NULLS LAST"
    ))).all()

    out = []
    for r in rows:
        avg = float(r.average_pct) if r.average_pct is not None else None
        fail_rate = round(100.0 * (r.failing or 0) / r.results, 1) if r.results else 0.0
        out.append({
            "class": f"{r.class_name} {r.section}".strip(),
            "students": r.students,
            "results": r.results,
            "average_pct": avg,
            "failing": r.failing or 0,
            "fail_rate_pct": fail_rate,
            # Weakest first is the useful order, so name the ones that need looking at.
            "needs_attention": bool(avg is not None and (avg < 50 or fail_rate >= 10)),
        })
    graded = [o for o in out if o["average_pct"] is not None]
    return {
        "classes": out,
        "school_average_pct": round(sum(o["average_pct"] for o in graded) / len(graded), 1) if graded else None,
        "classes_needing_attention": sum(1 for o in out if o["needs_attention"]),
    }


@router.get("/early-warning")
async def early_warning(
    limit: int = 100,
    live: bool = False,
    _: Principal = Depends(_risk_view),
    principal: Principal = Depends(require_school),
    token: str = Depends(bearer_token),
) -> dict:
    """Phase 4 — the students who need attention now, ranked by risk, each with a
    reason. Cheap default: one indexed read of the materialised store + cached
    narratives. Pass `?live=1` to force a fresh HTTP fan-out over the roster.

    The store read is RLS-scoped to the caller's school; the `live` path is
    already scoped by the downstream services' own RLS."""
    import asyncio

    if live:
        return await build_early_warning(_client, _settings, token, min(max(limit, 1), 200))
    bypass = principal.is_superadmin and principal.school_id is None
    out = await asyncio.to_thread(
        partial(
            build_early_warning_cached,
            min(max(limit, 1), 500),
            school_id=principal.school_id,
            bypass=bypass,
        )
    )
    # Nothing on the event bus carries a name, so a profile folded from events
    # knows the learner only by id — and the dashboard panel showed that uuid
    # where the student's name belongs. The roster is asked once and the answer
    # is written back to the store, so this is free from the next request on.
    await fill_missing_names(
        _client, _settings, token, out.get("at_risk") or [],
        school_id=principal.school_id, bypass=bypass,
    )
    return out
