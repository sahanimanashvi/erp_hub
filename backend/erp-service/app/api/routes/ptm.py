"""Parent-Teacher Meetings — a teacher schedules a 1:1 with a parent about a
student; the parent sees it on their portal. Backed by ``ptm_meetings``."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, status
from skolar_common.exceptions import ForbiddenError, NotFoundError, ValidationError
from skolar_common.notification_templates import render_event
from skolar_common.notify import guardians_of_student, notify_users
from skolar_common.rbac import Permission, Principal, Role
from skolar_common.teacher_scope import (
    assert_section_in_scope,
    assert_student_in_scope,
    is_teacher,
)
from sqlalchemy import or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.serialize import orm_to_dict as _ser
from app.models import PtmMeeting, Staff
from app.schemas import PtmMeetingCreate, PtmMeetingOut, PtmMeetingUpdate, PtmRequestIn
from app.school_clock import school_tz
from app.school_hours import meeting_hours_problem, school_hours

router = APIRouter(prefix="/api/erp/ptm", tags=["ptm"])

_edit = require(Permission.LMS_MANAGE)  # teachers + principal
# Reading your own meetings is open to every school employee. The Meetings page
# sits in the staff portal for anyone the principal grants Communication to,
# and a "staff" login (office, librarian) holds no LMS_MANAGE: gating the list
# on _edit answered 403 and the page said "Could not load meetings." Parents
# and students hold no ERP_READ; they read theirs from /meetings/mine.
_read = require(Permission.ERP_READ)


async def _audience(db: AsyncSession, student_id) -> list[str]:
    """The student themselves, plus their guardians.

    The meeting is *with* the parent but it is *about* the child, and the child
    is the one who has to be somewhere. Both are told; whoever has no login is
    silently skipped, since there is no feed to write to.
    """
    if student_id is None:
        return []
    ids: list[str] = []
    row = (await db.execute(
        text("SELECT user_id FROM students WHERE id = :sid AND user_id IS NOT NULL"),
        {"sid": str(student_id)},
    )).first()
    if row and row.user_id:
        ids.append(str(row.user_id))
    ids += await guardians_of_student(db, student_id)
    return ids


def _school_tz() -> ZoneInfo:
    """The clock the school keeps. Everything stored is UTC; everything read by
    a parent or a pupil is this.

    Now one definition, in app.school_clock, because online_classes needs the
    same clock for the opposite job — deciding whether a typed slot has already
    gone by (OC-049) rather than how to print a stored one (OC-141).
    """
    return school_tz()


def _when(dt) -> str:
    """"Wed 02 Sep, 4:30 pm" — the detail the reader actually needs in a feed.

    In the school's own time. `scheduled_at` is stored in UTC, and formatting it
    as it comes told families 11:00 am for a meeting at 4:30 pm India time
    (OC-141): the portals convert for display, the notification did not, so the
    bell and the page disagreed about the same meeting.
    """
    if dt is None:
        return "Time to be confirmed"
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(_school_tz()).strftime("%a %d %b, %-I:%M %p")


async def _announce(
    db: AsyncSession, principal: Principal, row: PtmMeeting, *, kind: str
) -> None:
    """Ring the child and their guardians about a meeting.

    Scheduling, moving and cancelling a meeting are the three things a family
    has to hear about, and none of them used to notify anybody — the meeting
    simply appeared on (or vanished from) the parent portal for whoever thought
    to look, and the student was never told at all.

    Never raises: notify_users runs in a SAVEPOINT and swallows its own
    failures, so a family that cannot be reached does not cost the teacher
    their booking.
    """
    audience = await _audience(db, row.student_id)
    if not audience:
        return
    title = row.title or "Parent-teacher meeting"
    if kind == "cancelled":
        head, body = f"Meeting cancelled: {title}", (row.cancelled_reason or "The meeting will not go ahead.")
    elif kind == "moved":
        head, body = f"Meeting moved: {title}", f"Now {_when(row.scheduled_at)}."
    else:
        # Only the scheduled case reads the school's "PTM Reminder" wording: a
        # cancellation and a move are corrections to a specific meeting, and a
        # school's standing reminder text would read as though nothing had changed.
        head, body = await render_event(
            db, "ptm_reminder",
            fallback_subject=f"Meeting scheduled: {title}",
            fallback_body=f"{_when(row.scheduled_at)} · {row.duration_mins or 30} min",
            values={
                "date": _when(row.scheduled_at),
                "time": _when(row.scheduled_at),
                "student_name": "",
                "teacher_name": "",
            },
        )
    await notify_users(
        db, school_id=active_school_id(principal), user_ids=audience, kind="meeting",
        title=head, body=body, reference_id=row.id, exclude=principal.user_id,
    )


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


async def check_in_school_hours(db: AsyncSession, at: datetime | None, minutes: int | None) -> None:
    """A meeting is held while the school is open (Teacher TEST 2 BUG-014): it
    starts no earlier than the school day and ends by its close, on the
    school's clock (app.school_hours). Anything else took any time at all, so
    a 9 pm or a 6 am meeting was booked and announced to the family."""
    if at is None:
        return
    aware = at if at.tzinfo else at.replace(tzinfo=timezone.utc)
    why = meeting_hours_problem(aware.astimezone(_school_tz()), minutes or 30, await school_hours(db))
    if why:
        raise ValidationError(why)


async def _assert_mine(row: PtmMeeting, principal: Principal, db: AsyncSession) -> None:
    """A teacher may change only meetings that are theirs.

    The list already narrows to the caller's own; this closes the same gap on
    the write side, where a meeting id was the only thing needed to cancel
    somebody else's appointment.
    """
    if not is_teacher(principal):
        return
    staff = await _my_staff_id(db, principal)
    mine = (staff is not None and str(row.teacher_id or "") == str(staff.id)) or (
        principal.user_id is not None and str(row.created_by or "") == str(principal.user_id)
    )
    if not mine:
        raise ForbiddenError("That meeting belongs to another teacher.")


async def _my_staff_id(db: AsyncSession, principal: Principal):
    if principal.user_id is None:
        return None
    row = (await db.execute(
        select(Staff.id, Staff.first_name, Staff.last_name).where(Staff.user_id == principal.user_id)
    )).first()
    return row


async def _assert_guardian_of(db: AsyncSession, guardian_id, student_id) -> None:
    """The parent a meeting is booked with must be a guardian of its student.

    ``guardian_id`` is what puts a meeting on a parent's portal (meetings/mine),
    and it was taken from the body unchecked: a teacher could book a meeting
    about their own pupil with any parent in the school, who was then shown
    the child's name and the meeting's notes.
    """
    if guardian_id is None:
        return
    if student_id is None:
        raise ValidationError("Choose the student the meeting is about as well as the parent.")
    try:
        gid, sid = uuid.UUID(str(guardian_id)), uuid.UUID(str(student_id))
    except ValueError as exc:
        raise ValidationError("That parent is not a guardian of this student.") from exc
    linked = (await db.execute(text(
        "SELECT 1 FROM student_guardians WHERE guardian_id = :g AND student_id = :s LIMIT 1"
    ), {"g": str(gid), "s": str(sid)})).first()
    if linked is None:
        raise ForbiddenError("That parent is not a guardian of this student.")


@router.post("/meetings", response_model=PtmMeetingOut, status_code=status.HTTP_201_CREATED)
async def create_meeting(
    body: PtmMeetingCreate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> PtmMeetingOut:
    """Book a 1:1 with a family about one of the caller's own pupils.

    Two guards the endpoint had neither of: the child has to be one the caller
    teaches (a POST for a pupil outside their classes was answered 422 on a bad
    date, meaning authorisation had already passed), and the meeting has to be
    in the future. A meeting dated 1 August — five weeks past — was accepted and
    then counted under "Upcoming".
    """
    if body.scheduled_at is not None and body.scheduled_at < _now_utc():
        raise ValidationError("A meeting can't be scheduled in the past.")
    await assert_student_in_scope(body.student_id, principal, db)
    await assert_section_in_scope(body.section_id, principal, db)
    await _assert_guardian_of(db, body.guardian_id, body.student_id)
    await check_in_school_hours(db, body.scheduled_at, body.duration_mins)
    staff = await _my_staff_id(db, principal)
    data = body.model_dump()
    # Auto-fill the student name from the roster when only an id is given.
    if data.get("student_id") and not data.get("student_name"):
        s = (await db.execute(text(
            "SELECT first_name, last_name FROM students WHERE id = :sid"
        ), {"sid": data["student_id"]})).first()
        if s:
            data["student_name"] = f"{s.first_name} {s.last_name or ''}".strip()
    row = PtmMeeting(
        school_id=active_school_id(principal),
        teacher_id=(staff.id if staff else None),
        created_by=principal.user_id,
        **data,
    )
    db.add(row)
    # Flushed to mint the id the notification references, then refreshed inside
    # the async context so the server-side defaults are loaded here rather than
    # lazily during serialisation.
    await db.flush()
    await db.refresh(row)
    # Serialised BEFORE the fan-out: notify_users runs in a SAVEPOINT, and
    # reading the row afterwards re-fetches expired columns synchronously.
    out = PtmMeetingOut.model_validate(_ser(row))
    await _announce(db, principal, row, kind="scheduled")
    await db.commit()
    return out


@router.get("/meetings", response_model=list[PtmMeetingOut])
async def list_meetings(
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[PtmMeetingOut]:
    """Meetings for the calling staff member (theirs or ones they created).

    Only the principal (or superadmin) with no linked staff row sees the whole
    school's meetings. Anyone else without a staff row sees what they created:
    now that every employee may read this list, "no staff row" must not mean
    "the whole school", or an office login would read every family's meetings.
    """
    staff = await _my_staff_id(db, principal)
    stmt = select(PtmMeeting).order_by(PtmMeeting.scheduled_at.desc())
    if staff is not None:
        stmt = stmt.where(or_(PtmMeeting.teacher_id == staff.id, PtmMeeting.created_by == principal.user_id))
    elif not (principal.role is Role.PRINCIPAL or principal.is_superadmin):
        stmt = stmt.where(PtmMeeting.created_by == principal.user_id)
    rows = list((await db.execute(stmt)).scalars())
    return [PtmMeetingOut.model_validate(_ser(r)) for r in rows]


@router.get("/meetings/mine", response_model=list[PtmMeetingOut])
async def my_meetings(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[PtmMeetingOut]:
    """Meetings the caller is part of.

    Serves two kinds of reader from one endpoint:

    * a **guardian** — matched on their guardian row, or on any of their
      children's student_id;
    * a **student** — matched on their own student row, so a child can see the
      meeting being held about them and join it.

    The student clause is the caller's OWN student id, resolved from the token,
    never from the URL — so widening this endpoint cannot let one pupil read
    another's meetings. A user who is neither gets an empty list rather than an
    error: having no meetings is not a failure.
    """
    if principal.user_id is None:
        return []
    g = (await db.execute(text(
        "SELECT id FROM guardians WHERE user_id = :u LIMIT 1"
    ), {"u": str(principal.user_id)})).first()
    child_ids = [str(r.student_id) for r in (await db.execute(text(
        "SELECT sg.student_id FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id "
        "WHERE g.user_id = :u"
    ), {"u": str(principal.user_id)})).all()]
    me = (await db.execute(text(
        "SELECT id FROM students WHERE user_id = :u LIMIT 1"
    ), {"u": str(principal.user_id)})).first()
    if me is not None:
        child_ids.append(str(me.id))

    conds = []
    if g is not None:
        conds.append(PtmMeeting.guardian_id == g.id)
    if child_ids:
        conds.append(PtmMeeting.student_id.in_(child_ids))
    if not conds:
        return []
    rows = list((await db.execute(
        select(PtmMeeting).where(or_(*conds)).order_by(PtmMeeting.scheduled_at.desc())
    )).scalars())
    return await _with_teacher_names(db, rows)


async def _with_teacher_names(db: AsyncSession, rows: list) -> list[PtmMeetingOut]:
    """The meetings, each naming the teacher it is with (Parent BUG-069)."""
    ids = list({str(r.teacher_id) for r in rows if r.teacher_id})
    names = {r.id: f"{r.first_name} {r.last_name or ''}".strip() for r in (await db.execute(text(
        "SELECT id::text AS id, first_name, last_name FROM staff WHERE id::text = ANY(:ids)"
    ), {"ids": ids})).all()} if ids else {}
    out = []
    for r in rows:
        m = PtmMeetingOut.model_validate(_ser(r))
        m.teacher_name = names.get(str(r.teacher_id)) if r.teacher_id else None
        out.append(m)
    return out


#: How far ahead a family may ask for a meeting.
REQUEST_AHEAD_DAYS = 60


def request_problem(preferred_at: datetime, now: datetime) -> str | None:
    """Why a requested time cannot be asked for, or None."""
    at = preferred_at if preferred_at.tzinfo else preferred_at.replace(tzinfo=timezone.utc)
    if at <= now:
        return "Choose a time that is still ahead."
    if at > now + timedelta(days=REQUEST_AHEAD_DAYS):
        return f"Ask for a time within the next {REQUEST_AHEAD_DAYS} days."
    if at.astimezone(_school_tz()).weekday() == 6:
        return "The school is closed on Sundays. Choose another day."
    return None


@router.post("/meetings/request", response_model=PtmMeetingOut, status_code=status.HTTP_201_CREATED)
async def request_meeting(
    body: PtmRequestIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> PtmMeetingOut:
    """A parent asks a teacher of their child for a meeting (Parent BUG-072).

    It lands on the teacher's Meetings as "requested"; the teacher confirms it
    (status "scheduled", and the family is told) or declines it with a reason.
    The child must be the caller's own, and the teacher must teach the child's
    class: a current teaching assignment, a timetable slot, or class teacher.
    """
    if principal.user_id is None:
        raise ForbiddenError("Sign in as a parent to ask for a meeting.")
    try:
        tid = uuid.UUID(str(body.teacher_id))
    except ValueError:
        raise NotFoundError("Teacher not found") from None
    child = (await db.execute(text(
        "SELECT st.id, st.section_id, st.first_name, st.last_name, g.id AS guardian_id, "
        "       g.first_name AS g_first, g.last_name AS g_last "
        "FROM students st JOIN student_guardians sg ON sg.student_id = st.id "
        "JOIN guardians g ON g.id = sg.guardian_id WHERE g.user_id = :u AND st.id::text = :c LIMIT 1"
    ), {"u": str(principal.user_id), "c": body.student_id})).first()
    if child is None:
        raise NotFoundError("Child not found")
    teaches = child.section_id is not None and (await db.execute(text(
        "SELECT 1 FROM teaching_assignments WHERE staff_id::text = :t AND section_id = :s AND to_date IS NULL "
        "UNION SELECT 1 FROM timetable_slots WHERE teacher_id::text = :t AND section_id = :s "
        "UNION SELECT 1 FROM sections WHERE class_teacher_id::text = :t AND id = :s LIMIT 1"
    ), {"t": body.teacher_id, "s": str(child.section_id)})).first() is not None
    if not teaches:
        raise ForbiddenError("You can ask for a meeting with your child's own teachers.")
    why = request_problem(body.preferred_at, _now_utc())
    if why:
        raise ValidationError(why)
    await check_in_school_hours(db, body.preferred_at, 30)
    pending = (await db.execute(select(PtmMeeting.id).where(
        PtmMeeting.student_id == child.id, PtmMeeting.teacher_id == tid,
        PtmMeeting.status == "requested",
    ).limit(1))).first()
    if pending:
        raise ValidationError("You have already asked this teacher for a meeting; they have not answered yet.")
    student_name = f"{child.first_name} {child.last_name or ''}".strip()
    parent_name = f"{child.g_first or ''} {child.g_last or ''}".strip() or None
    topic = " ".join(body.topic.split())
    row = PtmMeeting(
        school_id=active_school_id(principal), teacher_id=tid, student_id=child.id,
        guardian_id=child.guardian_id, section_id=child.section_id, parent_name=parent_name,
        student_name=student_name, title=f"Meeting request: {topic[:60]}", meeting_type="academic",
        scheduled_at=body.preferred_at, duration_mins=30, mode=body.mode, topic=topic,
        status="requested", created_by=principal.user_id,
    )
    db.add(row)
    await db.flush()
    teacher_user = (await db.execute(text("SELECT user_id FROM staff WHERE id::text = :t"), {"t": body.teacher_id})).scalar()
    if teacher_user:
        await notify_users(
            db, school_id=active_school_id(principal), user_ids=[str(teacher_user)], kind="meeting",
            title=f"Meeting request about {student_name}",
            body=f"{parent_name or 'A parent'} asks for {_when(row.scheduled_at)}: {topic[:100]}",
            reference_id=row.id, exclude=principal.user_id,
        )
    out = (await _with_teacher_names(db, [row]))[0]
    await db.commit()
    return out


@router.patch("/meetings/{meeting_id}", response_model=PtmMeetingOut)
async def update_meeting(
    meeting_id: str,
    body: PtmMeetingUpdate,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> PtmMeetingOut:
    row = (await db.execute(select(PtmMeeting).where(PtmMeeting.id == meeting_id))).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Meeting not found")
    await _assert_mine(row, principal, db)
    if body.student_id is not None:
        await assert_student_in_scope(body.student_id, principal, db)
    # exclude_unset, not "drop the Nones": a PATCH that sends only {"status":
    # "completed"} must leave the time and topic alone, and a caller that
    # deliberately sends null must be able to clear a field. Filtering on None
    # conflated "not mentioned" with "set to nothing", so clearing was
    # impossible.
    data = body.model_dump(exclude_unset=True)

    # Re-point the meeting at a different child and the cached name has to move
    # with it. student_name is denormalised onto the row (so the record still
    # reads correctly after a student leaves), which means nothing updates it on
    # its own — the meeting would keep showing the previous child's name, on the
    # teacher's list and on the parent's portal.
    if "student_id" in data and str(data["student_id"] or "") != str(row.student_id or ""):
        if data["student_id"]:
            s = (await db.execute(text(
                "SELECT first_name, last_name FROM students WHERE id = :sid"
            ), {"sid": data["student_id"]})).first()
            if s:
                data.setdefault("student_name", f"{s.first_name} {s.last_name or ''}".strip())
        else:
            # Detached from every child, so the name has nobody to belong to.
            # Left behind it would read as a meeting still about that student.
            data.setdefault("student_name", None)

    if data.get("status") == "completed" and row.completed_at is None:
        row.completed_at = datetime.now(timezone.utc)

    # Read before the writes below overwrite them — the announcement depends on
    # what actually changed, not on what was sent.
    moved = "scheduled_at" in data and data["scheduled_at"] != row.scheduled_at
    # A move, or a new length, is held to the same rules as a booking: still
    # ahead, and inside school hours (Teacher TEST 2 BUG-014). A meeting kept
    # where it is takes its other edits, whenever it was booked.
    resized = "duration_mins" in data and data["duration_mins"] != row.duration_mins
    if moved or resized:
        at = data.get("scheduled_at", row.scheduled_at)
        if moved and at is not None and (at if at.tzinfo else at.replace(tzinfo=timezone.utc)) < _now_utc():
            raise ValidationError("A meeting can't be moved into the past.")
        await check_in_school_hours(db, at, data.get("duration_mins") or row.duration_mins)
    now_cancelled = data.get("status") == "cancelled" and row.status != "cancelled"
    # A family's request the teacher has just confirmed (Parent BUG-072).
    now_confirmed = data.get("status") == "scheduled" and row.status == "requested"

    for k, v in data.items():
        setattr(row, k, v)

    # Snapshot before the fan-out, and with no flush in between. A flush expires
    # the server-side onupdate columns (updated_at), so serialising afterwards
    # re-fetches them synchronously from async code and raises MissingGreenlet —
    # the same trap BaseRepository.update documents. The values assigned above
    # are already on the object; nothing needs writing to read them back.
    out = PtmMeetingOut.model_validate(_ser(row))

    # Cancelling wins over a move: a family told "moved to Thursday" about a
    # meeting that is off would turn up. Marking one done tells nobody — that is
    # bookkeeping after the fact, and the meeting already happened.
    if now_cancelled:
        await _announce(db, principal, row, kind="cancelled")
    elif now_confirmed:
        await _announce(db, principal, row, kind="scheduled")
    elif moved:
        await _announce(db, principal, row, kind="moved")

    await db.commit()
    return out
