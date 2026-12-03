"""School holiday calendar — read by everyone in the school, written by the office.

Holidays are stored in the generic record store (``module_records`` under the
``holidays`` module) rather than a table of their own, and the principal's "Add
Event & Holiday" form used to write them straight through
``/api/erp/records/holidays``. That worked, but it meant the calendar had no
rules: nothing stopped an end date before its start, or a second Diwali laid on
top of the first.

So the writes live here now, beside the read, where a holiday can be validated as
a holiday: a name, a date range that runs forwards, and no silent overlap with a
day the school has already closed. ``/api/erp/records/holidays`` still works —
this is the same rows — but the UI goes through these endpoints.

Reads stay behind ``comm:read``, the permission every role in a school has and
the one that already governs announcements: a holiday is school-wide public
information. Writes need ``erp:manage``, like the rest of school administration.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta

from fastapi import APIRouter, Depends, status
from skolar_common.exceptions import AppError, ConflictError, NotFoundError, ValidationError
from skolar_common.notification_templates import render_event
from skolar_common.notify import members_of_school, notify_users
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.models import ModuleRecord
from app.school_clock import school_now
from app.schemas import CalendarEntryOut, HolidayIn, HolidayOut, HolidayUpdate

router = APIRouter(prefix="/api/erp", tags=["holidays"])

_read_any = require(Permission.COMM_READ)
_manage = require(Permission.ERP_MANAGE)

HOLIDAY_MODULE = "holidays"
EVENT_MODULE = "events"
# A range longer than a school year is a typo, not a vacation.
_MAX_SPAN_DAYS = 366


def _iso(value: str) -> str:
    """A YYYY-MM-DD prefix, or "" when the value can't be one."""
    text = str(value or "")[:10]
    if len(text) != 10 or text[4] != "-" or text[7] != "-":
        return ""
    return text


def _to_holiday(row: ModuleRecord) -> HolidayOut | None:
    """Records hold free-form JSON, so read it defensively.

    An entry with no usable date can't be placed on a calendar; drop it here
    rather than making every client invent its own fallback.
    """
    data = row.data or {}
    start = _iso(data.get("date"))
    if not start:
        return None
    end = _iso(data.get("end_date")) or start
    return HolidayOut(
        id=str(row.id),
        date=start,
        end_date=max(end, start),
        name=str(data.get("name") or "Untitled"),
        type=str(data.get("type") or ""),
        description=str(data.get("description") or ""),
    )


async def _holiday_rows(db: AsyncSession) -> list[ModuleRecord]:
    return list((await db.execute(
        select(ModuleRecord).where(ModuleRecord.module == HOLIDAY_MODULE)
    )).scalars())


def _validate_range(start: date, end: date | None) -> date:
    """A holiday runs forwards and for a plausible length."""
    last = end or start
    if last < start:
        raise AppError(
            "The end date cannot be before the start date.",
            details={"field": "end_date", "date": start.isoformat(), "end_date": last.isoformat()},
        )
    if (last - start).days > _MAX_SPAN_DAYS:
        raise AppError(f"A holiday cannot span more than {_MAX_SPAN_DAYS} days.", details={"field": "end_date"})
    return last


def _not_in_the_past(start: date) -> None:
    """A holiday is declared ahead: a start date before today (school clock) is refused.

    Families are told about a holiday when it is added, and attendance already
    taken for a past day would be contradicted by closing that day afterwards.
    An edit that keeps a past holiday's own start date is not caught here."""
    if start < school_now().date():
        raise ValidationError(
            "A holiday cannot start in the past. Pick today or a later date.",
            details={"field": "date"},
        )


async def _assert_no_overlap(
    db: AsyncSession, *, start: date, end: date, exclude_id: uuid.UUID | None = None,
) -> None:
    """Refuse a second holiday over days the school is already closed.

    Two ranges overlap when each starts on or before the other ends — the whole
    test, in one line, instead of four date comparisons nobody can check by eye.
    """
    for row in await _holiday_rows(db):
        if exclude_id is not None and row.id == exclude_id:
            continue
        other = _to_holiday(row)
        if other is None:
            continue
        if start.isoformat() <= other.end_date and other.date <= end.isoformat():
            raise ConflictError(
                f"“{other.name}” already covers {other.date}"
                + (f" – {other.end_date}" if other.end_date != other.date else "")
                + ".",
                details={"holiday_id": other.id, "name": other.name,
                         "date": other.date, "end_date": other.end_date},
            )


