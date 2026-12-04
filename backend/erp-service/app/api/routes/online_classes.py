"""Online classes — scheduling a live session and booking the Zoom meeting for it.

Replaces the generic `/api/erp/records/online-class` store the module shipped on.
That store could never hold this: creating a Zoom meeting needs the school's
OAuth secret, which cannot reach a browser, and generic CRUD has no idea what an
online class is.

Two rules carried over from the record store, now enforced here:

  * A teacher writes with LMS_MANAGE (authoring, the same permission behind
    courses and assignments) rather than ERP_MANAGE, which is the academic
    structure and not theirs to edit.
  * A teacher sees and changes only classes they created. The principal, holding
    ERP_MANAGE, sees the whole school — that is what their All screen is for.

Zoom is called OUTSIDE the transaction that saves the class, and a failure is
recorded on the row rather than raised. A school must be able to write its
timetable while Zoom is down; the class saves with zoom_status 'error' and the
reason, and a later edit re-books it.
"""

from __future__ import annotations

import logging
import uuid

from fastapi import APIRouter, Depends, status
from app.school_clock import on_school_clock, school_now
from skolar_common.exceptions import AppError, ForbiddenError, NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import assert_section_in_scope
from sqlalchemy import or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app import class_notices
from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.self_link import resolve_my_staff
from app.api.serialize import orm_to_dict as _ser
from app.models import OnlineClass, SchoolClass, Section, Staff, Student, Subject
from app.schemas import OnlineClassCreate, OnlineClassOut, OnlineClassUpdate
from app.services import livekit
from app.services.zoom_client import ZoomClient, ZoomError
from app.settings import get_settings

log = logging.getLogger("skolar.online_classes")

router = APIRouter(prefix="/api/erp/online-classes", tags=["online-classes"])

# LMS_READ, not ERP_READ: a student holds the former and not the latter, and an
# online class is learning content — the same permission homework reads under.
# Who sees WHICH classes is decided in the query below, not by this guard.
_read = require(Permission.LMS_READ)

_zoom: ZoomClient | None = None


def zoom() -> ZoomClient:
    """The process-wide client, built once so its access token is reused."""
    global _zoom
    if _zoom is None:
        s = get_settings()
        _zoom = ZoomClient(
            account_id=s.zoom_account_id,
            client_id=s.zoom_client_id,
            client_secret=s.zoom_client_secret,
            host_email=s.zoom_host_email,
            timezone_name=s.zoom_timezone,
        )
    return _zoom


def _writes_as_admin(principal: Principal) -> bool:
    """Assert the caller may write. True for ERP_MANAGE (any class), False for a
    teacher (their own only)."""
    if principal.has(Permission.ERP_MANAGE):
        return True
    if principal.has(Permission.LMS_MANAGE):
        return False
    raise ForbiddenError("Insufficient permissions")


def _assert_not_past(class_date, end_time) -> None:
    """Refuse a session whose end has already gone by.

    Compared on the END rather than the start, so a class already under way can
    still be saved — the teacher fixing a title mid-lesson is the ordinary case,
    and refusing that would be worse than the bug.

    On the SCHOOL's clock, both sides. `class_date` and `end_time` are what the
    teacher typed — wall clock, no zone — and the server runs on UTC, so the
    naive `datetime.now()` this used to compare against was five and a half
    hours behind the school in India. A class today 09:00–09:30, booked at
    12:20 pm, read as half an hour in the future and saved, and the students and
    guardians were notified about a lesson that had already finished (OC-049).
    A date yesterday was still refused, which is why only part of this showed.
    """
    if class_date is None or end_time is None:
        return
    if on_school_clock(class_date, end_time) < school_now():
        raise ValidationError("That time has already passed — pick a later slot.")


def _assert_owns(principal: Principal, row: OnlineClass) -> None:
    if str(row.created_by) != str(principal.user_id):
        raise ForbiddenError("You can only change classes you created")


def _out(row: OnlineClass) -> OnlineClassOut:
    return OnlineClassOut.model_validate(_ser(row))


def _uuid(v: str | None) -> uuid.UUID | None:
    if not v:
        return None
    try:
        return uuid.UUID(str(v))
    except ValueError:
        return None


