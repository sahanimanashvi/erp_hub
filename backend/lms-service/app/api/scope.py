"""Learner scoping: is this course/assignment the caller's to see or answer?

Students and parents hold ``LMS_READ`` and students hold ``SUBMISSION_WRITE``,
which are school-wide permissions. That is right for the browsing surface but
too wide for a single course: without a section check a Class 6 pupil could
open any Class 10 course by id and read its lessons, and could POST a
submission against another class's assignment (the handler was reached and
failed only on payload validation, never on authorisation).

These helpers narrow those two permissions to the caller's own section. Staff
are unaffected by them: anyone holding ``LMS_MANAGE`` or ``SUBMISSION_READ``
teaches or runs the school. Reading other pupils' marks and work is narrowed
for teachers separately, by ``assert_teaches``: a teacher sees their own
classes' work, the principal and office the school's.

The ERP tables live in the same database, so the student's section is read
directly rather than through a cross-service call.
"""

from __future__ import annotations

from skolar_common.exceptions import ForbiddenError
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import my_section_ids, my_staff_id
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


def is_staff(principal: Principal) -> bool:
    """True for anyone who works at the school rather than studies there."""
    return principal.has(Permission.LMS_MANAGE) or principal.has(Permission.SUBMISSION_READ)


async def my_student_row(principal: Principal, db: AsyncSession):
    """The caller's own student record, or None when the login is not a pupil."""
    if principal.user_id is None:
        return None
    return (
        await db.execute(
            text("SELECT id, section_id FROM students WHERE user_id = :u LIMIT 1"),
            {"u": str(principal.user_id)},
        )
    ).first()


async def assert_course_in_scope(course, principal: Principal, db: AsyncSession) -> None:
    """Refuse a course that belongs to a section the caller is not in.

    Staff pass straight through. A course with no section is school-wide
    material and stays readable — unassigned is not the same as someone else's.
    """
    if is_staff(principal) or course.section_id is None:
        return
    student = await my_student_row(principal, db)
    if student is None or student.section_id is None:
        raise ForbiddenError("This course is not for your class.")
    if str(student.section_id) != str(course.section_id):
        raise ForbiddenError("This course is not for your class.")


async def assert_own_student_id(student_id: str, principal: Principal, db: AsyncSession) -> None:
    """Refuse a write filed under someone else's student id.

    ``student_id`` arrives in the request body, so without this a pupil could
    submit work in a classmate's name — or overwrite the slot that classmate
    still needed.
    """
    if is_staff(principal):
        return
    student = await my_student_row(principal, db)
    if student is None or str(student.id) != str(student_id):
        raise ForbiddenError("You can only submit your own work.")


async def assert_teaches(row, principal: Principal, db: AsyncSession, *, what: str) -> None:
    """Refuse a teacher another class's marks or hand-ins.

    ``SUBMISSION_READ`` is the staff gate on everyone's work, and every teacher
    holds it school-wide, so a teacher could read the marks or the submissions
    of any class by id. ``row`` is the course or mark sheet the work hangs off:
    it is the teacher's when they own it (``teacher_id``) or it is for a section
    they teach, the same rule the mark-sheet list applies. A row that is neither
    (including one with no section and no owner) is refused: the failure has to
    be "not yours", not the whole school. Non-teachers pass, as in
    ``skolar_common.teacher_scope``.
    """
    mine = await my_section_ids(principal, db)
    if mine is None:
        return
    section_id = getattr(row, "section_id", None)
    if section_id is not None and str(section_id) in mine:
        return
    owner = getattr(row, "teacher_id", None)
    if owner is not None and str(owner) == str(await my_staff_id(principal, db)):
        return
    raise ForbiddenError(f"That {what} isn't for a class you teach.")
