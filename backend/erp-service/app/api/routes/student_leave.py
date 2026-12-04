"""Student leave — a guardian telling the school their child will be away.

Distinct from staff leave in hr.py: that belongs to an employee and feeds
payroll. Filing one of these does NOT mark the register — attendance stays the
teacher's act, and a request nobody has read should not quietly change a record.

A guardian sees and files only for their own children (ownership verified from
the token). The office sees the whole school's and decides them; a teacher sees
and decides only those of the pupils they teach.
"""

from __future__ import annotations

import uuid
from datetime import date as date_cls, datetime, time, timezone

from fastapi import APIRouter, Depends, Query, status
from skolar_common import system_sms
from skolar_common.exceptions import AppError, ForbiddenError, NotFoundError
from skolar_common.notify import guardians_of_student, notify_users
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import assert_student_in_scope, my_section_ids
from sqlalchemy import false as sa_false
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.models import Student, StudentLeaveRequest
from app.school_clock import day_text, school_now
from app.school_hours import SchoolHours, first_day_problem, school_hours
from app.schemas import StudentLeaveIn, StudentLeaveOut, StudentLeaveDecision

#: The longest leave one request can ask for; longer is a conversation with the office.
LEAVE_MAX_DAYS = 30
# Leave used to be allowed to start up to 7 days back (LEAVE_BACK_DAYS, Parent
# BUG-074, commit 054b09ea): a parent applying after a sick day. Parent TEST 2
# BUG-04 asked for no past dates at all, so it now starts today at the earliest;
# an absence that has already happened is for the class teacher to hear about.


def leave_dates_problem(start: date_cls, end: date_cls, today: date_cls | datetime,
                        hours: SchoolHours | None = None) -> str | None:
    """Why these dates cannot be asked for, or None.

    Leave starts today or later (Parent TEST 2 BUG-04), and today only while
    today's school day is still running (BUG-05): ``today`` may be the school's
    clock (a datetime), which is what lets that second rule be checked. One
    request covers at most a month (Parent BUG-075)."""
    if end < start:
        return "The end date cannot be before the start date."
    now = today if isinstance(today, datetime) else datetime.combine(today, time.min)
    why = first_day_problem(start, now, hours or SchoolHours(time.min, time.max, "any"))
    if why:
        return why
    if (end - start).days + 1 > LEAVE_MAX_DAYS:
        return f"One request can cover at most {LEAVE_MAX_DAYS} days. For a longer absence, please speak to the school office."
    return None

router = APIRouter(prefix="/api/erp/student-leave", tags=["student-leave"])

_staff = require(Permission.STUDENT_READ)
_decide = require(Permission.GRADE_WRITE)


def _out(r: StudentLeaveRequest, student_name: str | None = None) -> StudentLeaveOut:
    return StudentLeaveOut(
        id=str(r.id), student_id=str(r.student_id), student_name=student_name,
        leave_type=r.leave_type, from_date=r.from_date, to_date=r.to_date, days=r.days,
        reason=r.reason, status=r.status,
        requested_by_name=r.requested_by_name,
        decided_at=r.decided_at, created_at=r.created_at,
    )


async def _my_children_ids(db: AsyncSession, principal: Principal) -> set[str]:
    """Every child this guardian owns, across all their guardian rows."""
    if principal.user_id is None:
        return set()
    rows = (await db.execute(text(
        "SELECT DISTINCT sg.student_id FROM student_guardians sg "
        "JOIN guardians g ON g.id = sg.guardian_id WHERE g.user_id = :u"
    ), {"u": str(principal.user_id)})).all()
    return {str(r.student_id) for r in rows}


# --------------------------------------------------------------------------- #
# Telling people what happened.
#
# The status flowed back correctly — the row flipped to "Not approved" and the
# KPIs recalculated — but nothing was ever pushed to the family: the bell count
# did not move and the notifications feed held no leave entry at all. A parent
# was never told the school had decided, and had to keep revisiting the page to
# find out. Announcements, homework, messages and meetings all fan out; leave
# was the outlier.
#
# notify_users runs in a SAVEPOINT and swallows its own failures, so an
# unreachable family never costs the office its decision.
# --------------------------------------------------------------------------- #
async def _student_name(db: AsyncSession, student_id) -> str:
    row = (await db.execute(text(
        "SELECT first_name, last_name FROM students WHERE id = :sid"
    ), {"sid": str(student_id)})).first()
    if row is None:
        return "your child"
    return f"{row.first_name} {row.last_name or ''}".strip()


async def _notify_decision(
    db: AsyncSession, principal: Principal, row: StudentLeaveRequest
) -> None:
    """Tell the child's guardians what the office decided."""
    audience = await guardians_of_student(db, row.student_id)
    if not audience:
        return
    name = await _student_name(db, row.student_id)
    span = (
        day_text(row.from_date)
        if row.from_date == row.to_date
        else f"{day_text(row.from_date)} to {day_text(row.to_date)}"
    )
    if row.status == "approved":
        head = f"Leave approved for {name}"
        body = f"The school has approved the leave for {span}."
    elif row.status == "rejected":
        head = f"Leave not approved for {name}"
        body = f"The school could not approve the leave for {span}. Please contact the office."
    else:
        head = f"Leave request updated for {name}"
        body = f"The request for {span} is now '{row.status}'."
    await notify_users(
        db, school_id=row.school_id, user_ids=audience, kind="leave",
        title=head, body=body, reference_id=row.id, exclude=principal.user_id,
    )