async def _book(row: OnlineClass) -> None:
    """Create the Zoom meeting for a class and record the outcome on it.

    Never raises: a booking problem is data on the row, not a failed request. An
    unconfigured Zoom leaves the class at 'none' rather than 'error' — nothing
    went wrong, the school simply has not connected an account.
    """
    client = zoom()
    if not client.configured:
        row.zoom_status = "none"
        row.zoom_error = None
        return
    try:
        meeting = await client.create_meeting(
            topic=row.title,
            on=row.class_date,
            start=row.start_time,
            end=row.end_time,
            agenda=" · ".join(p for p in (row.class_name, row.section_name, row.subject_name) if p),
        )
        row.zoom_meeting_id = meeting["id"]
        row.zoom_join_url = meeting["join_url"]
        row.zoom_status = "booked"
        row.zoom_error = None
    except (ZoomError, Exception) as exc:  # noqa: BLE001 — see the docstring
        log.exception("zoom booking failed for online class %s", row.id)
        row.zoom_status = "error"
        row.zoom_error = str(exc)[:500]


async def _student_of(db: AsyncSession, principal: Principal) -> Student | None:
    """The Student record behind the logged-in user, if this is a student login."""
    if principal.user_id is None:
        return None
    return (await db.execute(
        select(Student).where(Student.user_id == uuid.UUID(str(principal.user_id))).limit(1)
    )).scalar_one_or_none()


async def _missing_labels(db: AsyncSession, rows: list[OnlineClass]) -> dict[uuid.UUID, dict[str, str]]:
    """The labels a class was saved without, read back from the ids beside them.

    Ids and labels are both stored (see `OnlineClass`): the labels are what the
    class read as on the day, so a stored one always wins and is never touched
    here. But a class can be saved with its ids and no labels at all — the
    scheduling forms take the wording from lists they have loaded, and a list
    that was empty, still loading, or scoped to another session leaves the
    label "". The row then reaches a portal with nothing to say but its title
    and time, while its siblings read "Class 5 Section A · Mathematics · QA
    Teacher One" (OC-099).

    Returned as an overlay per row rather than written onto the ORM objects: a
    label is the record of a day, not a cache, and a GET has no business
    rewriting one.
    """
    sections = {r.section_id for r in rows if r.section_id and not (r.section_name and r.class_name)}
    subjects = {r.subject_id for r in rows if r.subject_id and not r.subject_name}
    teachers = {r.teacher_id for r in rows if r.teacher_id and not r.teacher_name}
    if not (sections or subjects or teachers):
        return {}

    section_names: dict[uuid.UUID, tuple[str, str]] = {}
    if sections:
        for sid, sec, cls in (await db.execute(
            select(Section.id, Section.name, SchoolClass.name)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Section.id.in_(sections))
        )).all():
            # "Section A" — the wording the scheduling forms store themselves.
            section_names[sid] = (cls or "", f"Section {sec}" if sec else "")

    subject_names = dict((await db.execute(
        select(Subject.id, Subject.name).where(Subject.id.in_(subjects))
    )).all()) if subjects else {}

    teacher_names: dict[uuid.UUID, str] = {}
    if teachers:
        for tid, first, last in (await db.execute(
            select(Staff.id, Staff.first_name, Staff.last_name).where(Staff.id.in_(teachers))
        )).all():
            teacher_names[tid] = " ".join(part for part in (first, last) if part)

    overlay: dict[uuid.UUID, dict[str, str]] = {}
    for r in rows:
        cls, sec = section_names.get(r.section_id, ("", ""))
        found = {
            "class_name": "" if r.class_name else cls,
            "section_name": "" if r.section_name else sec,
            "subject_name": "" if r.subject_name else subject_names.get(r.subject_id, ""),
            "teacher_name": "" if r.teacher_name else teacher_names.get(r.teacher_id, ""),
        }
        filled = {k: v for k, v in found.items() if v}
        if filled:
            overlay[r.id] = filled
    return overlay


