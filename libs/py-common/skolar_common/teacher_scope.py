"""Teacher scoping: is this section/student the calling teacher's to touch?

A teacher holds ``ERP_READ``, ``STUDENT_READ`` and ``GRADE_WRITE``, all of which
are school-wide. That is right for a principal and far too wide for a teacher:
every write endpoint in this service was reachable for any class in the school,
and the only thing standing between a teacher and another teacher's register was
a dropdown that happened not to offer it. The staff-portal test run reached past
those dropdowns with a plain API call and got 201s back — attendance marked for a
section the teacher does not teach, an exam scheduled for another teacher's
class, a meeting booked about a child they have never taught.

The rule this module enforces: a teacher may only touch a section they actually
teach. "Teaches" is read from two places, because a school records it in two:

* a **timetable slot** assigned to them — the working definition, and the one the
  Students and Timetable screens already used;
* being the section's **class teacher** — a form tutor who may hold no period in
  their own section still owns its register.

Anyone who is not a teacher passes straight through. A principal runs the whole
school and is meant to see across sections; the superadmin is cross-tenant. The
scope narrows exactly one role, and RLS still confines everyone to their school.

The helpers all take the caller's ``Principal`` and answer from the tenant
session, so a route enforces the rule in one line:

    await assert_section_in_scope(body.section_id, principal, db)
"""

from __future__ import annotations

import uuid

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from skolar_common.exceptions import ForbiddenError
from skolar_common.rbac import Principal, Role

__all__ = [
    "is_teacher",
    "my_staff_row",
    "my_staff_id",
    "my_section_ids",
    "my_class_teacher_section_ids",
    "assert_section_in_scope",
    "assert_student_in_scope",
    "assert_sections_in_scope",
]


def is_teacher(principal: Principal) -> bool:
    """True only for the role this module narrows.

    Deliberately an identity check on the role rather than a permission test:
    the permissions a teacher holds are all held by the principal too, so any
    permission-shaped check here would scope the principal out of their own
    school. STAFF and HR logins reach almost none of these routes, and where
    they do they are office staff acting school-wide, like the principal.
    """
    return principal.role is Role.TEACHER


async def my_staff_row(principal: Principal, db: AsyncSession):
    """The caller's own staff record, or None when the login is not linked.

    An unlinked login is the reason the scope can be empty rather than absent,
    and callers must tell the two apart — see ``my_section_ids``.
    """
    if principal.user_id is None:
        return None
    return (
        await db.execute(
            text(
                "SELECT id, first_name, last_name FROM staff "
                "WHERE user_id = :u AND status = 'active' LIMIT 1"
            ),
            {"u": str(principal.user_id)},
        )
    ).first()


async def my_staff_id(principal: Principal, db: AsyncSession) -> str | None:
    row = await my_staff_row(principal, db)
    return str(row.id) if row else None


async def my_section_ids(principal: Principal, db: AsyncSession) -> set[str] | None:
    """The sections the caller teaches, or None when they are not scoped.

    ``None`` means "no restriction applies" (principal, office staff,
    superadmin) and is not the same as ``set()``, which means "a teacher who
    teaches nothing". Conflating them is how a scope check turns into either a
    hole or a lockout, so every caller must branch on ``is None`` explicitly.
    """
    if not is_teacher(principal):
        return None
    staff_id = await my_staff_id(principal, db)
    if staff_id is None:
        # A teacher login with no staff row teaches nothing we can prove. Empty,
        # not unrestricted — an unlinked account must not inherit the school.
        return set()
    # Teaching assignments first: they say who teaches a section whether or not
    # the timetable has been built (a teacher assigned but not yet timetabled
    # used to be locked out of their own class). The timetable and the class
    # teacher still count, for schools that never filled the assignment grid.
    rows = await db.execute(
        text(
            "SELECT DISTINCT section_id FROM ("
            "  SELECT section_id FROM teaching_assignments WHERE staff_id = :s AND to_date IS NULL"
            "  UNION"
            "  SELECT section_id FROM timetable_slots WHERE teacher_id = :s"
            "  UNION"
            "  SELECT id AS section_id FROM sections"
            "  WHERE class_teacher_id = :s OR assistant_teacher_id = :s"
            ") AS mine WHERE section_id IS NOT NULL"
        ),
        {"s": staff_id},
    )
    return {str(r.section_id) for r in rows}


