"""Attendance — daily present/absent/late marking + summaries for students & staff."""

from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import date as date_cls

from fastapi import APIRouter, Depends, Query, status
from fastapi.exceptions import RequestValidationError
from skolar_common import channels, system_sms
from skolar_common.events import EventEnvelope, EventType, publish_event
from skolar_common.exceptions import ForbiddenError, ValidationError
from skolar_common.notify import guardians_of_student, notify_users
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import (
    assert_sections_in_scope,
    my_class_teacher_section_ids,
    my_section_ids,
    my_staff_id,
)
from sqlalchemy import false as sa_false
from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.models import AttendanceRecord, ModuleRecord, Student
from app.schemas import AttendanceBulk, AttendanceOut, AttendanceSummary, MessageOut

router = APIRouter(prefix="/api/erp/attendance", tags=["attendance"])

log = logging.getLogger("skolar.attendance")


class FutureDateError(ValidationError):
    """A register cannot be filled in for a day that has not happened yet.

    A ValidationError, not a bare AppError: the request is well-formed, it is
    the value that fails a business rule — the case that class's own docstring
    names. Standing outside the hierarchy meant anything catching
    ValidationError, the other two bulk guards included, let this one past.
    The 422 and the "validation_error" code are inherited rather than restated.
    """


# The rule store the principal's Attendance → Notifications page writes to
# (a RecordsModule over /api/erp/records/attendance-notifications).
_NOTIFY_MODULE = "attendance-notifications"

# The Notifications page words its channel for a human; the communication log
# stores the same five keys every send screen uses.
_CHANNEL = {"sms": "sms", "email": "email", "app push": "app", "app": "app", "whatsapp": "whatsapp"}

# One row per alert in ``outbound_messages`` — the communication log comm-service
# owns. There is one Postgres and ``skolar_common.notify`` already writes
# comm-service's ``notifications`` the same way; an absence alert that is
# delivered but not logged is a message the school cannot prove it sent.
_LOG_SEND = text(
    "INSERT INTO outbound_messages (school_id, sent_by, channel, audience_type, audience_value, "
    "audience_label, template, subject, body, recipient_count, delivered_count, provider_status, provider_detail) "
    "VALUES (:sid, :by, :channel, 'student', :student_id, :label, 'student_absent', :subject, :body, "
    ":recipients, :delivered, :status, :detail)"
)


def _absence_outcome(channel: str, delivered: int, recipients: int) -> tuple[str, str]:
    """What the outbound provider did with this alert, in words a principal can act on.

    Mirrors the send screens' own accounting: a school with no SMS or e-mail
    account gets ``not_configured`` and the count that was reached in-app, never
    a green tick for a message that never left the building.
    """
    if channel == "whatsapp":
        return ("not_configured",
                "No WhatsApp Business provider is connected to this school, so the alert "
                f"was delivered in the app only ({delivered} of {recipients}).")
    if channel in ("sms", "email"):
        enabled = channels.sms_enabled() if channel == "sms" else channels.email_enabled()
        if not enabled:
            kind = "SMS gateway" if channel == "sms" else "e-mail provider"
            return ("not_configured",
                    f"No {kind} is configured (NOTIFY_CHANNELS), so the alert was delivered "
                    f"in the app only ({delivered} of {recipients}).")
    if delivered >= recipients:
        return ("sent", f"Delivered to {delivered} notification feed(s).")
    return ("partial", f"Delivered to {delivered} of {recipients} notification feed(s).")


async def _log_absence_alert(
    db: AsyncSession, school_id, *, actor_id, channel: str, student_id, label: str,
    subject: str, body: str, recipients: int, delivered: int,
) -> None:
    """Record one absence alert in the communication log. Never raises."""
    status_, detail = _absence_outcome(channel, delivered, recipients)
    try:
        async with db.begin_nested():
            await db.execute(_LOG_SEND, {
                "sid": str(school_id), "by": str(actor_id) if actor_id else None,
                "channel": channel, "student_id": str(student_id), "label": label,
                "subject": subject[:200], "body": body, "recipients": recipients,
                "delivered": delivered, "status": status_, "detail": detail,
            })
    except Exception:  # noqa: BLE001 — the log must never lose the register
        log.exception("absence alert could not be written to the communication log")