async def announce_holiday(db: AsyncSession, *, school_id, row: ModuleRecord, author_id) -> None:
    """Put a new holiday on everyone's notification bell.

    A holiday concerns the whole school, and staff/students/parents have no reason
    to go looking at the calendar to discover one was added — so the calendar
    pushes, the way announcements already do. Fan-out is best-effort by design
    (notify_users runs in a SAVEPOINT and swallows its own errors), so a
    notification problem can never stop the holiday itself from saving.

    Only creation notifies: editing a typo in a saved holiday shouldn't ping the
    entire school again. Lives here rather than in the record store because both
    write doors — this module and ``/api/erp/records/holidays`` — must ring the
    same bell, and records.py already imports from here.
    """
    if row.module != HOLIDAY_MODULE:
        return
    data = row.data or {}
    name = str(data.get("name") or "").strip() or "Holiday"
    when = str(data.get("date") or "")[:10]
    until = str(data.get("end_date") or "")[:10]
    if until and until != when:
        when = f"{when} – {until}"
    kind_label = str(data.get("type") or "").strip()
    note = str(data.get("description") or "").strip()

    body = " · ".join(p for p in (when, kind_label, note) if p)
    # The school's own wording for "Holiday Notice" where it has set one (§31).
    title, message = await render_event(
        db, "holiday_notice",
        fallback_subject=f"Holiday added: {name}",
        fallback_body=body or "",
        values={"holiday_name": name, "date": when},
    )
    await notify_users(
        db, school_id=school_id, user_ids=await members_of_school(db, school_id),
        kind="holiday", title=title, body=message or None,
        reference_id=row.id, exclude=author_id,
    )


def _payload(*, name: str, start: date, end: date, kind: str, description: str) -> dict:
    return {
        "name": name.strip(), "date": start.isoformat(), "end_date": end.isoformat(),
        "type": kind.strip(), "description": description.strip(),
    }