async def my_class_teacher_section_ids(principal: Principal, db: AsyncSession) -> set[str] | None:
    """The sections the caller is CLASS TEACHER of, or None when not scoped.

    Narrower than ``my_section_ids``: teaching a period in a section makes it a
    teacher's to mark for that period, but the section's daily register belongs
    to its class teacher (Teacher TEST 2 BUG-003) - and to the co-class teacher
    beside them, a section's second class teacher (Principal BUG-004). Same ``None`` / ``set()``
    contract as ``my_section_ids``: ``None`` is "not a teacher, no restriction",
    ``set()`` is "a teacher who is class teacher of nothing".
    """
    if not is_teacher(principal):
        return None
    staff_id = await my_staff_id(principal, db)
    if staff_id is None:
        return set()
    rows = await db.execute(
        text("SELECT id FROM sections WHERE class_teacher_id = :s OR assistant_teacher_id = :s"),
        {"s": staff_id},
    )
    return {str(r.id) for r in rows}


async def assert_section_in_scope(
    section_id, principal: Principal, db: AsyncSession, *, what: str = "class"
) -> None:
    """Refuse a write aimed at a section the caller does not teach.

    A null ``section_id`` passes: some records are genuinely school-wide (a
    resource with no class, a meeting with no section), and refusing those would
    break the unscoped-by-design half of the same endpoint. Where a section is
    actually required, the schema is what requires it.
    """
    if section_id is None:
        return
    mine = await my_section_ids(principal, db)
    if mine is None:
        return
    if str(section_id) not in mine:
        raise ForbiddenError(f"You don't teach that {what}.")


async def assert_sections_in_scope(
    section_ids, principal: Principal, db: AsyncSession, *, what: str = "class"
) -> None:
    """``assert_section_in_scope`` for a batch, in one scope read.

    Bulk attendance posts a row per pupil; checking each one separately would
    re-read the teacher's timetable once per student in the class.
    """
    wanted = {str(s) for s in section_ids if s is not None}
    if not wanted:
        return
    mine = await my_section_ids(principal, db)
    if mine is None:
        return
    if not wanted <= mine:
        raise ForbiddenError(f"You don't teach that {what}.")


async def assert_student_in_scope(
    student_id, principal: Principal, db: AsyncSession, *, section_id=None
) -> None:
    """Refuse a write filed against a pupil outside the caller's sections.

    Also rejects a student id that matches nobody. The test run posted
    attendance for ``00000000-1111-2222-3333-444444444444`` and got a 201 and a
    stored row: without an existence check the scope check alone would still
    wave through a fabricated id, since a pupil who does not exist is in no
    section and so trivially "not yours" — but the error would say the wrong
    thing, and for a principal (unscoped) there would be no error at all.

    ``section_id`` narrows further, to one specific cohort: a mark belongs to the
    class its mark sheet was written for, so a pupil from another of the same
    teacher's sections is still the wrong pupil. This half applies to everyone,
    principal included — it is a statement about the record, not about authority.
    """
    if student_id is None:
        return
    try:
        uuid.UUID(str(student_id))
    except (ValueError, AttributeError, TypeError) as exc:
        raise ForbiddenError("That student id is not valid.") from exc
    row = (
        await db.execute(
            text("SELECT section_id FROM students WHERE id = :sid"),
            {"sid": str(student_id)},
        )
    ).first()
    if row is None:
        raise ForbiddenError("That student is not on the roll.")
    if section_id is not None and str(row.section_id or "") != str(section_id):
        raise ForbiddenError("That student isn't in this class.")
    mine = await my_section_ids(principal, db)
    if mine is None:
        return
    if row.section_id is None or str(row.section_id) not in mine:
        raise ForbiddenError("You don't teach that student.")