async def _already_absent(db: AsyncSession, rows: list[dict]) -> set[tuple[str, str]]:
    """(person_id, date) pairs in this batch that the register ALREADY calls absent."""
    pairs = {(str(r["person_id"]), str(r["date"])) for r in rows if r["person_type"] == "student"}
    if not pairs:
        return set()
    ids = [uuid.UUID(p) for p, _ in pairs]
    found = (await db.execute(
        select(AttendanceRecord.person_id, AttendanceRecord.date).where(
            AttendanceRecord.person_type == "student",
            AttendanceRecord.person_id.in_(ids),
            AttendanceRecord.date.in_([r["date"] for r in rows]),
            AttendanceRecord.status == "absent",
        )
    )).all()
    return {(str(pid), str(day)) for pid, day in found} & pairs


async def _notify_absences(
    db: AsyncSession, school_id, rows: list[dict], actor_id,
    already_absent: set[tuple[str, str]],
) -> int:
    """Tell the family when a pupil is marked absent — if the school asked for it.

    Reads the active "Absent" rules from the Attendance Notifications page and
    drops one ``attendance`` notification per recipient (parents and/or the
    student, per the rule's audience) into the feed the parent and student
    portals' bells read, then records the alert in the communication log so the
    school can show what it sent. Best-effort: never raises, never blocks the mark.
    """
    absent = [
        r for r in rows
        if r["person_type"] == "student" and r["status"] == "absent"
        # A register is saved more than once — a correction further down the
        # list, a second pass at the end of the day. Telling the same family
        # the same thing again each time is how a school ends up switching
        # absence alerts off, so only a mark that has just BECOME absent alerts.
        and (str(r["person_id"]), str(r["date"])) not in already_absent
    ]
    if not absent:
        return 0
    rules = list((await db.execute(
        select(ModuleRecord).where(ModuleRecord.module == _NOTIFY_MODULE)
    )).scalars())
    rules = [
        r for r in rules
        if str((r.data or {}).get("event", "")).lower() == "absent"
        and str((r.data or {}).get("status", "Active")).lower() != "paused"
    ]
    if not rules:
        return 0
    ids = [uuid.UUID(str(r["person_id"])) for r in absent]
    students = {
        s.id: s for s in (await db.execute(select(Student).where(Student.id.in_(ids)))).scalars()
    }
    sent = 0
    for r in absent:
        student = students.get(uuid.UUID(str(r["person_id"])))
        if student is None:
            continue
        name = f"{student.first_name or ''} {student.last_name or ''}".strip() or "Your ward"
        day = str(r["date"])
        for rule in rules:
            data = rule.data or {}
            audience = str(data.get("audience", "Parents")).lower()
            recipients: list = []
            if audience in ("parents", "all"):
                recipients += await guardians_of_student(db, student.id)
            if audience in ("students", "all") and student.user_id:
                recipients.append(str(student.user_id))
            if not recipients:
                continue
            template = str(data.get("message") or "Your ward {name} was marked absent on {date}.")
            body = template.replace("{name}", name).replace("{date}", day)
            subject = f"Absent: {name} ({day})"
            delivered = await notify_users(
                db, school_id=school_id, user_ids=recipients, kind="attendance",
                title=subject, body=body, reference_id=student.id,
                exclude=actor_id,
                # Setup > System SMS Template "Student Absent" (sheet round 10, BUG-43).
                sms_event=system_sms.STUDENT_ABSENT, sms_values={"student_name": name, "date": day},
            )
            sent += delivered
            await _log_absence_alert(
                db, school_id, actor_id=actor_id,
                channel=_CHANNEL.get(str(data.get("channel", "")).strip().lower(), "app"),
                student_id=student.id,
                label=f"{'Parents and student' if audience == 'all' else audience.capitalize()} of {name}",
                subject=subject, body=body,
                recipients=len(set(recipients)), delivered=delivered,
            )
    return sent


