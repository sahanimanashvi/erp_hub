"""Student submissions and teacher grading."""

from __future__ import annotations

from fastapi import APIRouter, Depends, status
from skolar_common.exceptions import ConflictError, NotFoundError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.scope import assert_course_in_scope, assert_own_student_id, assert_teaches
from app.api.serialize import orm_to_dict as _ser
from app.repositories import (
    AssignmentRepository,
    CourseRepository,
    GradeRepository,
    SubmissionRepository,
)
from app.schemas import GradeCreate, GradeOut, SubmissionCreate, SubmissionOut

router = APIRouter(prefix="/api/lms", tags=["submissions"])

_submit = require(Permission.SUBMISSION_WRITE)
_read_sub = require(Permission.SUBMISSION_READ)
_grade = require(Permission.GRADE_WRITE)


@router.post("/assignments/{assignment_id}/submissions", response_model=SubmissionOut,
             status_code=status.HTTP_201_CREATED)
async def submit(
    assignment_id: str,
    body: SubmissionCreate,
    principal: Principal = Depends(_submit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SubmissionOut:
    assignment = await AssignmentRepository(db).get(assignment_id)
    if assignment is None:
        raise NotFoundError("Assignment not found")
    # Two checks the handler never made. SUBMISSION_WRITE is school-wide, so a
    # pupil could hand work in against another class's assignment, and could
    # file it under any student_id they typed. Both are refused before anything
    # is written; staff are unaffected.
    course = await CourseRepository(db).get(str(assignment.course_id))
    if course is not None:
        await assert_course_in_scope(course, principal, db)
    await assert_own_student_id(body.student_id, principal, db)
    repo = SubmissionRepository(db)
    existing, _ = await repo.list_paginated(
        limit=1, offset=0, assignment_id=assignment_id, student_id=body.student_id
    )
    if existing:
        raise ConflictError("A submission already exists for this student")
    row = await repo.create(
        school_id=active_school_id(principal), assignment_id=assignment_id, **body.model_dump()
    )
    return SubmissionOut.model_validate(_ser(row))


@router.get("/assignments/{assignment_id}/submissions", response_model=Page[SubmissionOut])
async def list_submissions(
    assignment_id: str,
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(_read_sub),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[SubmissionOut]:
    # Every teacher holds SUBMISSION_READ; the course has to be theirs or their
    # class's, or any teacher could read any class's work by assignment id.
    assignment = await AssignmentRepository(db).get(assignment_id)
    if assignment is None:
        raise NotFoundError("Assignment not found")
    course = await CourseRepository(db).get(str(assignment.course_id))
    await assert_teaches(course, principal, db, what="assignment")
    rows, total = await SubmissionRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, assignment_id=assignment_id
    )
    return Page.create([SubmissionOut.model_validate(_ser(r)) for r in rows],
                       total=total, params=pg)


@router.post("/submissions/{submission_id}/grade", response_model=GradeOut,
             status_code=status.HTTP_201_CREATED)
async def grade_submission(
    submission_id: str,
    body: GradeCreate,
    principal: Principal = Depends(_grade),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> GradeOut:
    sub_repo = SubmissionRepository(db)
    submission = await sub_repo.get(submission_id)
    if submission is None:
        raise NotFoundError("Submission not found")

    grade_repo = GradeRepository(db)
    existing, _ = await grade_repo.list_paginated(limit=1, offset=0, submission_id=submission_id)
    if existing:
        # Re-grade: update in place.
        grade = existing[0]
        await grade_repo.update(grade, points=body.points, feedback=body.feedback,
                                graded_by=principal.user_id)
    else:
        grade = await grade_repo.create(
            school_id=active_school_id(principal), submission_id=submission_id,
            points=body.points, feedback=body.feedback, graded_by=principal.user_id,
        )
    submission.status = "graded"
    await sub_repo.session.flush()
    return GradeOut.model_validate(_ser(grade))