@router.get("", response_model=list[OnlineClassOut])
async def list_online_classes(
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[OnlineClassOut]:
    """Whose classes you get depends on who is asking.

    Scoped in the query rather than the client: filtering in the UI would be a
    presentation choice, and the endpoint is one fetch away in a console.

      * ERP_MANAGE (the principal) — the whole school.
      * LMS_MANAGE (a teacher) — the classes they scheduled, AND the classes
        somebody scheduled FOR them. A class the office books and assigns to a
        teacher is the teacher's class; matching only on created_by meant the
        principal could schedule a lesson the teacher taking it never saw.
      * anyone else (a student) — the classes for THEIR section, which is what
        a live-classes screen is for. Resolved from their own student record, so
        a student cannot ask for another section's timetable.
    """
    stmt = select(OnlineClass)
    if principal.has(Permission.ERP_MANAGE):
        pass
    elif principal.has(Permission.LMS_MANAGE):
        staff = await resolve_my_staff(db, principal)
        mine = [OnlineClass.created_by == principal.user_id]
        if staff is not None:
            mine.append(OnlineClass.teacher_id == staff.id)
        stmt = stmt.where(or_(*mine))
    else:
        student = await _student_of(db, principal)
        if student is not None and student.section_id is not None:
            stmt = stmt.where(OnlineClass.section_id == student.section_id)
        else:
            # A parent: their children's sections. Nobody behind this login (or
            # no section on any child) has no "my class" to answer with.
            sections = [r[0] for r in (await db.execute(text(
                "SELECT DISTINCT s.section_id FROM students s "
                "JOIN student_guardians sg ON sg.student_id = s.id "
                "JOIN guardians g ON g.id = sg.guardian_id "
                "WHERE g.user_id = :me AND s.section_id IS NOT NULL"
            ), {"me": str(principal.user_id)})).all()]
            if not sections:
                return []
            stmt = stmt.where(OnlineClass.section_id.in_(sections))

    rows = list((await db.execute(
        stmt.order_by(OnlineClass.class_date.desc(), OnlineClass.start_time.desc())
    )).scalars())
    overlay = await _missing_labels(db, rows)
    return [
        OnlineClassOut.model_validate({**_ser(r), **overlay.get(r.id, {})})
        for r in rows
    ]


@router.post("", response_model=OnlineClassOut, status_code=status.HTTP_201_CREATED)
async def create_online_class(
    body: OnlineClassCreate,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> OnlineClassOut:
    _writes_as_admin(principal)
    if body.end_time <= body.start_time:
        raise AppError("End time must be after the start time")
    # A live session is something people turn up to, so it has to be ahead of
    # now. 1 August was accepted a month after the fact and then listed under
    # "Scheduled" — a room nobody was ever going to join.
    _assert_not_past(body.class_date, body.end_time)
    await assert_section_in_scope(_uuid(body.section_id), principal, db)

    row = OnlineClass(
        school_id=active_school_id(principal),
        title=body.title.strip(),
        academic_year_id=_uuid(body.academic_year_id),
        class_id=_uuid(body.class_id),
        section_id=_uuid(body.section_id),
        subject_id=_uuid(body.subject_id),
        teacher_id=_uuid(body.teacher_id),
        session_name=body.session_name, class_name=body.class_name,
        section_name=body.section_name, subject_name=body.subject_name,
        teacher_name=body.teacher_name,
        class_date=body.class_date, start_time=body.start_time, end_time=body.end_time,
        manual_link=(body.manual_link or None),
        created_by=principal.user_id,
        # Our own live room whenever this server runs one and no outside link
        # was given; otherwise Zoom / the pasted link, as before.
        platform="classroom" if livekit.configured() and not body.manual_link else "external",
        record=body.record,
        timetable_slot_id=_uuid(body.timetable_slot_id),
        period_no=body.period_no,
    )
    # Flushed first so the class exists even if the Zoom call is what fails.
    db.add(row)
    await db.flush()
    if row.platform == "external":
        await _book(row)
    await class_notices.send(db, row, "scheduled", exclude=principal.user_id)
    # Same reload as the edit below: the notice log dirties the row after its
    # first flush, and the server-set columns are expired, so `_ser` would lazy
    # load from sync code and raise MissingGreenlet.
    await db.flush()
    await db.refresh(row)
    out = _out(row)
    await db.commit()
    return out


@router.patch("/{class_id}", response_model=OnlineClassOut)
async def update_online_class(
    class_id: str,
    body: OnlineClassUpdate,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> OnlineClassOut:
    as_admin = _writes_as_admin(principal)
    row = (await db.execute(
        select(OnlineClass).where(OnlineClass.id == class_id)
    )).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Online class not found")
    if not as_admin:
        _assert_owns(principal, row)

    changes = body.model_dump(exclude_unset=True)
    # NOT NULL columns: a null here would be an IntegrityError rather than a
    # clear, so treat it as "leave it alone".
    for not_nullable in (
        "title", "session_name", "class_name", "section_name", "subject_name",
        "teacher_name", "class_date", "start_time", "end_time",
    ):
        if changes.get(not_nullable) is None:
            changes.pop(not_nullable, None)

    for field in ("academic_year_id", "class_id", "section_id", "subject_id", "teacher_id"):
        if field in changes:
            changes[field] = _uuid(changes[field])
    # Creating is held to the teacher's own sections; re-pointing an existing
    # class at another section was not, and the class (with its join link)
    # then shows on that section's live-classes screen.
    if changes.get("section_id") is not None:
        await assert_section_in_scope(changes["section_id"], principal, db)
    if "title" in changes:
        changes["title"] = str(changes["title"]).strip()

    for k, v in changes.items():
        setattr(row, k, v)
    if row.end_time <= row.start_time:
        raise AppError("End time must be after the start time")
    # Only when the caller actually moved it — an edit that just renames a class
    # that already happened is bookkeeping, and refusing it would make a past
    # session permanently uneditable.
    if any(k in changes for k in ("class_date", "end_time")):
        _assert_not_past(row.class_date, row.end_time)
    await db.flush()

    # Only re-touch Zoom when what Zoom knows about actually moved.
    moved = any(k in changes for k in ("title", "class_date", "start_time", "end_time"))
    if row.status == "scheduled" and any(k in changes for k in ("class_date", "start_time")):
        row.reminded_at = None
        await class_notices.send(db, row, "rescheduled", exclude=principal.user_id)
    if row.platform == "classroom":
        pass
    elif moved and row.zoom_status == "booked" and row.zoom_meeting_id:
        try:
            await zoom().update_meeting(
                row.zoom_meeting_id, topic=row.title, on=row.class_date,
                start=row.start_time, end=row.end_time,
            )
        except Exception as exc:  # noqa: BLE001 — recorded, not raised
            log.exception("zoom update failed for online class %s", row.id)
            row.zoom_status = "error"
            row.zoom_error = str(exc)[:500]
    elif row.zoom_status != "booked":
        # Never booked, or the booking failed — an edit is the natural retry.
        await _book(row)

    # Reloaded before serialising, and this is why the endpoint answered 500 on
    # every call. The flush above expires the server-side `updated_at`
    # (onupdate), and the Zoom block dirties the row again; `_ser` then walks
    # every column, so the expired one triggers a lazy SELECT from synchronous
    # code and raises MissingGreenlet. The edit had already been written by
    # then, which is the worst shape for it — saved, and reported as a crash.
    await db.flush()
    await db.refresh(row)
    out = _out(row)
    await db.commit()
    return out


@router.delete("/{class_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_online_class(
    class_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    as_admin = _writes_as_admin(principal)
    row = (await db.execute(
        select(OnlineClass).where(OnlineClass.id == class_id)
    )).scalar_one_or_none()
    if row is None:
        return
    if not as_admin:
        _assert_owns(principal, row)

    # Cancel on Zoom first, best-effort. A deleted class whose room is still live
    # is how people end up in a meeting nobody is running — but a Zoom failure
    # must not leave the cancelled class on the school's schedule either.
    if row.zoom_status == "booked" and row.zoom_meeting_id:
        try:
            await zoom().delete_meeting(row.zoom_meeting_id)
        except Exception:  # noqa: BLE001
            log.exception("zoom delete failed for online class %s", row.id)

    # A class that was still to come: the families who were told about it are
    # told it is off. One already held needs no notice. The school's clock
    # again (see _assert_not_past): judged against the server's UTC, a class
    # cancelled this morning in India counted as "still to come" for another
    # five and a half hours, and the family got a cancellation for a lesson
    # they had already sat through.
    ahead = on_school_clock(row.class_date, row.end_time) > school_now()
    if row.status == "scheduled" and ahead:
        await class_notices.send(db, row, "cancelled", exclude=principal.user_id)
    if row.status == "live" and row.room_name and livekit.configured():
        try:
            await livekit.delete_room(row.room_name)
        except livekit.LiveKitError:
            log.exception("closing room of deleted class %s failed", row.id)

    await db.delete(row)
    await db.commit()