def _emit_attendance(rows: list[dict], school_id, actor_id) -> None:
    """Phase 1 emitter — one attendance.marked event per student onto the bus,
    feeding the unified data layer (Student-360 / early-warning). Best-effort."""
    for r in rows:
        if "student" not in str(r.get("person_type", "")).lower():
            continue
        publish_event(
            EventEnvelope(
                type=EventType.ATTENDANCE_MARKED,
                school_id=str(school_id),
                student_id=str(r["person_id"]),
                actor_id=str(actor_id) if actor_id else None,
                payload={
                    "status": str(r["status"]),
                    "date": str(r["date"]),
                    "section_id": str(r["section_id"]) if r.get("section_id") else None,
                },
            )
        )

_view = require(Permission.STUDENT_READ)
_edit = require(Permission.GRADE_WRITE)


def _assert_may_touch_staff(principal: Principal) -> None:
    """Staff rows are the staff register, and payroll reads it: hr._lop_days
    counts every ``absent`` day as loss of pay.

    Both write routes sit behind GRADE_WRITE, which every teacher holds, and the
    scope checks only ever looked at student rows, so a teacher could mark a
    colleague absent (or clear their days) and dock their salary. Marking staff
    is staff management, so it needs STAFF_WRITE as well: the principal, or an
    office login granted the Employee module. Only the principal portal's
    Employee Attendance, Late/Early and Correction screens mark staff.
    """
    if not principal.has(Permission.STAFF_WRITE):
        raise ForbiddenError("Only the office can mark or clear staff attendance.")


async def _assert_people_exist(db: AsyncSession, records) -> dict[str, object]:
    """Every ``person_id`` in the batch is a real person of the stated type.

    ``person_id`` is an untyped uuid column shared by students and staff, with no
    foreign key to either table, so nothing in the schema stops a row being
    filed against an id that belongs to nobody — and a POST carrying an invented
    uuid was answered 201. Students additionally have to be in the section they
    are being marked under, which also closes the "mark another teacher's pupil
    through your own section" variant of the same call.
    """
    student_ids = {str(r.person_id) for r in records if str(r.person_type) == "student"}
    staff_ids = {str(r.person_id) for r in records if str(r.person_type) == "staff"}
    found: dict[str, object] = {}

    if student_ids:
        found = {
            str(r.id): r.section_id
            for r in (await db.execute(
                select(Student.id, Student.section_id).where(Student.id.in_(student_ids))
            )).all()
        }
        missing = student_ids - found.keys()
        if missing:
            raise ValidationError(f"{len(missing)} of these students aren't on the roll.")
        wrong = [
            r for r in records
            if str(r.person_type) == "student"
            and r.section_id is not None
            and str(found.get(str(r.person_id)) or "") != str(r.section_id)
        ]
        if wrong:
            raise ValidationError("A student was marked under a class they're not in.")

    if staff_ids:
        rows = (await db.execute(
            text("SELECT id FROM staff WHERE id = ANY(:ids)"), {"ids": list(staff_ids)}
        )).all()
        if len(rows) != len(staff_ids):
            raise ValidationError("A staff member on this register doesn't exist.")
    return found


async def _scoped_to_my_sections(q, principal: Principal, db: AsyncSession, person_type: str):
    """Narrow a student-attendance query to the caller's own sections.

    Reading is scoped as well as writing: a teacher asking for a date got back
    every register in the school, which is the whole roll's absence history for
    classes they have nothing to do with. Staff attendance has no section and is
    left alone — it is gated by the permission instead.
    """
    if person_type != "student":
        return q
    mine = await my_section_ids(principal, db)
    if mine is None:
        return q
    if not mine:
        return q.where(sa_false())
    return q.where(AttendanceRecord.section_id.in_(mine))


