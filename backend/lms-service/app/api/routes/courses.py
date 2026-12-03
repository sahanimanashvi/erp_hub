"""Courses + their lessons and assignments (the authoring surface)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, status
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import assert_section_in_scope, is_teacher, my_staff_id
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.scope import assert_course_in_scope, is_staff, my_student_row
from app.api.serialize import orm_to_dict as _ser
from app.models import Lesson
from app.repositories import AssignmentRepository, CourseRepository, LessonRepository
from app.schemas import (
    AssignmentCreate,
    AssignmentOut,
    CourseCreate,
    CourseOut,
    CourseUpdate,
    LessonCreate,
    LessonOut,
)

router = APIRouter(prefix="/api/lms", tags=["courses"])

_manage = require(Permission.LMS_MANAGE)
_read = require(Permission.LMS_READ)


# ---- Courses ----
@router.post("/courses", response_model=CourseOut, status_code=status.HTTP_201_CREATED)
async def create_course(
    body: CourseCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> CourseOut:
    """Create a course, owned by whoever made it.

    ``teacher_id`` falls back to the caller's own staff row rather than staying
    null: a course with no owner is one nothing can be scoped by, which is how
    "My Courses" ended up listing other people's.
    """
    await assert_section_in_scope(body.section_id, principal, db)
    data = body.model_dump()
    data["teacher_id"] = data.get("teacher_id") or await my_staff_id(principal, db)
    row = await CourseRepository(db).create(school_id=active_school_id(principal), **data)
    return CourseOut.model_validate(_ser(row))


@router.get("/courses", response_model=Page[CourseOut])
async def list_courses(
    pg: PaginationParams = Depends(),
    # Typed as UUID, not str: these are compared against uuid columns, so a
    # malformed value reached Postgres as `invalid input syntax for type uuid`
    # and surfaced as a 500. The student portal passes whichever section_id it
    # is holding, so one bad value turned the whole page into "We couldn't load
    # your courses". FastAPI now rejects it with a 422 before any query runs.
    section_id: uuid.UUID | None = None,
    teacher_id: uuid.UUID | None = None,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[CourseOut]:
    filters: dict[str, uuid.UUID] = {}
    if section_id:
        filters["section_id"] = section_id
    if teacher_id:
        filters["teacher_id"] = teacher_id
    # A learner's list is their own section's, whatever they asked for. The
    # student portal always passes its own section_id, so this changes nothing
    # for it — but the endpoint itself did not enforce that, and calling it bare
    # returned every course in the school. Closing the course DETAIL route while
    # leaving the list open just moves the enumeration one call along.
    if not is_staff(principal):
        student = await my_student_row(principal, db)
        if student is None or student.section_id is None:
            return Page.create([], total=0, params=pg)
        filters["section_id"] = student.section_id
    rows, total = await CourseRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, **filters
    )
    return Page.create([CourseOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


@router.get("/courses/{course_id}", response_model=CourseOut)
async def get_course(
    course_id: str,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> CourseOut:
    row = await CourseRepository(db).get(course_id)
    if row is None:
        raise NotFoundError("Course not found")
    # The LIST is filtered by section, but this route was not, so a course
    # belonging to another class opened in full for anyone who knew its id —
    # LMS_READ is held by every student and parent in the school.
    await assert_course_in_scope(row, principal, db)
    return CourseOut.model_validate(_ser(row))


@router.patch("/courses/{course_id}", response_model=CourseOut)
async def update_course(
    course_id: str,
    body: CourseUpdate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> CourseOut:
    repo = CourseRepository(db)
    row = await repo.get(course_id)
    if row is None:
        raise NotFoundError("Course not found")
    await _assert_mine(row, principal, db)
    data = body.model_dump(exclude_unset=True)
    if "section_id" in data:
        await assert_section_in_scope(data["section_id"], principal, db)
    await repo.update(row, **data)
    return CourseOut.model_validate(_ser(row))


@router.delete("/courses/{course_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_course(
    course_id: str,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    """Remove a course, with its lessons and assignments.

    There was no DELETE route at all, so the verb answered 405 and a course
    created by mistake could never be removed by anyone — the only retirement
    path was PATCH status='archived', which the portal did not expose either.

    Lessons and assignments cascade at the FK; submissions and grades cascade
    from the assignment in turn, which is why this is only for a course nobody
    has worked through yet. A course with submissions against it is a record of
    what pupils did, so it is archived instead of erased.
    """
    repo = CourseRepository(db)
    row = await repo.get(course_id)
    if row is None:
        # Idempotent: the caller wanted it gone and it is gone.
        return None
    await _assert_mine(row, principal, db)
    graded = await db.scalar(text(
        "SELECT count(*) FROM submissions s "
        "JOIN assignments a ON a.id = s.assignment_id WHERE a.course_id = :c"
    ), {"c": str(course_id)})
    if graded:
        raise ConflictError(
            f"{graded} pupil submission(s) sit under this course, so deleting it would "
            "erase their work. Archive it instead."
        )
    await repo.delete(row)
    return None


async def _assert_mine(course, principal: Principal, db: AsyncSession) -> None:
    """A teacher may change or remove only their own courses.

    Ownership first, section second: a course carries an explicit ``teacher_id``,
    and where it is set that is the answer. Where it is not (courses predating
    the field, or created by the office), the section it teaches decides.
    """
    if not is_teacher(principal):
        return
    staff_id = await my_staff_id(principal, db)
    if course.teacher_id is not None:
        if staff_id and str(course.teacher_id) == str(staff_id):
            return
        raise ForbiddenError("That course belongs to another teacher.")
    await assert_section_in_scope(course.section_id, principal, db, what="course")


# ---- Lessons ----
@router.post("/courses/{course_id}/lessons", response_model=LessonOut,
             status_code=status.HTTP_201_CREATED)
async def add_lesson(
    course_id: str,
    body: LessonCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> LessonOut:
    if await CourseRepository(db).get(course_id) is None:
        raise NotFoundError("Course not found")
    row = await LessonRepository(db).create(
        school_id=active_school_id(principal), course_id=course_id, **body.model_dump()
    )
    return LessonOut.model_validate(_ser(row))


@router.get("/courses/{course_id}/lessons", response_model=Page[LessonOut])
async def list_lessons(
    course_id: str,
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[LessonOut]:
    course = await CourseRepository(db).get(course_id)
    if course is None:
        raise NotFoundError("Course not found")
    # Same scope rule as the course itself: gating the header while leaving the
    # content open would only have moved the leak one call along.
    await assert_course_in_scope(course, principal, db)
    rows, total = await LessonRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, order_by=Lesson.position, course_id=course_id
    )
    return Page.create([LessonOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


# ---- Assignments ----
@router.post("/courses/{course_id}/assignments", response_model=AssignmentOut,
             status_code=status.HTTP_201_CREATED)
async def add_assignment(
    course_id: str,
    body: AssignmentCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> AssignmentOut:
    if await CourseRepository(db).get(course_id) is None:
        raise NotFoundError("Course not found")
    row = await AssignmentRepository(db).create(
        school_id=active_school_id(principal), course_id=course_id, **body.model_dump()
    )
    return AssignmentOut.model_validate(_ser(row))


@router.get("/courses/{course_id}/assignments", response_model=Page[AssignmentOut])
async def list_assignments(
    course_id: str,
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[AssignmentOut]:
    course = await CourseRepository(db).get(course_id)
    if course is None:
        raise NotFoundError("Course not found")
    await assert_course_in_scope(course, principal, db)
    rows, total = await AssignmentRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, course_id=course_id
    )
    return Page.create([AssignmentOut.model_validate(_ser(r)) for r in rows],
                       total=total, params=pg)
