"""Skolar Kids progress — the Nursery–Class 5 app's finished steps.

Skolar Kids (the skolar-bot repo, served at /kids and as an Android app) keeps a
child's stars on the device. A student who signs in with their school account
sends each finished step here, so the school holds it and a teacher can see it.
The contract is the app's ``docs/kids-api.md``; both of its clients are written
against it.

  POST /api/kids/progress/attempts         a student sends a batch (idempotent)
  GET  /api/kids/progress/me               that student's best per step
  GET  /api/kids/progress/students         staff: a class (or the school) at a glance
  GET  /api/kids/progress/students/{id}    staff: one student's best per step

The student is always whoever the token says — the batch never names one — so a
pupil cannot file progress under a classmate. Reading is staff-only beyond /me,
with the same school-wide SUBMISSION_READ the rest of the LMS uses.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query
from pydantic import ValidationError
from skolar_common.exceptions import ForbiddenError, NotFoundError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.scope import my_student_row
from app.models import KidsAttempt
from app.schemas import (
    KidsAccepted,
    KidsAttemptBatch,
    KidsAttemptIn,
    KidsRejected,
    KidsStepBest,
    KidsStudentSummary,
)

router = APIRouter(prefix="/api/kids/progress", tags=["kids"])

# Students hold SUBMISSION_WRITE ("submit their own work") and LMS_READ; staff
# hold SUBMISSION_READ. No new permission: a finished step is a student's own
# work, and reading it is reading submissions.
_send = require(Permission.SUBMISSION_WRITE)
_mine = require(Permission.LMS_READ)
_staff = require(Permission.SUBMISSION_READ)

NOT_A_STUDENT = "Only a student's own progress is recorded. Sign in with a student account."


def check_attempts(batch: KidsAttemptBatch) -> tuple[list[KidsAttemptIn], list[KidsRejected]]:
    """Each attempt on its own: the valid ones, and the rest with a reason."""
    good: list[KidsAttemptIn] = []
    bad: list[KidsRejected] = []
    for raw in batch.attempts:
        try:
            good.append(KidsAttemptIn.model_validate(raw))
        except ValidationError as err:
            cid = raw.get("client_id") if isinstance(raw, dict) else None
            if isinstance(cid, str) and cid:
                first = err.errors()[0]
                where = ".".join(str(x) for x in first.get("loc", ())) or "attempt"
                bad.append(KidsRejected(client_id=cid[:64], reason=f"{where}: {first.get('msg', 'invalid')}"[:200]))
    return good, bad


def attempt_rows(batch: KidsAttemptBatch, attempts: list[KidsAttemptIn], *, school_id: str,
                 student_id: str) -> list[dict]:
    """The checked attempts as insert rows. Apart from the route so it can be tested."""
    return [
        {
            "school_id": uuid.UUID(school_id),
            "student_id": uuid.UUID(student_id),
            "client_id": uuid.UUID(a.client_id),
            "step_id": a.step_id,
            "grade": a.grade,
            "subject": a.subject,
            "kind": a.kind,
            "score": a.score,
            "max_score": a.max_score,
            "stars": a.stars,
            "duration_ms": a.duration_ms,
            "item": a.item,
            "started_at": a.started_at,
            "finished_at": a.finished_at,
            "app_version": batch.app_version,
            "device_id": batch.device_id,
        }
        for a in attempts
    ]


@router.post("/attempts", response_model=KidsAccepted)
async def send_attempts(
    body: KidsAttemptBatch,
    principal: Principal = Depends(_send),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> KidsAccepted:
    student = await my_student_row(principal, db)
    if student is None:
        raise ForbiddenError(NOT_A_STUDENT)
    good, bad = check_attempts(body)
    if good:
        rows = attempt_rows(body, good, school_id=active_school_id(principal), student_id=str(student.id))
        # A client_id already held (a batch re-sent after a lost answer) is
        # skipped and still reported as accepted: the server has it, which is
        # all the client needs to know to drop it from its queue.
        await db.execute(
            insert(KidsAttempt).values(rows).on_conflict_do_nothing(constraint="uq_kids_attempt_client")
        )
    return KidsAccepted(accepted=[a.client_id for a in good], rejected=bad)


_BEST_SQL = """
    SELECT step_id, min(grade) AS grade, min(subject) AS subject, min(kind) AS kind,
           max(stars) AS best_stars, count(*) AS attempts,
           count(DISTINCT item) AS items_done, max(finished_at) AS last_at
    FROM kids_attempts
    WHERE student_id = :student
    GROUP BY step_id
    ORDER BY step_id