@router.post("/bulk", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
async def mark_bulk(
    body: AttendanceBulk,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MessageOut:
    """Upsert many attendance records (idempotent per person+date).

    Three guards run before anything is written, because this endpoint is an
    upsert and a bad call does not fail — it overwrites.

    * **Not the future.** A register records what happened. Marking a class
      present for 25 December, which the portal happily accepted, is not a
      record of anything.
    * **Your own sections.** A teacher may only mark a section they teach; the
      dropdown already limited this, but a direct POST for section QA-C was
      answered 201.
    * **Real pupils.** ``person_id`` is trusted from the body, and an invented
      uuid was stored without complaint.
    * **The class teacher's register.** A teacher's student marks must be for a
      section they are class teacher of (Teacher TEST 2 BUG-003). Teaching a
      period there is not enough: those are marked on the period register
      (``period_attendance``). The principal and office staff are not narrowed.
    """
    school_id = active_school_id(principal)
    if not body.records:
        return MessageOut(message="No records")
    if any(str(r.person_type) == "staff" for r in body.records):
        _assert_may_touch_staff(principal)

    # Attendance is a record of what happened, so a day that has not happened
    # yet cannot be marked. The date pickers cap at today too; this is the
    # guard for anything that bypasses them.
    today = date_cls.today()
    future = sorted({r.date for r in body.records if r.date > today})
    if future:
        raise FutureDateError(
            f"Attendance cannot be marked for a future date ({future[0].isoformat()}). "
            f"The latest date allowed is today, {today.isoformat()}.",
            details={"dates": [d.isoformat() for d in future]},
        )

    # No guard on Sundays or holidays: schools hold compensatory Sundays and
    # special classes, and a holiday can be called off, so those are real
    # school days when a register is marked on them (Parent BUG-015 is answered
    # in the parent's view instead: app/attendance_days.py).

    await assert_sections_in_scope(
        {r.section_id for r in body.records}, principal, db, what="class"
    )
    roll = await _assert_people_exist(db, body.records)
    # A student row posted without a section skipped the check above, and so let a
    # teacher mark any pupil in the school. Their real section decides instead.
    unfiled = [roll.get(str(r.person_id)) for r in body.records
               if str(r.person_type) == "student" and r.section_id is None]
    if unfiled:
        mine = await my_section_ids(principal, db)
        if mine is not None and not all(s is not None and str(s) in mine for s in unfiled):
            raise ForbiddenError("You don't teach that class.")
    # The daily register is the class teacher's (Teacher TEST 2 BUG-003): each
    # student's section, as filed or else their own, must be one the caller is
    # class teacher of. Staff rows carry no section; STAFF_WRITE (checked above) gates them.
    filed = {
        str(r.section_id if r.section_id is not None else roll.get(str(r.person_id)) or "")
        for r in body.records if str(r.person_type) == "student"
    }
    if filed:
        own = await my_class_teacher_section_ids(principal, db)
        if own is not None and not filed <= own:
            raise ForbiddenError(
                "Only the class teacher marks a class's daily attendance. "
                "Mark the periods you teach on Period attendance."
            )

    rows = [
        {
            "school_id": school_id,
            "person_type": r.person_type,
            "person_id": r.person_id,
            "date": r.date,
            "status": r.status,
            "section_id": r.section_id,
            "marked_by": principal.user_id,
        }
        for r in body.records
    ]
    # Who the register already called absent, read BEFORE the upsert overwrites
    # it — an alert is for a mark that changed, not for every save of the day.
    try:
        seen_absent = await _already_absent(db, rows)
    except Exception:  # noqa: BLE001
        log.exception("previous-absence lookup failed")
        seen_absent = set()
    stmt = pg_insert(AttendanceRecord).values(rows)
    stmt = stmt.on_conflict_do_update(
        index_elements=["school_id", "person_type", "person_id", "date"],
        set_={"status": stmt.excluded.status, "section_id": stmt.excluded.section_id},
    )
    await db.execute(stmt)
    # Absence alerts to families, per the school's notification rules. Inside
    # the transaction so the feed rows land with the marks; best-effort so a
    # fan-out problem never loses the register.
    try:
        await _notify_absences(db, school_id, rows, principal.user_id, seen_absent)
    except Exception:  # noqa: BLE001
        pass
    await db.commit()
    # Emit domain events off the request path — in a thread so publishing never
    # blocks the event loop, and swallowed so the bus never breaks attendance.
    try:
        await asyncio.to_thread(_emit_attendance, rows, school_id, principal.user_id)
    except Exception:  # noqa: BLE001
        pass
    return MessageOut(message=f"Marked {len(rows)} records")


async def _assert_may_clear(db: AsyncSession, principal: Principal, rows) -> None:
    """Withdrawing marks is held to the rule marking them is (``mark_bulk``):
    a teacher's student marks are for sections they are class teacher of.

    Both delete routes used to check only the permission, so any teacher could
    clear any class's register, one record by id or a whole day at a time.
    The principal and office staff are not narrowed, as for marking. A record
    filed without a section counts against the pupil's own section.

    Staff rows are held to marking's staff rule too (``_assert_may_touch_staff``):
    this used to return early for them, so any teacher could clear a
    colleague's day, one record or the whole staff register.
    """
    if any(str(r.person_type) == "staff" for r in rows):
        _assert_may_touch_staff(principal)
    students = [r for r in rows if str(r.person_type) == "student"]
    if not students:
        return
    own = await my_class_teacher_section_ids(principal, db)
    if own is None:
        return
    unfiled = {r.person_id for r in students if r.section_id is None}
    theirs: dict[str, object] = {}
    if unfiled:
        theirs = {
            str(i): sec for i, sec in (await db.execute(
                select(Student.id, Student.section_id).where(Student.id.in_(unfiled))
            )).all()
        }
    for r in students:
        sec = r.section_id if r.section_id is not None else theirs.get(str(r.person_id))
        if sec is None or str(sec) not in own:
            raise ForbiddenError(
                "Only the class teacher can clear a class's daily attendance."
            )


@router.delete("/{record_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_record(
    record_id: uuid.UUID,
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    """Remove one attendance record.

    Marking was an upsert with no way back: a mark entered by mistake — or on
    the wrong date, or for the wrong pupil — overwrote whatever was there and
    then could not be undone, and DELETE answered 404 because no such route
    existed. Same permission as marking, since the person who can write a
    record is the person who should be able to withdraw one.
    """
    row = (await db.execute(
        select(AttendanceRecord).where(AttendanceRecord.id == record_id)
    )).scalar_one_or_none()
    if row is None:
        # Already gone. DELETE is idempotent — the caller's goal is met.
        return None
    await _assert_may_clear(db, principal, [row])
    await db.delete(row)
    await db.commit()
    return None


@router.delete("", response_model=MessageOut)
async def delete_day(
    date: date_cls = Query(..., description="The day to clear"),
    section_id: uuid.UUID | None = Query(None, description="Limit to one section"),
    person_type: str = Query("student", pattern=r"^(student|staff)$"),
    principal: Principal = Depends(_edit),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MessageOut:
    """Clear a whole day's marks, optionally for one section only.

    The counterpart to ``POST /bulk``: a register marked against the wrong date
    or the wrong section is one action to undo rather than a row at a time.
    Scoped by RLS to the caller's own school; ``date`` is required so an
    unqualified call can never empty the table.
    """
    if person_type == "staff":
        # Refused before the read, so an empty staff day answers the same.
        _assert_may_touch_staff(principal)
    stmt = select(AttendanceRecord).where(
        AttendanceRecord.date == date,
        AttendanceRecord.person_type == person_type,
    )
    if section_id is not None:
        stmt = stmt.where(AttendanceRecord.section_id == section_id)
    rows = list((await db.execute(stmt)).scalars())
    # All or nothing: a teacher clearing a day that also holds another class's
    # register is refused, rather than clearing only some of it.
    await _assert_may_clear(db, principal, rows)
    for row in rows:
        await db.delete(row)
    await db.commit()
    return MessageOut(message=f"Deleted {len(rows)} records")


@router.get("/summary", response_model=AttendanceSummary)
async def summary(
    date: date_cls = Query(...),
    person_type: str = Query("student", pattern=r"^(student|staff)$"),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> AttendanceSummary:
    """Present/absent/late counts for a given date and population."""
    q = (
        select(AttendanceRecord.status, func.count())
        .where(AttendanceRecord.date == date, AttendanceRecord.person_type == person_type)
        .group_by(AttendanceRecord.status)
    )
    counts = {status: n for status, n in (await db.execute(q)).all()}
    present = counts.get("present", 0)
    absent = counts.get("absent", 0)
    late = counts.get("late", 0)
    total = present + absent + late
    return AttendanceSummary(
        date=date,
        person_type=person_type,
        total=total,
        present=present,
        absent=absent,
        late=late,
        present_pct=round(100.0 * present / total, 1) if total else 0.0,
    )


@router.get("/latest-date", response_model=dict)
async def latest_date(
    person_type: str = Query("student", pattern=r"^(student|staff)$"),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Most recent date that has any attendance for this population (for 'today' cards)."""
    q = select(func.max(AttendanceRecord.date)).where(AttendanceRecord.person_type == person_type)
    d = (await db.execute(q)).scalar()
    return {"date": d.isoformat() if d else None}


@router.get("/mine")
async def my_attendance(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """The logged-in student's OWN attendance history (self-service — only ever their
    own records), most recent first. Powers the student portal's attendance view."""
    if principal.user_id is None:
        return []
    student = (await db.execute(
        select(Student).where(Student.user_id == uuid.UUID(str(principal.user_id))).limit(1)
    )).scalar_one_or_none()
    if student is None:
        return []
    recs = list((await db.execute(
        select(AttendanceRecord)
        .where(AttendanceRecord.person_type == "student", AttendanceRecord.person_id == student.id)
        .order_by(AttendanceRecord.date.desc())
    )).scalars())
    return [{"date": r.date.isoformat(), "status": r.status} for r in recs]


@router.get("/staff/mine")
async def my_staff_attendance(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """The signed-in employee's OWN attendance (Principal BUG-63): each marked day
    and the late arrivals / early departures the office logged on Late / Early
    Management, with their time and reason. Self-service: only ever the caller's
    own record, so it needs no attendance permission."""
    staff_id = await my_staff_id(principal, db)
    if not staff_id:
        return {"days": [], "late_early": []}
    recs = list((await db.execute(
        select(AttendanceRecord)
        .where(AttendanceRecord.person_type == "staff", AttendanceRecord.person_id == uuid.UUID(str(staff_id)))
        .order_by(AttendanceRecord.date.desc())
        .limit(800)
    )).scalars())
    entries = list((await db.execute(
        select(ModuleRecord)
        .where(ModuleRecord.module == "attendance-late-early", ModuleRecord.data["person_id"].astext == str(staff_id))
        .order_by(ModuleRecord.created_at.desc())
        .limit(400)
    )).scalars())
    return {
        "days": [{"date": r.date.isoformat(), "status": r.status} for r in recs],
        "late_early": [
            {"date": str((e.data or {}).get("date") or ""), "type": str((e.data or {}).get("type") or ""),
             "time": str((e.data or {}).get("time") or ""), "reason": str((e.data or {}).get("reason") or ""),
             "marked": str((e.data or {}).get("marked") or "")}
            for e in entries
        ],
    }


@router.get("", response_model=list[AttendanceOut])
async def list_records(
    date: date_cls | None = Query(None),
    person_type: str = Query("student", pattern=r"^(student|staff)$"),
    section_id: uuid.UUID | None = Query(
        None, description="Limit to one section — what a class register needs"
    ),
    student_id: uuid.UUID | None = Query(None),
    limit: int = Query(500, ge=1, le=2000),
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[AttendanceOut]:
    """Marks recorded on a DATE (optionally for one section), or — with
    ``student_id`` and no date — one student's history, newest first.

    ``section_id`` exists so the marking screen can pre-fill: it used to read the
    whole school's day and had no way to ask for the class in front of it, so it
    asked for nothing at all and opened every register blank. Re-saving a blank
    register then overwrote real absences with the all-present default.

    ``student_id`` serves the Student-360 / early-warning scan
    (``?student_id=…&limit=200``). ``date`` used to be mandatory, so that call was
    a 422 the aggregator degraded to "no attendance data": every student showed
    "—" and nobody was ever flagged for low attendance.

    A teacher reads only their own sections, on both paths. Staff attendance
    stays school-wide for everyone who can see it at all — it carries no section
    to scope by.
    """
    if date is None and student_id is None:
        raise RequestValidationError([{
            "type": "missing", "loc": ("query", "date"), "msg": "Field required", "input": None,
        }])
    q = select(AttendanceRecord).where(AttendanceRecord.person_type == person_type)
    if date is not None:
        q = q.where(AttendanceRecord.date == date)
    if section_id is not None:
        q = q.where(AttendanceRecord.section_id == section_id)
    if student_id is not None:
        q = q.where(AttendanceRecord.person_id == student_id)
    q = await _scoped_to_my_sections(q, principal, db, person_type)
    q = q.order_by(AttendanceRecord.date.desc()).limit(limit)
    rows = list((await db.execute(q)).scalars())
    return [
        AttendanceOut(
            id=str(r.id), person_type=r.person_type, person_id=str(r.person_id),
            date=r.date, status=r.status, section_id=str(r.section_id) if r.section_id else None,
        )
        for r in rows
    ]


def _as_uuid(value: str, what: str) -> uuid.UUID:
    try:
        return uuid.UUID(str(value))
    except ValueError:
        raise ValidationError(f"That is not a {what}.") from None


async def student_totals(
    db: AsyncSession, student_id: str, start: date_cls, end: date_cls, *, where=None,
) -> dict:
    """One student's register between two dates (inclusive): the days marked,
    and how many of them present, late and absent.

    What an Attendance Certificate certifies for a chosen student (Principal
    BUG-022): working days are the days the register has a mark for them, and a
    late counts as attended, as on the Monthly Report. `where` narrows the rows
    further (a teacher's own sections).
    """
    if end < start:
        raise ValidationError("The period's end cannot be before its start.")
    q = (
        select(AttendanceRecord.status, func.count())
        .where(
            AttendanceRecord.person_type == "student",
            AttendanceRecord.person_id == _as_uuid(student_id, "student"),
            AttendanceRecord.date >= start,
            AttendanceRecord.date <= end,
        )
        .group_by(AttendanceRecord.status)
    )
    if where is not None:
        q = q.where(where)
    counts = {st: n for st, n in (await db.execute(q)).all()}
    present, late, absent = counts.get("present", 0), counts.get("late", 0), counts.get("absent", 0)
    return {
        "student_id": str(student_id),
        "start": start.isoformat(),
        "end": end.isoformat(),
        "working_days": present + late + absent,
        "present": present + late,
        "late": late,
        "absent": absent,
    }


@router.get("/student-totals", response_model=dict)
async def student_totals_route(
    student_id: str = Query(...),
    start: date_cls = Query(...),
    end: date_cls = Query(...),
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """A student's working days and days present for a period, from the
    register: what the Attendance Certificate fills in (Principal BUG-022)."""
    mine = await my_section_ids(principal, db)
    where = None if mine is None else (AttendanceRecord.section_id.in_(mine) if mine else sa_false())
    return await student_totals(db, student_id, start, end, where=where)


@router.get("/range", response_model=list[AttendanceOut])
async def list_range(
    start: date_cls = Query(...),
    end: date_cls = Query(...),
    person_type: str = Query("student", pattern=r"^(student|staff)$"),
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[AttendanceOut]:
    """Every marked record between two dates (inclusive) — powers the view/report
    and monthly-grid attendance pages.

    Reads the six columns it returns, not whole ORM rows: a month of a school is
    ~20k records, and building (and identity-mapping) an entity for each cost
    more than the query itself."""
    a = AttendanceRecord
    q = select(a.id, a.person_type, a.person_id, a.date, a.status, a.section_id).where(
        a.date >= start,
        a.date <= end,
        a.person_type == person_type,
    ).order_by(a.date)
    q = await _scoped_to_my_sections(q, principal, db, person_type)
    rows = (await db.execute(q)).all()
    return [
        AttendanceOut(
            id=str(r.id), person_type=r.person_type, person_id=str(r.person_id),
            date=r.date, status=r.status, section_id=str(r.section_id) if r.section_id else None,
        )
        for r in rows
    ]