async def _notify_office(
    db: AsyncSession, principal: Principal, row: StudentLeaveRequest
) -> None:
    """Tell the child's class teacher a request is waiting on them."""
    try:
        rows = (await db.execute(text(
            "SELECT DISTINCT st.user_id FROM students s "
            "JOIN sections sec ON sec.id = s.section_id "
            "JOIN staff st ON st.id = sec.class_teacher_id "
            "WHERE s.id = :sid AND st.user_id IS NOT NULL"
        ), {"sid": str(row.student_id)})).all()
    except Exception:  # noqa: BLE001 - a missing class teacher must not block filing
        return
    audience = [str(r.user_id) for r in rows if r.user_id]
    if not audience:
        return
    name = await _student_name(db, row.student_id)
    await notify_users(
        db, school_id=row.school_id, user_ids=audience, kind="leave",
        title=f"Leave requested for {name}",
        body=(f"{row.leave_type.title()} leave, "
              f"{day_text(row.from_date)} to {day_text(row.to_date)}."),
        reference_id=row.id, exclude=principal.user_id,
        # Setup > System SMS Template "Leave Apply" (sheet round 10, BUG-43).
        sms_event=system_sms.LEAVE_APPLY,
        sms_values={"student_name": name, "leave_type": row.leave_type.title(),
                    "from_date": day_text(row.from_date), "to_date": day_text(row.to_date)},
    )


@router.get("/mine", response_model=list[StudentLeaveOut])
async def my_requests(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[StudentLeaveOut]:
    """Every request this guardian has filed, for any of their children."""
    ids = await _my_children_ids(db, principal)
    if not ids:
        return []
    rows = list((await db.execute(
        select(StudentLeaveRequest)
        .where(StudentLeaveRequest.student_id.in_([uuid.UUID(i) for i in ids]))
        .order_by(StudentLeaveRequest.from_date.desc())
    )).scalars())
    names = {
        str(s.id): f"{s.first_name} {s.last_name or ''}".strip()
        for s in (await db.execute(
            select(Student).where(Student.id.in_([uuid.UUID(i) for i in ids]))
        )).scalars()
    }
    return [_out(r, names.get(str(r.student_id))) for r in rows]


@router.post("/mine", response_model=StudentLeaveOut, status_code=status.HTTP_201_CREATED)
async def apply(
    body: StudentLeaveIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentLeaveOut:
    """File leave for one of this guardian's own children."""
    ids = await _my_children_ids(db, principal)
    if body.student_id not in ids:
        raise ForbiddenError("That child is not linked to your account.")
    why = leave_dates_problem(body.from_date, body.to_date, school_now(), await school_hours(db))
    if why:
        raise AppError(why)
    days = (body.to_date - body.from_date).days + 1
    row = StudentLeaveRequest(
        school_id=active_school_id(principal),
        student_id=uuid.UUID(body.student_id),
        requested_by=uuid.UUID(str(principal.user_id)) if principal.user_id else None,
        requested_by_name=body.requested_by_name,
        leave_type=body.leave_type, from_date=body.from_date, to_date=body.to_date,
        days=days, reason=body.reason, status="pending",
    )
    db.add(row)
    await db.flush()
    out = _out(row)
    await _notify_office(db, principal, row)
    await db.commit()
    return out


@router.get("", response_model=list[StudentLeaveOut])
async def list_requests(
    status_filter: str | None = Query(None, alias="status"),
    principal: Principal = Depends(_staff),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[StudentLeaveOut]:
    """The whole school's requests, for the office to work through; a teacher's
    own pupils' only (a leave reason is often a family's medical news)."""
    stmt = select(StudentLeaveRequest)
    mine = await my_section_ids(principal, db)
    if mine is not None:
        pupils = select(Student.id).where(Student.section_id.in_(mine))
        stmt = stmt.where(StudentLeaveRequest.student_id.in_(pupils) if mine else sa_false())
    if status_filter:
        stmt = stmt.where(StudentLeaveRequest.status == status_filter)
    rows = list((await db.execute(
        stmt.order_by(StudentLeaveRequest.created_at.desc())
    )).scalars())
    names = {
        str(s.id): f"{s.first_name} {s.last_name or ''}".strip()
        for s in (await db.execute(
            select(Student).where(Student.id.in_([r.student_id for r in rows]))
        )).scalars()
    } if rows else {}
    return [_out(r, names.get(str(r.student_id))) for r in rows]


@router.patch("/{request_id}", response_model=StudentLeaveOut)
async def decide(
    request_id: str,
    body: StudentLeaveDecision,
    principal: Principal = Depends(_decide),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentLeaveOut:
    """Approve or reject a request. Staff only."""
    row = (await db.execute(
        select(StudentLeaveRequest).where(StudentLeaveRequest.id == uuid.UUID(request_id)).limit(1)
    )).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Request not found")
    # Any teacher could approve or reject any child's leave; now only for a
    # pupil they teach. The principal and office are not narrowed.
    await assert_student_in_scope(row.student_id, principal, db)
    row.status = body.status
    row.decided_by = uuid.UUID(str(principal.user_id)) if principal.user_id else None
    row.decided_at = datetime.now(timezone.utc)
    await db.flush()
    out = _out(row)
    await _notify_decision(db, principal, row)
    await db.commit()
    return out
