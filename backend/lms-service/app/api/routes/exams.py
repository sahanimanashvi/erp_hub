"""Exams and the gradebook (exam results)."""

from __future__ import annotations

import asyncio
import uuid

from fastapi import APIRouter, Depends, status
from skolar_common.audit import record_audit
from skolar_common.events import EventEnvelope, EventType, publish_event
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from skolar_common.results import formal_results, merge_results
from skolar_common.teacher_scope import (
    assert_section_in_scope,
    assert_student_in_scope,
    my_section_ids,
    my_staff_id,
)
from sqlalchemy import false as sa_false
from sqlalchemy import or_, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.scope import assert_teaches
from app.api.serialize import orm_to_dict as _ser
from app.models import Exam
from app.repositories import ExamRepository, ExamResultRepository
from app.schemas import ExamCreate, ExamOut, ExamResultCreate, ExamResultOut, ExamUpdate

router = APIRouter(prefix="/api/lms", tags=["exams"])

_manage = require(Permission.LMS_MANAGE)
_read = require(Permission.LMS_READ)
_grade = require(Permission.GRADE_WRITE)
# Students and parents hold LMS_READ, so it cannot gate anything that returns
# somebody else's marks. SUBMISSION_READ is staff-only (principal + teacher).
_marks = require(Permission.SUBMISSION_READ)


