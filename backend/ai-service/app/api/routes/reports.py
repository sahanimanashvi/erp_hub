"""AI Reports — narrative student performance reports from marks + notes."""

from __future__ import annotations

import uuid

import asyncio
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, status
from skolar_common.events import EventEnvelope, EventType, publish_event
from skolar_common.exceptions import NotFoundError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    active_school_id, get_governor, get_provider, get_tenant_db, require,
)
from app.api.serialize import orm_to_dict as _ser
from app.governor import Governor
from app.llm import LLMProvider
from app.repositories import ReportRepository
from app.schemas import ReportCreate, ReportOut

router = APIRouter(prefix="/api/ai", tags=["reports"])

_reports = require(Permission.AI_REPORTS)
# Reading the reports is staff-only too. It was AI_TUTOR, which every student
# and parent holds, so any of them could list every report in the school: each
# child's name, the narrative about their marks, and drafts no one had signed
# off. No family screen reads this list (the reports reach home, if at all,
# through the school), so the staff permission that writes them reads them.
_read = _reports

_KIND_TITLES = {
    "performance": "Performance Report",
    "term": "Term Report",
    "remark": "Progress Remark",
}


@router.post("/reports", response_model=ReportOut, status_code=status.HTTP_201_CREATED)
async def generate_report(
    body: ReportCreate,
    principal: Principal = Depends(_reports),
    db: AsyncSession = Depends(get_tenant_db),
    provider: LLMProvider = Depends(get_provider),
    governor: Governor = Depends(get_governor),
) -> ReportOut:
    subjects = [s.model_dump() for s in body.subjects]

    async def _call(model: str):
        text = await provider.report(
            student_name=body.student_name, kind=body.kind,
            subjects=subjects, notes=body.notes,
        )
        tin, tout = getattr(provider, "last_usage", (0, 0))
        return text, tin, tout

    async def _fallback():
        return await provider.report(
            student_name=body.student_name, kind=body.kind,
            subjects=subjects, notes=body.notes,
        )

    # NOT cacheable. The governor's cache is keyed on content and deliberately
    # shared across schools (see governor.cache_key), which is safe only for
    # curriculum-level material. A report is about one named child and their
    # marks, so caching it here would risk serving one student's report to
    # another school. This request pays full price every time, by design.
    content, _decision = await governor.run(
        feature="report",
        school_id=str(active_school_id(principal)),
        payload={},
        call=_call,
        fallback=_fallback,
        cacheable=False,
        actor_id=principal.user_id,
    )
    title = f"{_KIND_TITLES.get(body.kind, 'Report')} — {body.student_name}"
    row = await ReportRepository(db).create(
        school_id=active_school_id(principal),
        student_id=body.student_id,
        student_name=body.student_name,
        kind=body.kind,
        title=title,
        content=content,
        created_by=principal.user_id,
    )
    return ReportOut.model_validate(_ser(row))


@router.post("/reports/{report_id}/approve", response_model=ReportOut)
async def approve_report(
    report_id: str,
    principal: Principal = Depends(_reports),
    db: AsyncSession = Depends(get_tenant_db),
) -> ReportOut:
    """Sign off on an AI-drafted report — §11's "a person signs off".

    Approval is a deliberate, separate act by a named human, recorded with who
    and when. It is not a flag the generating request can set for itself: that
    would make the safeguard decorative.
    """
    repo = ReportRepository(db)
    row = await repo.get(report_id)
    if row is None:
        raise NotFoundError("Report not found")
    if row.status == "approved":
        # Idempotent: re-approving must not overwrite the original attestation,
        # or the record would name whoever clicked last rather than who decided.
        return ReportOut.model_validate(_ser(row))

    row.status = "approved"
    row.approved_by = principal.user_id
    row.approved_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(row)

    # Same bus the student-record audit trail reads, so a sign-off is visible
    # alongside the attendance and grade changes it sits next to.
    try:
        await asyncio.to_thread(
            publish_event,
            EventEnvelope(
                type=EventType.AI_REPORT_APPROVED,
                school_id=str(row.school_id),
                student_id=str(row.student_id) if row.student_id else None,
                actor_id=principal.user_id,
                payload={"report_id": str(row.id), "kind": row.kind, "title": row.title},
            ),
        )
    except Exception:  # noqa: BLE001 — the bus must never break an approval
        pass

    return ReportOut.model_validate(_ser(row))


@router.get("/reports", response_model=Page[ReportOut])
async def list_reports(
    pg: PaginationParams = Depends(),
    student_id: uuid.UUID | None = None,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db),
) -> Page[ReportOut]:
    filters = {"student_id": student_id} if student_id else {}
    rows, total = await ReportRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, **filters
    )
    return Page.create([ReportOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)
