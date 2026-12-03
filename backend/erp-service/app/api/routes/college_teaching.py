"""Who teaches each college course to each batch, and what a teacher may touch.

The principal assigns one or more staff to a course for a batch. A teacher then
records class attendance and marks only for those course-and-batch pairs; the
principal and office staff are not narrowed. ``course_scope`` is the one place
that rule is read, used by the attendance and marks routes:

    await assert_course_in_scope(principal, db, course_id, batch_id)

This module imports nothing from the other college route modules, so they can all
import it at module level.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import ForbiddenError, NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import is_teacher, my_staff_id
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require

router = APIRouter(prefix="/api/erp/college", tags=["college-teaching"])

_view = require(Permission.ERP_READ)
_edit = require(Permission.ERP_MANAGE)


async def course_scope(principal: Principal, db: AsyncSession) -> set[tuple[str, str]] | None:
    """The (course, batch) pairs a teacher teaches; None for anyone not narrowed (principal, office)."""
    if not is_teacher(principal):
        return None
    staff_id = await my_staff_id(principal, db)
    if staff_id is None:
        return set()
    rows = (await db.execute(text(
        "SELECT course_id::text AS c, batch_id::text AS b FROM college_course_teachers WHERE staff_id = CAST(:s AS uuid)"), {"s": staff_id})).all()
    return {(r.c, r.b) for r in rows}


async def assert_course_in_scope(principal: Principal, db: AsyncSession, course_id: str, batch_id: str | None = None) -> None:
    """A teacher may only work on a course (for a batch, when given) they are assigned to."""
    scope = await course_scope(principal, db)
    if scope is None:
        return
    if not any(c == course_id and (batch_id is None or b == batch_id) for c, b in scope):
        raise ForbiddenError("You are not assigned to teach this course" + (" to this batch" if batch_id else ""))


async def batches_in_scope(principal: Principal, db: AsyncSession, course_id: str) -> set[str] | None:
    """The batches a teacher teaches this course to; None when not narrowed."""
    scope = await course_scope(principal, db)
    return None if scope is None else {b for c, b in scope if c == course_id}


# --------------------------------------------------------------------------- assignments

@router.get("/courses/{course_id}/teachers")
async def course_teachers(course_id: str, _: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    """Each running batch of the course's programme, with who teaches the course to it."""
    course = (await db.execute(text("SELECT programme_id FROM college_courses WHERE id = CAST(:c AS uuid)"), {"c": course_id})).first()
    if course is None:
        raise NotFoundError("Course not found")
    batches = (await db.execute(text(
        "SELECT id::text AS id, name, current_semester FROM college_batches WHERE programme_id = :p AND status = 'active' ORDER BY start_year DESC"),
        {"p": course.programme_id})).all()
    rows = (await db.execute(text(
        "SELECT t.batch_id::text AS b, s.id::text AS sid, s.first_name, s.last_name FROM college_course_teachers t JOIN staff s ON s.id = t.staff_id "
        "WHERE t.course_id = CAST(:c AS uuid) ORDER BY s.first_name"), {"c": course_id})).all()
    by: dict[str, list[dict]] = {}
    for r in rows:
        by.setdefault(r.b, []).append({"id": r.sid, "name": f"{r.first_name} {r.last_name or ''}".strip()})
    return [{"batch_id": b.id, "batch": b.name, "current_semester": b.current_semester, "teachers": by.get(b.id, [])} for b in batches]


class TeachersIn(BaseModel):
    batch_id: str
    staff_ids: list[str] = Field(max_length=10)


@router.put("/courses/{course_id}/teachers")
async def set_course_teachers(course_id: str, body: TeachersIn, principal: Principal = Depends(_edit),
                              db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    pair = (await db.execute(text(
        "SELECT c.code, b.name FROM college_courses c JOIN college_batches b ON b.programme_id = c.programme_id "
        "WHERE c.id = CAST(:c AS uuid) AND b.id = CAST(:b AS uuid)"), {"c": course_id, "b": body.batch_id})).first()
    if pair is None:
        raise NotFoundError("That course is not in this batch's programme")
    ids = list(dict.fromkeys(body.staff_ids))
    if ids:
        staff = (await db.execute(text("SELECT id::text, first_name, last_name FROM staff WHERE id = ANY(CAST(:i AS uuid[])) AND status = 'active'"),
                                  {"i": ids})).all()
        if len(staff) != len(ids):
            raise ValidationError("Only active staff can be assigned")
    sid = active_school_id(principal)
    await db.execute(text("DELETE FROM college_course_teachers WHERE course_id = CAST(:c AS uuid) AND batch_id = CAST(:b AS uuid)"),
                     {"c": course_id, "b": body.batch_id})
    for s in ids:
        await db.execute(text("INSERT INTO college_course_teachers (school_id, course_id, batch_id, staff_id) VALUES (:sc, CAST(:c AS uuid), CAST(:b AS uuid), CAST(:s AS uuid))"),
                         {"sc": sid, "c": course_id, "b": body.batch_id, "s": s})
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.course_teachers", entity_type="college_course",
                       entity_id=course_id, summary=f"{pair.code} for {pair.name}: {len(ids)} teacher{'s' if len(ids) != 1 else ''} assigned")
    return await course_teachers(course_id, principal, db)


@router.get("/teaching/mine")
async def my_teaching(principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    """The calling staff member's courses: each course and batch they teach, for the current semester first."""
    staff_id = await my_staff_id(principal, db)
    if staff_id is None:
        return []
    rows = (await db.execute(text(
        "SELECT c.id::text AS course_id, c.code, c.title, c.semester_no, c.credits, c.kind, b.id::text AS batch_id, b.name AS batch, b.current_semester, "
        "p.name AS programme, "
        "(SELECT count(*) FROM college_registrations r WHERE r.course_id = c.id AND r.batch_id = b.id AND r.status = 'registered') AS students, "
        "(SELECT count(*) FROM college_classes cl WHERE cl.course_id = c.id AND cl.batch_id = b.id) AS classes "
        "FROM college_course_teachers t JOIN college_courses c ON c.id = t.course_id JOIN college_batches b ON b.id = t.batch_id "
        "JOIN college_programmes p ON p.id = c.programme_id WHERE t.staff_id = CAST(:s AS uuid) AND b.status = 'active' "
        "ORDER BY (c.semester_no = b.current_semester) DESC, b.name, c.code"), {"s": staff_id})).all()
    return [{"course_id": r.course_id, "code": r.code, "title": r.title, "semester_no": r.semester_no, "credits": float(r.credits), "kind": r.kind,
             "batch_id": r.batch_id, "batch": r.batch, "programme": r.programme, "current": r.semester_no == r.current_semester,
             "students": r.students, "classes": r.classes} for r in rows]