"""


async def _best_per_step(db: AsyncSession, student_id) -> list[KidsStepBest]:
    rows = (await db.execute(text(_BEST_SQL), {"student": str(student_id)})).mappings().all()
    return [KidsStepBest(**r) for r in rows]


@router.get("/me", response_model=list[KidsStepBest])
async def my_progress(
    principal: Principal = Depends(_mine),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[KidsStepBest]:
    """The signed-in student's best result per step — what a new tablet restores."""
    student = await my_student_row(principal, db)
    if student is None:
        raise ForbiddenError(NOT_A_STUDENT)
    return await _best_per_step(db, student.id)


# Best per step first, then per student: replaying a step keeps the best stars
# rather than adding them up, the same rule as the app's own "My stars".
_SUMMARY_SQL = """
    WITH best AS (
        SELECT student_id, step_id, max(stars) AS stars, count(*) AS n, max(finished_at) AS last_at
        FROM kids_attempts
        GROUP BY student_id, step_id
    ), per AS (
        SELECT student_id, count(*) AS steps_done, sum(stars) AS stars,
               sum(n) AS attempts, max(last_at) AS last_at
        FROM best
        GROUP BY student_id
    )
    SELECT s.id AS student_id,
           trim(concat_ws(' ', s.first_name, s.last_name)) AS name,
           s.admission_no, s.roll_no, s.section_id,
           coalesce(p.steps_done, 0) AS steps_done, coalesce(p.stars, 0) AS stars,
           coalesce(p.attempts, 0) AS attempts, p.last_at
    FROM students s
    {join} per p ON p.student_id = s.id
    {where}
    ORDER BY {order}
    LIMIT :limit
"""


@router.get("/students", response_model=list[KidsStudentSummary])
async def class_progress(
    section_id: uuid.UUID | None = Query(default=None, description="One class section; omit for every student with progress"),
    limit: int = Query(default=200, ge=1, le=1000),
    _: Principal = Depends(_staff),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[KidsStudentSummary]:
    """Each student's steps done and stars. With a section, every pupil in it is
    listed — those who have not started too, which is what a teacher looks for."""
    if section_id is not None:
        sql = _SUMMARY_SQL.format(join="LEFT JOIN", where="WHERE s.section_id = :section",
                                  order="s.roll_no NULLS LAST, name")
        params = {"section": str(section_id), "limit": limit}
    else:
        sql = _SUMMARY_SQL.format(join="JOIN", where="", order="p.last_at DESC")
        params = {"limit": limit}
    rows = (await db.execute(text(sql), params)).mappings().all()
    return [
        KidsStudentSummary(**{**r, "student_id": str(r["student_id"]),
                              "section_id": str(r["section_id"]) if r["section_id"] else None})
        for r in rows
    ]


@router.get("/students/{student_id}", response_model=list[KidsStepBest])
async def student_progress(
    student_id: uuid.UUID,
    _: Principal = Depends(_staff),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[KidsStepBest]:
    exists = (await db.execute(text("SELECT 1 FROM students WHERE id = :s"), {"s": str(student_id)})).first()
    if exists is None:
        raise NotFoundError("Student not found")
    return await _best_per_step(db, student_id)