@router.get("/my-grades")
async def my_grades(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """The logged-in student's OWN exam results across all exams (self-service)."""
    if principal.user_id is None:
        return []
    student = (await db.execute(
        text("SELECT id FROM students WHERE user_id = :u LIMIT 1"), {"u": str(principal.user_id)}
    )).first()
    if student is None:
        return []
    rows = (await db.execute(text(
        "SELECT e.title, e.exam_type, e.exam_date, e.max_marks, "
        "r.marks_obtained, r.is_absent, r.grade_letter, r.remarks, s.name AS subject "
        "FROM exam_results r JOIN exams e ON e.id = r.exam_id "
        "LEFT JOIN subjects s ON s.id = e.subject_id "
        "WHERE r.student_id = :sid ORDER BY e.exam_date DESC NULLS LAST"
    ), {"sid": str(student.id)})).all()
    gradebook = [{
        "exam": r.title, "exam_type": r.exam_type, "subject": r.subject,
        "exam_date": r.exam_date.isoformat() if r.exam_date else None,
        # None, not 0.0, for an absentee — the same shape the formal-exam side
        # already returns, so merge_results and every portal reading it need no
        # special case for where a mark came from.
        "marks_obtained": None if r.is_absent else float(r.marks_obtained),
        "is_absent": bool(r.is_absent),
        "max_marks": r.max_marks,
        "grade_letter": r.grade_letter, "remarks": r.remarks,
    } for r in rows]
    # Formal exam marks live in the ERP store and used to be invisible here, so a
    # student whose school marks through Result Management saw an empty page.
    # published_only: the child sees a formal result once the school releases it,
    # and a paper held back hides its gradebook twin rather than being replaced
    # by it (TCH-059).
    formal = await formal_results(db, student.id)
    return merge_results(formal, gradebook, published_only=True)


@router.get("/results/by-student/{student_id}")
async def results_by_student(
    student_id: str,
    principal: Principal = Depends(_marks),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """Any one student's exam results, in the same shape as ``/my-grades``.

    Powers staff-side report-card generation: a principal/teacher builds a
    marksheet for each student in a section by calling this per student.

    Gated by SUBMISSION_READ, which only staff hold. It used to be LMS_READ on
    the stated assumption that "only staff can read another student's marks" —
    but students and parents hold LMS_READ too, so any pupil could read any
    classmate's marksheet by passing their id. Students have /my-grades and
    parents have /children/{id}/grades, both of which resolve the subject from
    the token instead of trusting the URL.

    And every teacher holds SUBMISSION_READ, school-wide, so a teacher is held
    to the pupils of the sections they teach, as everywhere else.
    """
    await assert_student_in_scope(student_id, principal, db)
    rows = (await db.execute(text(
        "SELECT e.title, e.exam_type, e.exam_date, e.max_marks, "
        "r.marks_obtained, r.is_absent, r.grade_letter, r.remarks, s.name AS subject "
        "FROM exam_results r JOIN exams e ON e.id = r.exam_id "
        "LEFT JOIN subjects s ON s.id = e.subject_id "
        "WHERE r.student_id = :sid ORDER BY e.exam_date DESC NULLS LAST"
    ), {"sid": str(student_id)})).all()
    gradebook = [{
        "exam": r.title, "exam_type": r.exam_type, "subject": r.subject,
        "exam_date": r.exam_date.isoformat() if r.exam_date else None,
        # None, not 0.0, for an absentee — the same shape the formal-exam side
        # already returns, so merge_results and every portal reading it need no
        # special case for where a mark came from.
        "marks_obtained": None if r.is_absent else float(r.marks_obtained),
        "is_absent": bool(r.is_absent),
        "max_marks": r.max_marks,
        "grade_letter": r.grade_letter, "remarks": r.remarks,
    } for r in rows]
    # Staff-side, so formal marks show as soon as they are entered — a report
    # card is built before the results are released, not after.
    formal = await formal_results(db, student_id)
    return merge_results(formal, gradebook, published_only=False)


@router.post("/exams", response_model=ExamOut, status_code=status.HTTP_201_CREATED)
async def create_exam(
    body: ExamCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamOut:
    """Create a mark sheet, stamped with who made it and for which class.

    ``teacher_id`` comes from the caller's own staff row, never from the body —
    a sheet cannot be filed under someone else's name — and the section has to
    be one the caller teaches.
    """
    await assert_section_in_scope(body.section_id, principal, db)
    row = await ExamRepository(db).create(
        school_id=active_school_id(principal),
        teacher_id=await my_staff_id(principal, db),
        **body.model_dump(),
    )
    return ExamOut.model_validate(_ser(row))


@router.get("/exams", response_model=Page[ExamOut])
async def list_exams(
    pg: PaginationParams = Depends(),
    course_id: uuid.UUID | None = None,
    section_id: uuid.UUID | None = None,
    mine: bool = False,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[ExamOut]:
    """Mark sheets, narrowed to what the caller may see.

    A teacher gets their own sheets and their own sections' sheets, and nothing
    else. The portal's "My Mark Sheets" table read this endpoint unfiltered and
    printed every sheet in the school under that heading; ``mine`` lets a
    principal ask the same question about themselves without changing the rule
    for everyone.
    """
    filters: dict = {}
    if course_id:
        filters["course_id"] = course_id
    if section_id:
        await assert_section_in_scope(section_id, principal, db)
        filters["section_id"] = section_id

    scope = await _readable_exam_scope(principal, db, mine=mine)
    rows, total = await ExamRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, extra_where=scope, **filters
    )
    return Page.create([ExamOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


async def _readable_exam_scope(principal: Principal, db: AsyncSession, *, mine: bool):
    """The WHERE clause narrowing mark sheets to the caller's own.

    Returns None when no narrowing applies. A sheet counts as the caller's when
    they created it OR it belongs to a section they teach — the second half
    matters because a sheet created before ``teacher_id`` existed carries NULL,
    and because two teachers can share a class.
    """
    mine_sections = await my_section_ids(principal, db)
    if mine_sections is None and not mine:
        return None
    staff_id = await my_staff_id(principal, db)
    clauses = []
    if staff_id:
        clauses.append(Exam.teacher_id == staff_id)
    if mine_sections:
        clauses.append(Exam.section_id.in_(mine_sections))
    if not clauses:
        # A caller we cannot attribute anything to sees nothing rather than
        # everything — the failure mode has to be empty, not the whole school.
        return sa_false()
    return or_(*clauses)


@router.get("/exams/{exam_id}", response_model=ExamOut)
async def get_exam(
    exam_id: str,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamOut:
    """One mark sheet by id — what reopening a saved gradebook entry needs."""
    row = await ExamRepository(db).get(exam_id)
    if row is None:
        raise NotFoundError("Exam not found")
    await assert_section_in_scope(row.section_id, principal, db)
    return ExamOut.model_validate(_ser(row))


@router.patch("/exams/{exam_id}", response_model=ExamOut)
async def update_exam(
    exam_id: str,
    body: ExamUpdate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamOut:
    """Correct a mark sheet's own details.

    Without this a sheet was write-once: every save from the Gradebook created a
    new one, so a wrong maximum or a mistyped title could only be duplicated,
    never fixed.
    """
    repo = ExamRepository(db)
    row = await repo.get(exam_id)
    if row is None:
        raise NotFoundError("Exam not found")
    await assert_section_in_scope(row.section_id, principal, db)
    data = body.model_dump(exclude_unset=True)
    if "section_id" in data:
        await assert_section_in_scope(data["section_id"], principal, db)
    await repo.update(row, **data)
    return ExamOut.model_validate(_ser(row))


@router.post("/exams/{exam_id}/results", response_model=ExamResultOut,
             status_code=status.HTTP_201_CREATED)
async def record_result(
    exam_id: str,
    body: ExamResultCreate,
    principal: Principal = Depends(_grade),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ExamResultOut:
    exam = await ExamRepository(db).get(exam_id)
    if exam is None:
        raise NotFoundError("Exam not found")

    # A mark has to fit the paper it is on. 150 out of 100 was stored as 150.00
    # and displayed as "150% A+", and the negative case reached a division and
    # answered 500 — the schema's ge=0 now catches that one, and this catches the
    # other end. Both are 422s with a sentence the teacher can act on.
    max_marks = int(exam.max_marks or 0)
    if body.marks_obtained is not None and max_marks and float(body.marks_obtained) > max_marks:
        raise ValidationError(
            f"A mark of {float(body.marks_obtained):g} is above this exam's maximum of {max_marks}."
        )
    # The sheet's own section is the cohort; without it fall back to the
    # teacher's sections, so a legacy sheet with no section still cannot be used
    # to record a mark for a child in another teacher's class.
    await assert_section_in_scope(exam.section_id, principal, db)
    await assert_student_in_scope(body.student_id, principal, db, section_id=exam.section_id)

    repo = ExamResultRepository(db)
    existing, _ = await repo.list_paginated(
        limit=1, offset=0, exam_id=exam_id, student_id=body.student_id
    )
    school_id = active_school_id(principal)
    # Re-recording corrects the mark rather than being rejected. This used to
    # raise 409, and with no PATCH or DELETE anywhere on exam_results a mistyped
    # mark was permanent — the gradebook could never be saved twice.
    if existing:
        row = existing[0]
        await repo.update(row, **body.model_dump())
    else:
        row = await repo.create(school_id=school_id, exam_id=exam_id, **body.model_dump())

    # Emit exam.graded for the unified data layer (feeds the Student-360 average).
    try:
        max_marks = int(getattr(exam, "max_marks", 0) or 0)
        # An absentee has no score to contribute to the Student-360 average —
        # counting them as 0 would drag it down for a paper they never sat.
        score_pct = (
            round(float(body.marks_obtained) / max_marks * 100, 1)
            if max_marks and body.marks_obtained is not None
            else None
        )
        await asyncio.to_thread(
            publish_event,
            EventEnvelope(
                type=EventType.EXAM_GRADED,
                school_id=str(school_id),
                student_id=str(body.student_id),
                subject_id=str(getattr(exam, "subject_id", "") or "") or None,
                actor_id=principal.user_id,
                payload={
                    "exam_id": str(exam_id),
                    "marks_obtained": (
                        float(body.marks_obtained) if body.marks_obtained is not None else None
                    ),
                    "is_absent": body.is_absent,
                    "max_marks": max_marks,
                    "score_pct": score_pct,
                },
            ),
        )
    except Exception:  # noqa: BLE001 — the bus must never break grading
        pass
    await record_audit(db, school_id=school_id, actor_user_id=principal.user_id,
                       action="grade.record", entity_type="exam", entity_id=exam_id,
                       summary=f"{'Updated' if existing else 'Recorded'} "
                               + ("absent" if body.is_absent
                                  else f"{body.marks_obtained}/{getattr(exam, 'max_marks', '?')}")
                               + f" on '{getattr(exam, 'title', 'exam')}' for a student")
    return ExamResultOut.model_validate(_ser(row))


@router.get("/exams/{exam_id}/results", response_model=Page[ExamResultOut])
async def list_results(
    exam_id: str,
    pg: PaginationParams = Depends(),
    # Staff-only for the same reason as results_by_student: this is every
    # student's mark for the exam.
    principal: Principal = Depends(_marks),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[ExamResultOut]:
    # Every teacher holds SUBMISSION_READ; the sheet has to be theirs or their
    # class's, or any teacher could read any class's marks by exam id.
    exam = await ExamRepository(db).get(exam_id)
    if exam is None:
        raise NotFoundError("Exam not found")
    await assert_teaches(exam, principal, db, what="mark sheet")
    rows, total = await ExamResultRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, exam_id=exam_id
    )
    return Page.create([ExamResultOut.model_validate(_ser(r)) for r in rows],
                       total=total, params=pg)
