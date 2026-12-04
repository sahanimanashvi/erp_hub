"""Online Teacher Feedback — parents and students rate a teacher; staff review it.

The platform advertised this module with nothing behind it. Two audiences share
one endpoint set:

* a parent or student POSTs feedback about a teacher;
* the principal reads it, sees per-teacher averages, and marks each item
  reviewed or dismissed.

Feedback about a named person is sensitive, so the read side is the
principal's alone. It used to need COMM_ANNOUNCE, which every teacher holds, so
a teacher could list what families wrote about them and about colleagues, with
the id of each family who wrote it, and dismiss it before the principal saw it
(the same reasoning as message_reports.py). The submitter is recorded, so the
caller's own "mine" works, but never returned on the review side: the
principal's screen shows only the submitter's role, and naming the author
would discourage honesty and invite retaliation.
"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Query, status
from skolar_common.exceptions import NotFoundError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal, Role
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require, require_roles
from app.api.serialize import orm_to_dict as _ser
from app.models import TeacherFeedback
from app.repositories import TeacherFeedbackRepository
from app.schemas import (
    TeacherFeedbackCreate,
    TeacherFeedbackOut,
    TeacherFeedbackSummary,
    TeacherFeedbackUpdate,
    TeacherRating,
)

router = APIRouter(prefix="/api/comm", tags=["teacher-feedback"])

# Submitting is open to anyone who can use messaging (parents, students).
_submit = require(Permission.COMM_MESSAGE)
# Reading and triaging is the principal's (and the platform admin's) — see the
# module docstring.
_review = require_roles(Role.PRINCIPAL, Role.SUPERADMIN)


def _reviewed(row) -> TeacherFeedbackOut:
    """A row for the review screen: everything but who wrote it."""
    out = TeacherFeedbackOut.model_validate(_ser(row))
    out.submitted_by = None
    return out


@router.post("/teacher-feedback", response_model=TeacherFeedbackOut,
             status_code=status.HTTP_201_CREATED)
async def submit_feedback(
    body: TeacherFeedbackCreate,
    principal: Principal = Depends(_submit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> TeacherFeedbackOut:
    row = await TeacherFeedbackRepository(db).create(
        school_id=active_school_id(principal),
        submitted_by=principal.user_id,
        **body.model_dump(),
    )
    return TeacherFeedbackOut.model_validate(_ser(row))


@router.get("/teacher-feedback/mine")
async def my_feedback(
    principal: Principal = Depends(_submit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """The caller's own ratings, the latest per teacher, so a rating given stays
    shown after a reload (Student BUG-008). Only ever the caller's own rows."""
    rows = list((await db.execute(
        select(TeacherFeedback).where(TeacherFeedback.submitted_by == principal.user_id)
        .order_by(TeacherFeedback.created_at.desc())
    )).scalars())
    latest: dict[str, dict] = {}
    for r in rows:
        latest.setdefault(str(r.teacher_id), {
            "teacher_id": str(r.teacher_id), "rating": r.rating, "category": r.category,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        })
    return list(latest.values())


@router.get("/teacher-feedback", response_model=Page[TeacherFeedbackOut])
async def list_feedback(
    pg: PaginationParams = Depends(),
    teacher_id: str | None = Query(None),
    status_filter: str | None = Query(None, alias="status"),
    _: Principal = Depends(_review),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[TeacherFeedbackOut]:
    stmt = select(TeacherFeedback)
    if teacher_id:
        stmt = stmt.where(TeacherFeedback.teacher_id == teacher_id)
    if status_filter:
        stmt = stmt.where(TeacherFeedback.status == status_filter)

    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = (
        await db.scalars(
            stmt.order_by(TeacherFeedback.created_at.desc()).limit(pg.limit).offset(pg.offset)
        )
    ).all()
    return Page.create([_reviewed(r) for r in rows], total=total, params=pg)


@router.get("/teacher-feedback/summary", response_model=TeacherFeedbackSummary)
async def feedback_summary(
    _: Principal = Depends(_review),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> TeacherFeedbackSummary:
    total = await db.scalar(select(func.count()).select_from(TeacherFeedback)) or 0
    counts = dict(
        (await db.execute(
            select(TeacherFeedback.status, func.count()).group_by(TeacherFeedback.status)
        )).all()
    )
    avg = await db.scalar(select(func.avg(TeacherFeedback.rating))) or 0

    per_teacher = (
        await db.execute(
            select(TeacherFeedback.teacher_id, func.count(), func.avg(TeacherFeedback.rating))
            .group_by(TeacherFeedback.teacher_id)
            .order_by(func.avg(TeacherFeedback.rating).asc())   # weakest first — that is the signal
        )
    ).all()

    return TeacherFeedbackSummary(
        total=int(total),
        new_count=int(counts.get("new", 0)),
        reviewed_count=int(counts.get("reviewed", 0)),
        dismissed_count=int(counts.get("dismissed", 0)),
        average_rating=round(float(avg), 2),
        by_teacher=[
            TeacherRating(teacher_id=str(t), count=int(c), average=round(float(a), 2))
            for t, c, a in per_teacher
        ],
    )


@router.patch("/teacher-feedback/{feedback_id}", response_model=TeacherFeedbackOut)
async def review_feedback(
    feedback_id: str,
    body: TeacherFeedbackUpdate,
    principal: Principal = Depends(_review),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> TeacherFeedbackOut:
    repo = TeacherFeedbackRepository(db)
    row = await repo.get(feedback_id)
    if row is None:
        raise NotFoundError("Feedback not found")

    row.status = body.status
    # Record who acted and when — a review with no reviewer is not an attestation.
    row.reviewed_by = principal.user_id if body.status != "new" else None
    row.reviewed_at = datetime.now(timezone.utc) if body.status != "new" else None
    return _reviewed(row)