@router.get("/holidays", response_model=list[HolidayOut])
async def list_holidays(
    _: Principal = Depends(_read_any),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[HolidayOut]:
    out = [h for h in (_to_holiday(r) for r in await _holiday_rows(db)) if h is not None]
    out.sort(key=lambda h: h.date)
    return out


# ---------------------------------------------------------------------------
# The academic calendar: everything dated that the whole school shares.
#
# Holidays and events were two separate lists written through two separate
# forms, and nobody could see them together — a principal scheduling sports day
# had to open the holiday list in another tab to notice it fell in the Diwali
# break. They are one read here, sorted by date, with `source` saying which list
# an entry came from so a screen can colour and filter them apart.
#
# Deliberately NOT included: academic terms. A term record carries its dates as
# free text ("Apr 2025 – Sep 2025"), so it cannot be placed on a day without
# guessing what a school meant.
#
# Restored 2026-09-18: this route shipped in 3e74b145 and was dropped when a
# later merge resolved this file to the side that did not have it. Every
# portal's Academic Calendar page calls it; the client's 404 fallback kept the
# page alive on holidays alone, which is why nobody saw the events go missing.
# ---------------------------------------------------------------------------


def _to_event(row: ModuleRecord) -> CalendarEntryOut | None:
    data = row.data or {}
    day = str(data.get("date") or "")[:10]
    if len(day) != 10 or day[4] != "-" or day[7] != "-":
        return None
    end = str(data.get("end_date") or "")[:10]
    venue = str(data.get("venue") or "").strip()
    note = str(data.get("description") or "").strip()
    return CalendarEntryOut(
        id=str(row.id),
        date=day,
        end_date=end if len(end) == 10 and end >= day else day,
        name=str(data.get("title") or data.get("name") or "Untitled"),
        type="Event",
        # The venue is the one thing an event has that a holiday does not, and
        # it is what a reader wants next after the name — so it leads the note.
        description=" · ".join(x for x in (venue, note) if x),
        source="event",
    )


# ---------------------------------------------------------------------------
# Who an event is for (sheet round 11, BUG-163).
#
# An event had no audience: every portal showed every event. The Events form
# now asks which portals get it — students, teachers & staff, parents — and
# keeps the answer on the record as ``audience``, the ticked labels joined by
# ", " ("Students, Parents"), the way the form shows it. An event saved before
# the field existed has none and keeps reaching everyone, as it always did.
# ---------------------------------------------------------------------------

#: The audience groups, by the word each label starts with.
_EVENT_GROUPS = {"student": "student", "teacher": "staff", "staff": "staff", "employee": "staff", "parent": "parent"}
#: Membership roles read in the staff portal: an employee's event is for all of them.
EMPLOYEE_ROLES = ("staff", "teacher", "accountant", "hr", "principal")


def event_audience(data: dict | None) -> set[str] | None:
    """The groups an event is for ("student", "staff", "parent"), or None when
    it names none: an older event, which is for everyone."""
    raw = (data or {}).get("audience")
    if raw is None:
        return None
    parts = raw if isinstance(raw, list) else str(raw).split(",")
    out: set[str] = set()
    for part in parts:
        word = str(part).strip().lower()
        for prefix, group in _EVENT_GROUPS.items():
            if word.startswith(prefix):
                out.add(group)
    return out or None


def viewer_group(principal: Principal) -> str | None:
    """Which audience group a reader is in; None for the principal, who sees
    every event (the Events list is theirs). Decided by role, not by a
    permission: an employee lent office pages still reads the staff calendar."""
    role = principal.role.value if principal.role else ""
    if principal.is_superadmin or role == "principal":
        return None
    if role in ("student", "parent"):
        return role
    return "staff"


def event_reaches(data: dict | None, group: str | None) -> bool:
    if group is None:
        return True
    groups = event_audience(data)
    return groups is None or group in groups


async def announce_event(db: AsyncSession, *, school_id, row: ModuleRecord, author_id) -> None:
    """Ring the bell of the people a new event is for.

    Only an event that names its audience, and only one still to come: an event
    saved without one (from before the Events form asked, or through the bare
    records API) behaves as it always did and rings nobody. Best-effort, like
    the holiday's: notify_users never raises into the save."""
    if row.module != EVENT_MODULE:
        return
    data = row.data or {}
    groups = event_audience(data)
    if not groups:
        return
    day = str(data.get("date") or "")[:10]
    if len(day) == 10 and day < school_now().date().isoformat():
        return
    users: list[str] = []
    for group in sorted(groups):
        for role in (EMPLOYEE_ROLES if group == "staff" else (group,)):
            users += await members_of_school(db, school_id, role=role)
    name = str(data.get("title") or data.get("name") or "").strip() or "School event"
    venue = str(data.get("venue") or "").strip()
    note = str(data.get("description") or "").strip()
    await notify_users(
        db, school_id=school_id, user_ids=list(dict.fromkeys(users)), kind="event",
        title=f"Event: {name}", body=" · ".join(p for p in (day, venue, note) if p)[:280] or None,
        reference_id=row.id, exclude=author_id,
    )


@router.get("/academic-calendar", response_model=list[CalendarEntryOut])
async def academic_calendar(
    principal: Principal = Depends(_read_any),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[CalendarEntryOut]:
    """Holidays and events as one dated list, for every role in the school.

    An event that names its audience is on the calendars of that audience only
    (sheet round 11, BUG-163); holidays are everyone's."""
    rows = list((await db.execute(
        select(ModuleRecord).where(ModuleRecord.module.in_([HOLIDAY_MODULE, EVENT_MODULE]))
    )).scalars())
    group = viewer_group(principal)

    out: list[CalendarEntryOut] = []
    for row in rows:
        if row.module == EVENT_MODULE:
            entry = _to_event(row) if event_reaches(row.data, group) else None
        else:
            holiday = _to_holiday(row)
            # A school function on the holiday list is an event: the school is open.
            entry = (
                CalendarEntryOut(**holiday.model_dump(), source="holiday" if closes_school(holiday.type) else "event")
                if holiday is not None else None
            )
        if entry is not None:
            out.append(entry)

    out.sort(key=lambda e: (e.date, e.name))
    return out


#: Kinds on the holiday list on which the school is open: a function is a day of
#: school, not a closure. "Diwali Function" counted as a holiday (Parent BUG-101).
OPEN_DAY_TYPES = {"school function"}


def closes_school(kind: str | None) -> bool:
    """Whether an entry of this kind on the holiday list closes the school."""
    return (kind or "").strip().lower() not in OPEN_DAY_TYPES


async def holiday_names_by_day(db: AsyncSession) -> dict[date, str]:
    """Every closed day, ranges expanded, with the holiday's name. For a check
    such as "no exam paper on a holiday" that has to say which one."""
    out: dict[date, str] = {}
    for h in (h for h in (_to_holiday(r) for r in await _holiday_rows(db)) if h is not None and closes_school(h.type)):
        start, end = date.fromisoformat(h.date), date.fromisoformat(h.end_date)
        for i in range((end - start).days + 1):
            out.setdefault(start + timedelta(days=i), h.name)
    return out


@router.get("/holidays/days", response_model=list[str])
async def holiday_days(
    _: Principal = Depends(_read_any),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[str]:
    """Every closed day, one ISO date per day — ranges expanded.

    Attendance and any other "is the school open?" question wants days, not
    entries; expanding a vacation here means no caller has to re-implement the
    range walk (and get the inclusive end wrong).
    """
    days: set[str] = set()
    for h in (h for h in (_to_holiday(r) for r in await _holiday_rows(db)) if h is not None and closes_school(h.type)):
        start = date.fromisoformat(h.date)
        end = date.fromisoformat(h.end_date)
        for i in range((end - start).days + 1):
            days.add((start + timedelta(days=i)).isoformat())
    return sorted(days)


@router.post("/holidays", response_model=HolidayOut, status_code=status.HTTP_201_CREATED)
async def create_holiday(
    body: HolidayIn,
    allow_overlap: bool = False,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> HolidayOut:
    _not_in_the_past(body.date)
    end = _validate_range(body.date, body.end_date)
    if not allow_overlap:
        await _assert_no_overlap(db, start=body.date, end=end)
    row = ModuleRecord(
        school_id=active_school_id(principal), module=HOLIDAY_MODULE,
        data=_payload(name=body.name, start=body.date, end=end,
                      kind=body.type, description=body.description),
        created_by=principal.user_id,
    )
    db.add(row)
    await db.flush()
    out = _to_holiday(row)
    assert out is not None  # _payload always writes a valid ISO date
    await announce_holiday(db, school_id=row.school_id, row=row, author_id=principal.user_id)
    await db.commit()
    return out


@router.patch("/holidays/{holiday_id}", response_model=HolidayOut)
async def update_holiday(
    holiday_id: uuid.UUID,
    body: HolidayUpdate,
    allow_overlap: bool = False,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> HolidayOut:
    row = (await db.execute(select(ModuleRecord).where(
        ModuleRecord.id == holiday_id, ModuleRecord.module == HOLIDAY_MODULE,
    ))).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Holiday not found")
    current = _to_holiday(row)
    fields = body.model_dump(exclude_unset=True)
    start = fields.get("date") or (date.fromisoformat(current.date) if current else body.date)
    # Moving a holiday to a new start date follows the add rule; renaming a past
    # one, or leaving its date as it was, does not.
    if fields.get("date") and (current is None or fields["date"].isoformat() != current.date):
        _not_in_the_past(fields["date"])
    # An edit that moves only the start date drags a single-day holiday with it;
    # a range keeps its own end unless one was sent.
    if "end_date" in fields:
        end_in = fields["end_date"]
    elif current and current.end_date != current.date and "date" not in fields:
        end_in = date.fromisoformat(current.end_date)
    else:
        end_in = None
    end = _validate_range(start, end_in)
    if not allow_overlap:
        await _assert_no_overlap(db, start=start, end=end, exclude_id=row.id)
    data = dict(row.data or {})
    data.update(_payload(
        name=fields.get("name") or (current.name if current else ""),
        start=start, end=end,
        kind=fields.get("type", (current.type if current else "")) or "",
        description=fields.get("description", (current.description if current else "")) or "",
    ))
    row.data = data
    out = _to_holiday(row)
    assert out is not None
    await db.commit()
    return out


@router.delete("/holidays/{holiday_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_holiday(
    holiday_id: uuid.UUID,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    row = (await db.execute(select(ModuleRecord).where(
        ModuleRecord.id == holiday_id, ModuleRecord.module == HOLIDAY_MODULE,
    ))).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Holiday not found")
    await db.delete(row)
    await db.commit()
