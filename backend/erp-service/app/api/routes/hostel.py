"""The hostel: rooms and beds, who is in them, who has gone out, complaints, and the mess.

Rooms and beds: a room has a number of beds; a student is allocated to one bed at a
time (from a date, with a meal plan and a monthly fee); leaving ends the allocation,
and moving rooms ends one and starts the next on the same day. A room for boys or
girls takes only boys or girls; a room under maintenance takes no one new. A stay
belongs to the session its first day falls in, and ends by itself with that session
(its last day the session's last day, to_date the day after, as a check-out's) once the session is over and the next one has begun (Principal BUG-132,
skolar_common.hostel_stays; swept lazily at the start of the calls below).

Gate passes are the hostel's in / out register: an outing (back the same day) or leave
(going home), requested for a window, approved or refused by the warden, then marked
out at the gate and in on return. A pass still out after its return time is overdue;
one returned after it was late.

Complaints: what is wrong, where, how urgent, who is on it, how it was put right.

Mess: the weekly menu, and for a day the menu and the headcount: residents that day,
less those on leave or out on a pass across the day.
"""

from __future__ import annotations

import re
from datetime import date as date_cls
from datetime import datetime, time, timezone
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field, field_validator, model_validator
from skolar_common import numbering
from skolar_common.audit import record_audit
from skolar_common.exceptions import ConflictError, NotFoundError, ValidationError
from skolar_common.hostel_stays import closed_sessions_of, end_stays_of_closed_sessions, ended_recently, session_closed_on
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.hostel_flow import floor_choices, floor_fits, is_indian_mobile, monthly_total, registration_view, room_type_labels, shift_charges

router = APIRouter(prefix="/api/erp/hostel", tags=["hostel"])

_view = require(Permission.ERP_READ)
_edit = require(Permission.STUDENT_WRITE)

MEALS = ("breakfast", "lunch", "snacks", "dinner")
# Days and meal times are the school's, in India.
IST = ZoneInfo("Asia/Kolkata")


def _f(v: Any) -> float:
    return round(float(v or 0), 2)


def _iso(v: Any) -> str | None:
    return v.isoformat() if v else None


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def _sweep(db: AsyncSession, principal: Principal) -> list[dict]:
    """End the stays whose session is over and the next has begun (BUG-132), before
    anything reads who is in which bed. Idempotent; one tiny read when nothing is due."""
    return await end_stays_of_closed_sessions(db, principal.school_id)


# --------------------------------------------------------------------------- rooms

class RoomIn(BaseModel):
    block: str = Field(min_length=1, max_length=80)
    room_no: str = Field(min_length=1, max_length=20)
    floor: str | None = Field(default=None, max_length=20)
    room_type: str | None = Field(default=None, max_length=80)
    beds: int = Field(default=2, ge=1, le=40)
    for_gender: str = Field(default="any", pattern=r"^(any|boys|girls)$")
    status: str = Field(default="active", pattern=r"^(active|maintenance|closed)$")
    notes: str | None = Field(default=None, max_length=500)


_ROOM_COLS = "id::text, block, room_no, floor, room_type, beds, for_gender, status, notes"

_ROOM_NO = re.compile(r"[A-Za-z0-9][A-Za-z0-9 /\-]{0,19}")
# A floor is a number (-5 to 200) or a named level: G, LG, UG, B, B1, Ground, Basement.
_FLOOR = re.compile(r"-?[0-9]{1,3}|G|LG|UG|B[0-9]?|GROUND|BASEMENT", re.I)


def check_room(body: RoomIn, *, stored: Any = None, room_types: list[str] | None = None,
               blocks: list[str] | None = None, floors: dict[str, int] | None = None) -> None:
    """Block, room number, floor and room type are real values (Principal
    BUG-260, BUG-261). On an edit, each is checked when it changes.
    ``room_types``: the active types set up in Hostel Setup; ``blocks``: its
    active blocks (None or empty: any block name); ``floors``: the number of
    floors Hostel Setup gives a block (lower-cased name), whose rooms are on one
    of them (sheet round 11, BUG-134 step 3)."""

    def moved(k: str) -> bool:
        new = " ".join(str(getattr(body, k) or "").split()).lower()
        return stored is None or new != " ".join(str(getattr(stored, k, None) or "").split()).lower()

    if moved("block") and not re.search(r"[A-Za-z0-9]", body.block or ""):
        raise ValidationError("Give the block its name, like Boys Block A.")
    if moved("room_no") and not _ROOM_NO.fullmatch((body.room_no or "").strip()):
        raise ValidationError("A room number is letters and digits, like 101 or A-12.")
    floor = (body.floor or "").strip()
    if moved("floor") and floor and not (_FLOOR.fullmatch(floor) and (not floor.lstrip("-").isdigit() or -5 <= int(floor) <= 200)):
        raise ValidationError("A floor is a number, like 0 or 2, or G for ground.")
    # The room type is picked from Hostel Setup, never typed (BUG-260): a type
    # Setup does not hold is refused even while Setup holds none, and once it
    # holds some a room needs one. A room left alone keeps what it has.
    rtype = " ".join((body.room_type or "").split())
    types = room_types or []
    if moved("room_type"):
        if rtype and rtype.lower() not in {t.lower() for t in types}:
            if types:
                raise ValidationError(f"“{rtype}” is not a room type in Hostel Setup. Pick one of: {', '.join(types)}.")
            raise ValidationError("Hostel Setup has no room types yet. Add the room types there, then pick one here.")
        if not rtype and types:
            raise ValidationError(f"Choose the room type, one of: {', '.join(types)}.")
    # Blocks likewise come from Hostel Setup once it lists them.
    if moved("block") and blocks and " ".join((body.block or "").split()).lower() not in {b.lower() for b in blocks}:
        raise ValidationError(f"“{body.block.strip()}” is not a block in Hostel Setup. Pick one of: {', '.join(blocks)}.")
    # A block whose floors are set up has its rooms on one of them.
    n = (floors or {}).get(" ".join((body.block or "").split()).lower())
    if n and (moved("floor") or moved("block")) and not floor_fits(floor, n):
        raise ValidationError(f"{body.block.strip()} has {n} floor{'s' if n != 1 else ''}: pick one of {', '.join(floor_choices(n))}.")


async def _blocks(db: AsyncSession) -> list[str]:
    """The blocks Hostel Setup holds, active ones only."""
    rows = (await db.execute(text("SELECT data FROM module_records WHERE module = 'hostel-block'"))).all()
    out = []
    for (d,) in rows:
        d = d or {}
        name = " ".join(str(d.get("name") or "").split())
        if name and d.get("status") != "Inactive":
            out.append(name)
    return out


async def _room_types(db: AsyncSession) -> list[str]:
    """The room types Hostel Setup holds, active ones only, by the names the
    website offers them under: a name set up as both AC and Non-AC is two types,
    "Standard (AC)" and "Standard (Non-AC)" (sheet Pushkar BUG-168)."""
    rows = (await db.execute(text("SELECT data FROM module_records WHERE module = 'hostel-room-type' ORDER BY created_at DESC"))).all()
    return room_type_labels([d for (d,) in rows])


async def _block_floors(db: AsyncSession) -> dict[str, int]:
    """The number of floors Hostel Setup gives each active block (sheet round 11,
    BUG-134 step 3), by lower-cased block name. A block saved without floors is left out."""
    rows = (await db.execute(text("SELECT data FROM module_records WHERE module = 'hostel-block'"))).all()
    out: dict[str, int] = {}
    for (d,) in rows:
        d = d or {}
        name = " ".join(str(d.get("name") or "").split()).lower()
        try:
            n = int(d.get("floors") or 0)
        except (TypeError, ValueError):
            n = 0
        if name and n > 0 and d.get("status") != "Inactive":
            out[name] = n
    return out


async def _meal_plans(db: AsyncSession) -> list[str]:
    """The meal plans Hostel Setup holds, active ones only."""
    rows = (await db.execute(text("SELECT data FROM module_records WHERE module = 'hostel-meal'"))).all()
    return [n for n in (" ".join(str((d or {}).get("name") or "").split()) for (d,) in rows
                        if (d or {}).get("status") != "Inactive") if n]


async def _residents(db: AsyncSession) -> list[Any]:
    return (await db.execute(text(
        "SELECT a.id::text AS id, a.room_id::text AS room_id, a.bed_no, a.student_id::text AS student_id, a.from_date, a.meal_plan, "
        "a.monthly_fee, a.room_fee, a.mess_fee, s.first_name, s.last_name, s.admission_no, s.gender, r.block, r.room_no, "
        "(SELECT c.name FROM sections sec JOIN classes c ON c.id = sec.class_id WHERE sec.id = s.section_id) AS class_name "
        "FROM hostel_allocations a JOIN students s ON s.id = a.student_id JOIN hostel_rooms r ON r.id = a.room_id "
        "WHERE a.status = 'active' ORDER BY r.block, r.room_no, a.bed_no"
    ))).all()


def _resident_out(a: Any) -> dict:
    return {"allocation_id": a.id, "student_id": a.student_id, "name": f"{a.first_name} {a.last_name or ''}".strip(),
            "admission_no": a.admission_no, "class_name": a.class_name, "gender": a.gender, "from_date": _iso(a.from_date),
            "meal_plan": a.meal_plan, "monthly_fee": _f(a.monthly_fee), "room_id": a.room_id, "bed_no": a.bed_no,
            "block": a.block, "room_no": a.room_no,
            # The monthly fee's two parts (BUG-133); None on a stay given before they were kept apart.
            "room_fee": None if a.room_fee is None else _f(a.room_fee), "mess_fee": None if a.mess_fee is None else _f(a.mess_fee)}


@router.get("/rooms")
async def list_rooms(principal: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    closed = await closed_sessions_of(db, principal.school_id) if principal.school_id else []
    await end_stays_of_closed_sessions(db, principal.school_id, closed=closed)
    rooms = (await db.execute(text(f"SELECT {_ROOM_COLS} FROM hostel_rooms ORDER BY block, room_no"))).all()
    by_room: dict[str, dict[int, dict]] = {}
    for a in await _residents(db):
        by_room.setdefault(a.room_id, {})[a.bed_no] = _resident_out(a)
    out = []
    for r in rooms:
        occ = by_room.get(r.id, {})
        out.append({"id": r.id, "block": r.block, "room_no": r.room_no, "floor": r.floor, "room_type": r.room_type, "beds": r.beds,
                    "for_gender": r.for_gender, "status": r.status, "notes": r.notes,
                    "bed_list": [{"bed_no": b, "resident": occ.get(b)} for b in range(1, r.beds + 1)],
                    "occupied": len(occ), "free": max(0, r.beds - len(occ)) if r.status == "active" else 0})
    blocks: dict[str, dict] = {}
    for x in out:
        b = blocks.setdefault(x["block"], {"block": x["block"], "rooms": 0, "beds": 0, "occupied": 0, "free": 0})
        b["rooms"] += 1
        b["beds"] += x["beds"]
        b["occupied"] += x["occupied"]
        b["free"] += x["free"]
    return {"rooms": out, "blocks": list(blocks.values()),
            "totals": {k: sum(b[k] for b in blocks.values()) for k in ("rooms", "beds", "occupied", "free")},
            # Stays ended with their session lately (BUG-132), for the page to say whose beds that freed.
            "ended_by_session": await ended_recently(db, principal.school_id, closed)}


@router.post("/rooms", status_code=status.HTTP_201_CREATED)
async def create_room(body: RoomIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    check_room(body, room_types=await _room_types(db), blocks=await _blocks(db), floors=await _block_floors(db))
    if (await db.execute(text("SELECT 1 FROM hostel_rooms WHERE lower(block) = lower(:b) AND lower(room_no) = lower(:r)"),
                         {"b": body.block.strip(), "r": body.room_no.strip()})).first():
        raise ConflictError(f"Room {body.room_no} already exists in {body.block}")
    r = (await db.execute(text(
        "INSERT INTO hostel_rooms (school_id, block, room_no, floor, room_type, beds, for_gender, status, notes) "
        f"VALUES (:s, :b, :r, :f, :t, :n, :g, :st, :notes) RETURNING {_ROOM_COLS}"
    ), {"s": active_school_id(principal), "b": body.block.strip(), "r": body.room_no.strip(), "f": (body.floor or "").strip() or None,
        "t": (body.room_type or "").strip() or None, "n": body.beds, "g": body.for_gender, "st": body.status,
        "notes": (body.notes or "").strip() or None})).one()
    return {"id": r.id}


@router.put("/rooms/{room_id}")
async def update_room(room_id: str, body: RoomIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    await _sweep(db, principal)
    stored = (await db.execute(text(f"SELECT {_ROOM_COLS} FROM hostel_rooms WHERE id = CAST(:id AS uuid)"), {"id": room_id})).first()
    if stored is None:
        raise NotFoundError("Room not found")
    check_room(body, stored=stored, room_types=await _room_types(db), blocks=await _blocks(db), floors=await _block_floors(db))
    top = (await db.execute(text(
        "SELECT COALESCE(MAX(bed_no),0) FROM hostel_allocations WHERE room_id = CAST(:r AS uuid) AND status = 'active'"), {"r": room_id})).scalar_one()
    if body.beds < int(top):
        raise ValidationError(f"Bed {top} is occupied; move that student before reducing the beds to {body.beds}")
    if (await db.execute(text("SELECT 1 FROM hostel_rooms WHERE lower(block) = lower(:b) AND lower(room_no) = lower(:r) AND id <> CAST(:id AS uuid)"),
                         {"b": body.block.strip(), "r": body.room_no.strip(), "id": room_id})).first():
        raise ConflictError(f"Room {body.room_no} already exists in {body.block}")
    res = await db.execute(text(
        "UPDATE hostel_rooms SET block = :b, room_no = :r, floor = :f, room_type = :t, beds = :n, for_gender = :g, status = :st, notes = :notes, "
        "updated_at = now() WHERE id = CAST(:id AS uuid)"
    ), {"b": body.block.strip(), "r": body.room_no.strip(), "f": (body.floor or "").strip() or None, "t": (body.room_type or "").strip() or None,
        "n": body.beds, "g": body.for_gender, "st": body.status, "notes": (body.notes or "").strip() or None, "id": room_id})
    if not res.rowcount:
        raise NotFoundError("Room not found")
    return {"id": room_id}


@router.delete("/rooms/{room_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_room(room_id: str, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> None:
    """Remove a room added by mistake (Principal BUG-262). A room someone sleeps
    in, or slept in, stays: its residents' history points at it, so it is
    closed instead."""
    await _sweep(db, principal)
    if (await db.execute(text("SELECT 1 FROM hostel_rooms WHERE id = CAST(:id AS uuid)"), {"id": room_id})).first() is None:
        raise NotFoundError("Room not found")
    active, ever = (await db.execute(text(
        "SELECT count(*) FILTER (WHERE status = 'active'), count(*) FROM hostel_allocations WHERE room_id = CAST(:id AS uuid)"
    ), {"id": room_id})).one()
    if active:
        raise ConflictError(f"{active} student(s) sleep in this room. Move or check them out before removing it.")
    if ever:
        raise ConflictError("This room has past residents on record, so it is kept. Set its status to Closed instead.")
    await db.execute(text("DELETE FROM hostel_rooms WHERE id = CAST(:id AS uuid)"), {"id": room_id})


# --------------------------------------------------------------------------- allocations

class AllocateIn(BaseModel):
    student_id: str
    room_id: str
    bed_no: int | None = Field(default=None, ge=1, le=40)
    from_date: date_cls | None = None
    meal_plan: str | None = Field(default=None, max_length=80)
    monthly_fee: Decimal = Field(default=Decimal(0), ge=0, le=Decimal("1000000"))
    # The monthly fee's parts (sheet round 11, BUG-133): the room's standard charge and
    # the mess charge. Given, the monthly fee is their sum, worked out here.
    room_fee: Decimal | None = Field(default=None, ge=0, le=Decimal("1000000"))
    mess_fee: Decimal | None = Field(default=None, ge=0, le=Decimal("1000000"))

    @model_validator(mode="after")
    def _room_plus_mess(self) -> "AllocateIn":
        if self.room_fee is None and self.mess_fee is None:
            return self
        total = monthly_total(self.room_fee, self.mess_fee)
        if "monthly_fee" in self.model_fields_set and Decimal(str(self.monthly_fee)).quantize(Decimal("0.01")) != total:
            raise ValueError(f"The monthly fee is the room charge plus the mess charge: {total}, not {self.monthly_fee}.")
        self.monthly_fee = total
        return self


class EndIn(BaseModel):
    to_date: date_cls | None = None
    reason: str = Field(min_length=2, max_length=200)


class ShiftIn(BaseModel):
    room_id: str
    bed_no: int | None = Field(default=None, ge=1, le=40)
    on_date: date_cls | None = None
    # A room transfer may change the charges (sheet round 11, BUG-134 step 13): the new
    # room's charge, the mess charge, the meal plan ("" for no mess). Left out: as before.
    room_fee: Decimal | None = Field(default=None, ge=0, le=Decimal("1000000"))
    mess_fee: Decimal | None = Field(default=None, ge=0, le=Decimal("1000000"))
    meal_plan: str | None = Field(default=None, max_length=80)


async def _place(db: AsyncSession, school_id: str, student_id: str, room_id: str, bed_no: int | None, from_date: date_cls,
                 meal_plan: str | None, fee: Decimal, by: str | None) -> dict:
    room = (await db.execute(text(f"SELECT {_ROOM_COLS} FROM hostel_rooms WHERE id = CAST(:r AS uuid)"), {"r": room_id})).first()
    if room is None:
        raise NotFoundError("Room not found")
    if room.status != "active":
        raise ValidationError(f"Room {room.room_no} is {room.status}")
    st = (await db.execute(text("SELECT first_name, last_name, gender, status FROM students WHERE id = CAST(:s AS uuid)"), {"s": student_id})).first()
    if st is None or st.status != "active":
        raise ValidationError("Not an active student")
    g = (st.gender or "").strip().lower()
    if room.for_gender == "boys" and g.startswith("f") or room.for_gender == "girls" and g.startswith("m"):
        raise ValidationError(f"Room {room.room_no} is for {room.for_gender}")
    taken = {int(r[0]) for r in (await db.execute(text(
        "SELECT bed_no FROM hostel_allocations WHERE room_id = CAST(:r AS uuid) AND status = 'active'"), {"r": room_id})).all()}
    if bed_no is None:
        bed_no = next((b for b in range(1, room.beds + 1) if b not in taken), None)
        if bed_no is None:
            raise ValidationError(f"Room {room.room_no} is full")
    elif bed_no > room.beds:
        raise ValidationError(f"Room {room.room_no} has {room.beds} beds")
    elif bed_no in taken:
        raise ValidationError(f"Bed {bed_no} in room {room.room_no} is taken")
    aid = (await db.execute(text(
        "INSERT INTO hostel_allocations (school_id, student_id, room_id, bed_no, from_date, meal_plan, monthly_fee, created_by) "
        "VALUES (:s, CAST(:st AS uuid), CAST(:r AS uuid), :b, :f, :m, :fee, :by) RETURNING id::text"
    ), {"s": school_id, "st": student_id, "r": room_id, "b": bed_no, "f": from_date, "m": (meal_plan or "").strip() or None,
        "fee": fee, "by": by})).scalar_one()
    return {"allocation_id": aid, "room_no": room.room_no, "block": room.block, "bed_no": bed_no,
            "name": f"{st.first_name} {st.last_name or ''}".strip()}


async def _after_place(db: AsyncSession, allocation_id: str, student_id: str, room_fee: Decimal | None, mess_fee: Decimal | None) -> None:
    """Keep the stay's room and mess charges apart (BUG-133), and mark the student's hostel
    registration allotted to this stay (BUG-134 steps 8-9)."""
    if room_fee is not None or mess_fee is not None:
        await db.execute(text("UPDATE hostel_allocations SET room_fee = :rf, mess_fee = :mf WHERE id = CAST(:id AS uuid)"),
                         {"rf": room_fee if room_fee is not None else Decimal(0), "mf": mess_fee if mess_fee is not None else Decimal(0),
                          "id": allocation_id})
    await db.execute(text(
        "UPDATE hostel_registrations SET status = 'allotted', allocation_id = CAST(:a AS uuid), updated_at = now() "
        "WHERE student_id = CAST(:s AS uuid) AND status IN ('applied','allotted')"), {"a": allocation_id, "s": student_id})


@router.post("/allocations", status_code=status.HTTP_201_CREATED)
async def allocate(body: AllocateIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    sid = active_school_id(principal)
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"hostel:{sid}"})
    closed = await closed_sessions_of(db, sid)
    await end_stays_of_closed_sessions(db, sid, closed=closed)
    from_date = body.from_date or date_cls.today()
    # A stay in a session that is over (and the next begun) would end the moment it is given.
    gone = session_closed_on(from_date, closed)
    if gone is not None:
        raise ValidationError(f"The {gone.name} session is over and the next one has begun, so its stays have ended. "
                              "Give the bed in a session that has not ended.")
    if (await db.execute(text("SELECT 1 FROM hostel_allocations WHERE student_id = CAST(:s AS uuid) AND status = 'active'"), {"s": body.student_id})).first():
        raise ConflictError("This student already has a bed; shift them instead")
    out = await _place(db, sid, body.student_id, body.room_id, body.bed_no, from_date, body.meal_plan, body.monthly_fee, principal.user_id)
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="hostel.allocate", entity_type="student",
                       entity_id=body.student_id, summary=f"{out['name']} given bed {out['bed_no']}, {out['block']} room {out['room_no']}")

    await _after_place(db, out["allocation_id"], body.student_id, body.room_fee, body.mess_fee)
    return out


@router.post("/allocations/{allocation_id}/end")
async def vacate(allocation_id: str, body: EndIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    await _sweep(db, principal)
    a = (await db.execute(text(
        "SELECT id::text, student_id::text AS sid, from_date, status FROM hostel_allocations WHERE id = CAST(:id AS uuid)"), {"id": allocation_id})).first()
    if a is None or a.status != "active":
        raise NotFoundError("No current allocation with that id")
    to = body.to_date or date_cls.today()
    if to < a.from_date:
        raise ValidationError("The leaving date is before the allocation began")
    await db.execute(text(
        "UPDATE hostel_allocations SET status = 'ended', to_date = :t, ended_reason = :r, updated_at = now() WHERE id = CAST(:id AS uuid)"
    ), {"t": to, "r": body.reason.strip(), "id": allocation_id})
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="hostel.vacate",
                       entity_type="student", entity_id=a.sid, summary=f"Left the hostel on {to}: {body.reason.strip()}")

    # Checkout closes the student's hostel registration (BUG-134 step 13).
    await db.execute(text(
        "UPDATE hostel_registrations SET status = 'left', closed_reason = :r, updated_at = now() "
        "WHERE student_id = CAST(:s AS uuid) AND status = 'allotted'"), {"r": body.reason.strip()[:200], "s": a.sid})
    return {"ended": allocation_id, "to_date": to.isoformat()}


@router.post("/allocations/{allocation_id}/shift")
async def shift(allocation_id: str, body: ShiftIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    sid = active_school_id(principal)
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"hostel:{sid}"})
    await _sweep(db, principal)
    a = (await db.execute(text(
        "SELECT id::text, student_id::text AS sid, room_id::text AS room_id, bed_no, from_date, meal_plan, monthly_fee, status "
        "FROM hostel_allocations WHERE id = CAST(:id AS uuid)"), {"id": allocation_id})).first()
    if a is None or a.status != "active":
        raise NotFoundError("No current allocation with that id")
    if a.room_id == body.room_id and (body.bed_no is None or body.bed_no == a.bed_no):
        raise ValidationError("That is the bed they are in")
    on = body.on_date or date_cls.today()
    if on < a.from_date:
        raise ValidationError("The move is before the current allocation began")
    # The new room's charges (BUG-134 step 13): as sent, else the stay's own, split and all.
    split = (await db.execute(text("SELECT room_fee, mess_fee FROM hostel_allocations WHERE id = CAST(:id AS uuid)"), {"id": allocation_id})).one()
    room_fee, mess_fee, fee, meal = shift_charges(
        cur_room=split.room_fee, cur_mess=split.mess_fee, cur_total=a.monthly_fee, cur_meal=a.meal_plan,
        room_fee=body.room_fee, mess_fee=body.mess_fee, meal_plan=body.meal_plan, meal_given="meal_plan" in body.model_fields_set)
    await db.execute(text(
        "UPDATE hostel_allocations SET status = 'ended', to_date = :t, ended_reason = 'Moved room', updated_at = now() WHERE id = CAST(:id AS uuid)"
    ), {"t": on, "id": allocation_id})
    out = await _place(db, sid, a.sid, body.room_id, body.bed_no, on, meal, fee, principal.user_id)
    await _after_place(db, out["allocation_id"], a.sid, room_fee, mess_fee)
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="hostel.shift", entity_type="student",
                       entity_id=a.sid, summary=f"{out['name']} moved to bed {out['bed_no']}, {out['block']} room {out['room_no']} on {on}")
    return out


@router.get("/residents")
async def residents(principal: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    await _sweep(db, principal)
    return [_resident_out(a) for a in await _residents(db)]


# --------------------------------------------------------------------------- gate passes

class PassIn(BaseModel):
    student_id: str
    kind: str = Field(default="outing", pattern=r"^(outing|leave)$")
    reason: str = Field(min_length=2, max_length=300)
    going_to: str | None = Field(default=None, max_length=200)
    escort_name: str | None = Field(default=None, max_length=120)
    escort_relation: str | None = Field(default=None, max_length=40)
    escort_phone: str | None = Field(default=None, max_length=20)
    leave_from: datetime
    return_by: datetime

    @field_validator("leave_from", "return_by")
    @classmethod
    def _school_time(cls, v: datetime) -> datetime:
        # A time typed without a zone is the school's (India), not UTC.
        return v.replace(tzinfo=IST) if v.tzinfo is None else v


class DecideIn(BaseModel):
    approve: bool
    reason: str | None = Field(default=None, max_length=300)


_PASS_COLS = ("p.id::text AS id, p.student_id::text AS student_id, p.pass_no, p.kind, p.reason, p.going_to, p.escort_name, p.escort_relation, "
              "p.escort_phone, p.leave_from, p.return_by, p.status, p.decided_at, p.refusal_reason, p.out_at, p.in_at, "
              "s.first_name, s.last_name, s.admission_no, r.block, r.room_no")
_PASS_FROM = ("hostel_passes p JOIN students s ON s.id = p.student_id "
              "LEFT JOIN hostel_allocations a ON a.student_id = p.student_id AND a.status = 'active' LEFT JOIN hostel_rooms r ON r.id = a.room_id")


def _pass_out(p: Any) -> dict:
    now = _now()
    overdue = p.status == "out" and p.return_by < now
    late = p.status == "returned" and p.in_at is not None and p.in_at > p.return_by
    return {"id": p.id, "student_id": p.student_id, "pass_no": p.pass_no, "kind": p.kind, "reason": p.reason, "going_to": p.going_to,
            "escort_name": p.escort_name, "escort_relation": p.escort_relation, "escort_phone": p.escort_phone,
            "leave_from": _iso(p.leave_from), "return_by": _iso(p.return_by), "status": p.status, "decided_at": _iso(p.decided_at),
            "refusal_reason": p.refusal_reason, "out_at": _iso(p.out_at), "in_at": _iso(p.in_at), "overdue": overdue, "late": late,
            "name": f"{p.first_name} {p.last_name or ''}".strip(), "admission_no": p.admission_no,
            "room": f"{p.block} {p.room_no}" if p.block else None}


async def _pass(db: AsyncSession, pid: str) -> Any:
    p = (await db.execute(text(f"SELECT {_PASS_COLS} FROM {_PASS_FROM} WHERE p.id = CAST(:id AS uuid)"), {"id": pid})).first()
    if p is None:
        raise NotFoundError("Pass not found")
    return p


@router.get("/passes")
async def list_passes(
    view: str = Query(default="open", pattern=r"^(open|requested|out|today|history|all)$"),
    kind: str | None = Query(default=None, pattern=r"^(outing|leave)$"),
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    await _sweep(db, principal)
    where, p = ["TRUE"], {}
    if view == "open":
        where.append("p.status IN ('requested','approved','out')")
    elif view in ("requested", "out"):
        where.append("p.status = :st")
        p["st"] = view
    elif view == "today":
        where.append("(p.out_at::date = CURRENT_DATE OR p.in_at::date = CURRENT_DATE OR (p.status = 'approved' AND p.leave_from::date = CURRENT_DATE))")
    elif view == "history":
        where.append("p.status IN ('returned','refused','cancelled')")
    if kind:
        where.append("p.kind = :k")
        p["k"] = kind
    rows = (await db.execute(text(f"SELECT {_PASS_COLS} FROM {_PASS_FROM} WHERE {' AND '.join(where)} ORDER BY p.leave_from DESC LIMIT 500"), p)).all()
    counts = (await db.execute(text(
        "SELECT COUNT(*) FILTER (WHERE status = 'requested') AS req, COUNT(*) FILTER (WHERE status = 'out') AS out_n, "
        "COUNT(*) FILTER (WHERE status = 'out' AND return_by < now()) AS overdue, "
        "COUNT(*) FILTER (WHERE status = 'out' AND kind = 'leave') AS on_leave FROM hostel_passes"))).one()
    return {"items": [_pass_out(r) for r in rows],
            "counts": {"requested": int(counts.req), "out": int(counts.out_n), "overdue": int(counts.overdue), "on_leave": int(counts.on_leave)}}


@router.post("/passes", status_code=status.HTTP_201_CREATED)
async def request_pass(body: PassIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    sid = active_school_id(principal)
    await _sweep(db, principal)
    if not (await db.execute(text("SELECT 1 FROM hostel_allocations WHERE student_id = CAST(:s AS uuid) AND status = 'active'"), {"s": body.student_id})).first():
        raise ValidationError("This student does not live in the hostel")
    if body.return_by <= body.leave_from:
        raise ValidationError("The return time is before the leaving time")
    if body.kind == "outing" and body.return_by.astimezone(IST).date() != body.leave_from.astimezone(IST).date():
        raise ValidationError("An outing comes back the same day; make it leave to stay out overnight")
    if body.kind == "leave" and not (body.escort_name or "").strip():
        raise ValidationError("Leave home needs the name of who is taking the student")
    clash = (await db.execute(text(
        "SELECT pass_no FROM hostel_passes WHERE student_id = CAST(:s AS uuid) AND status IN ('requested','approved','out') "
        "AND leave_from < :b AND return_by > :a"), {"s": body.student_id, "a": body.leave_from, "b": body.return_by})).first()
    if clash:
        raise ConflictError(f"Pass {clash.pass_no} already covers that time")
    no = await numbering.allocate(db, school_id=sid, doc_type="gate_pass")
    pid = (await db.execute(text(
        "INSERT INTO hostel_passes (school_id, student_id, pass_no, kind, reason, going_to, escort_name, escort_relation, escort_phone, "
        "leave_from, return_by, created_by) VALUES (:sch, CAST(:s AS uuid), :no, :k, :r, :g, :en, :er, :ep, :a, :b, :by) RETURNING id::text"
    ), {"sch": sid, "s": body.student_id, "no": no, "k": body.kind, "r": body.reason.strip(), "g": (body.going_to or "").strip() or None,
        "en": (body.escort_name or "").strip() or None, "er": (body.escort_relation or "").strip() or None,
        "ep": (body.escort_phone or "").strip() or None, "a": body.leave_from, "b": body.return_by, "by": principal.user_id})).scalar_one()
    return _pass_out(await _pass(db, pid))


async def _move(db: AsyncSession, pid: str, frm: tuple[str, ...], sets: str, params: dict, why: str) -> dict:
    p = await _pass(db, pid)
    if p.status not in frm:
        raise ValidationError(why.format(status=p.status))
    await db.execute(text(f"UPDATE hostel_passes SET {sets}, updated_at = now() WHERE id = CAST(:id AS uuid)"), {**params, "id": pid})
    return _pass_out(await _pass(db, pid))


@router.post("/passes/{pass_id}/decide")
async def decide_pass(pass_id: str, body: DecideIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    if not body.approve and not (body.reason or "").strip():
        raise ValidationError("Say why it is refused")
    return await _move(db, pass_id, ("requested",), "status = :st, decided_by = :by, decided_at = now(), refusal_reason = :r",
                       {"st": "approved" if body.approve else "refused", "by": principal.user_id, "r": (body.reason or "").strip() or None},
                       "This pass is {status}")


@router.post("/passes/{pass_id}/out")
async def mark_out(pass_id: str, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    return await _move(db, pass_id, ("approved",), "status = 'out', out_at = now()", {}, "Only an approved pass can go out (this one is {status})")


@router.post("/passes/{pass_id}/in")
async def mark_in(pass_id: str, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    return await _move(db, pass_id, ("out",), "status = 'returned', in_at = now()", {}, "This pass is {status}, not out")


@router.post("/passes/{pass_id}/cancel")
async def cancel_pass(pass_id: str, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    return await _move(db, pass_id, ("requested", "approved"), "status = 'cancelled'", {}, "A pass that is {status} cannot be cancelled")


# --------------------------------------------------------------------------- complaints

class ComplaintIn(BaseModel):
    room_id: str | None = None
    student_id: str | None = None
    category: str = Field(default="maintenance", pattern=r"^(maintenance|electrical|plumbing|furniture|cleanliness|food|security|discipline|other)$")
    description: str = Field(min_length=3, max_length=2000)
    priority: str = Field(default="normal", pattern=r"^(low|normal|high|urgent)$")
    assigned_to: str | None = Field(default=None, max_length=120)


class ComplaintPatch(BaseModel):
    status: str | None = Field(default=None, pattern=r"^(open|in_progress|resolved|closed)$")
    priority: str | None = Field(default=None, pattern=r"^(low|normal|high|urgent)$")
    assigned_to: str | None = Field(default=None, max_length=120)
    resolution: str | None = Field(default=None, max_length=2000)


_C_COLS = ("c.id::text AS id, c.category, c.description, c.priority, c.status, c.assigned_to, c.resolution, c.raised_on, c.resolved_on, "
           "c.room_id::text AS room_id, r.block, r.room_no, c.student_id::text AS student_id, s.first_name, s.last_name")


def _c_out(c: Any) -> dict:
    return {"id": c.id, "category": c.category, "description": c.description, "priority": c.priority, "status": c.status,
            "assigned_to": c.assigned_to, "resolution": c.resolution, "raised_on": _iso(c.raised_on), "resolved_on": _iso(c.resolved_on),
            "room_id": c.room_id, "room": f"{c.block} {c.room_no}" if c.block else None, "student_id": c.student_id,
            "student": f"{c.first_name} {c.last_name or ''}".strip() if c.first_name else None,
            "days_open": ((c.resolved_on or date_cls.today()) - c.raised_on).days}


@router.get("/complaints")
async def list_complaints(
    view: str = Query(default="open", pattern=r"^(open|resolved|all)$"),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    w = {"open": "c.status IN ('open','in_progress')", "resolved": "c.status IN ('resolved','closed')", "all": "TRUE"}[view]
    rows = (await db.execute(text(
        f"SELECT {_C_COLS} FROM hostel_complaints c LEFT JOIN hostel_rooms r ON r.id = c.room_id LEFT JOIN students s ON s.id = c.student_id "
        f"WHERE {w} ORDER BY CASE c.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, c.raised_on LIMIT 500"))).all()
    return [_c_out(r) for r in rows]


@router.post("/complaints", status_code=status.HTTP_201_CREATED)
async def raise_complaint(body: ComplaintIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    if not body.room_id and not body.student_id and body.category not in ("food", "security", "other", "cleanliness"):
        raise ValidationError("Say which room it is in")
    cid = (await db.execute(text(
        "INSERT INTO hostel_complaints (school_id, room_id, student_id, category, description, priority, assigned_to, created_by) "
        "VALUES (:s, CAST(:r AS uuid), CAST(:st AS uuid), :c, :d, :p, :a, :by) RETURNING id::text"
    ), {"s": active_school_id(principal), "r": body.room_id, "st": body.student_id, "c": body.category, "d": body.description.strip(),
        "p": body.priority, "a": (body.assigned_to or "").strip() or None, "by": principal.user_id})).scalar_one()
    return {"id": cid}


@router.patch("/complaints/{complaint_id}")
async def update_complaint(complaint_id: str, body: ComplaintPatch, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    vals = body.model_dump(exclude_unset=True)
    if vals.get("status") in ("resolved", "closed") and not (vals.get("resolution") or "").strip():
        cur = (await db.execute(text("SELECT resolution FROM hostel_complaints WHERE id = CAST(:id AS uuid)"), {"id": complaint_id})).scalar_one_or_none()
        if not cur:
            raise ValidationError("Say how it was put right")
    if not vals:
        raise ValidationError("Nothing to change")
    sets = [f"{k} = :{k}" for k in vals]
    if "status" in vals:
        sets.append("resolved_on = CASE WHEN CAST(:new_status AS text) IN ('resolved','closed') THEN COALESCE(resolved_on, CURRENT_DATE) ELSE NULL END")
    res = await db.execute(text(f"UPDATE hostel_complaints SET {', '.join(sets)}, updated_at = now() WHERE id = CAST(:id AS uuid)"),
                           {**vals, "id": complaint_id, "new_status": vals.get("status")})
    if not res.rowcount:
        raise NotFoundError("Complaint not found")
    return {"id": complaint_id}


# --------------------------------------------------------------------------- mess

class MenuIn(BaseModel):
    entries: list[dict] = Field(max_length=28)


@router.get("/menu")
async def get_menu(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    rows = (await db.execute(text("SELECT weekday, meal, items FROM hostel_menu ORDER BY weekday"))).all()
    return [{"weekday": r.weekday, "meal": r.meal, "items": r.items} for r in rows]


@router.put("/menu")
async def save_menu(body: MenuIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    sid = active_school_id(principal)
    for e in body.entries:
        wd, meal, items = e.get("weekday"), e.get("meal"), str(e.get("items") or "").strip()[:500]
        if not isinstance(wd, int) or not 0 <= wd <= 6 or meal not in MEALS:
            raise ValidationError("Each entry needs a weekday (0 = Monday) and a meal")
        await db.execute(text(
            "INSERT INTO hostel_menu (school_id, weekday, meal, items) VALUES (:s, :w, :m, :i) "
            "ON CONFLICT (school_id, weekday, meal) DO UPDATE SET items = EXCLUDED.items, updated_at = now()"
        ), {"s": sid, "w": wd, "m": meal, "i": items})
    return await get_menu(principal, db)


@router.get("/mess")
async def mess_day(
    on: date_cls | None = None,
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """The day's menu and how many to cook for: residents that day, less those away on a
    pass that covers the whole day (leave) or the meal time (an outing)."""
    await _sweep(db, principal)
    d = on or date_cls.today()
    residents = int((await db.execute(text(
        "SELECT COUNT(*) FROM hostel_allocations WHERE from_date <= :d AND (to_date IS NULL OR to_date > :d) "
        "AND (status = 'active' OR to_date IS NOT NULL)"), {"d": d})).scalar_one())
    start = datetime.combine(d, time(0, 0), tzinfo=IST)
    end = datetime.combine(d, time(23, 59), tzinfo=IST)
    away = (await db.execute(text(
        "SELECT kind, leave_from, return_by FROM hostel_passes WHERE status IN ('approved','out') AND leave_from < :e AND return_by > :s"
    ), {"s": start, "e": end})).all()
    meal_hour = {"breakfast": 8, "lunch": 13, "snacks": 17, "dinner": 20}
    counts = {}
    for meal, hr in meal_hour.items():
        at = datetime.combine(d, time(hr, 0), tzinfo=IST)
        gone = sum(1 for a in away if a.leave_from <= at < a.return_by)
        counts[meal] = {"expected": max(0, residents - gone), "away": gone}
    menu = {r.meal: r.items for r in (await db.execute(text("SELECT meal, items FROM hostel_menu WHERE weekday = :w"), {"w": d.weekday()})).all()}
    return {"date": d.isoformat(), "weekday": d.weekday(), "residents": residents, "on_leave": sum(1 for a in away if a.kind == "leave"),
            "meals": [{"meal": m, "items": menu.get(m, ""), **counts[m]} for m in MEALS]}


@router.get("/summary")
async def summary(principal: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    await _sweep(db, principal)
    r = (await db.execute(text(
        "SELECT (SELECT COUNT(*) FROM hostel_rooms WHERE status = 'active') AS rooms, "
        "(SELECT COALESCE(SUM(beds),0) FROM hostel_rooms WHERE status = 'active') AS beds, "
        "(SELECT COUNT(*) FROM hostel_allocations WHERE status = 'active') AS residents, "
        "(SELECT COUNT(*) FROM hostel_passes WHERE status = 'out') AS out_now, "
        "(SELECT COUNT(*) FROM hostel_passes WHERE status = 'out' AND return_by < now()) AS overdue, "
        "(SELECT COUNT(*) FROM hostel_passes WHERE status = 'requested') AS requests, "
        "(SELECT COUNT(*) FROM hostel_complaints WHERE status IN ('open','in_progress')) AS complaints"))).one()
    return {k: int(getattr(r, k)) for k in ("rooms", "beds", "residents", "out_now", "overdue", "requests", "complaints")}


# --------------------------------------------------------------------------- registrations
# Student hostel registration (sheet round 11, BUG-134 step 8): a student asks for a
# place for a session, with the room type and meal plan wanted. Giving them a bed
# (step 9) marks it allotted; checking out (step 13) closes it.

class RegistrationIn(BaseModel):
    student_id: str
    academic_year_id: str | None = None
    wanted_from: date_cls | None = None
    room_type: str | None = Field(default=None, max_length=80)
    meal_plan: str | None = Field(default=None, max_length=80)
    guardian_name: str | None = Field(default=None, max_length=120)
    guardian_phone: str | None = Field(default=None, max_length=20)
    notes: str | None = Field(default=None, max_length=1000)


class RegistrationCancelIn(BaseModel):
    reason: str = Field(min_length=2, max_length=200)


_REG_COLS = ("g.id::text AS id, g.student_id::text AS student_id, g.academic_year_id::text AS academic_year_id, y.name AS session, "
             "g.applied_on, g.wanted_from, g.room_type, g.meal_plan, g.guardian_name, g.guardian_phone, g.notes, g.status, "
             "g.closed_reason, s.first_name, s.last_name, s.admission_no, s.gender, "
             "(SELECT c.name FROM sections sec JOIN classes c ON c.id = sec.class_id WHERE sec.id = s.section_id) AS class_name, "
             "a.id::text AS allocation_id, r.block, r.room_no, a.bed_no, a.monthly_fee, a.room_fee, a.mess_fee")
_REG_FROM = ("hostel_registrations g JOIN students s ON s.id = g.student_id LEFT JOIN academic_years y ON y.id = g.academic_year_id "
             "LEFT JOIN hostel_allocations a ON a.student_id = g.student_id AND a.status = 'active' "
             "LEFT JOIN hostel_rooms r ON r.id = a.room_id")


def _reg_out(g: Any) -> dict:
    housed = g.allocation_id is not None
    return {"id": g.id, "student_id": g.student_id, "name": f"{g.first_name} {g.last_name or ''}".strip(), "admission_no": g.admission_no,
            "class_name": g.class_name, "gender": g.gender, "academic_year_id": g.academic_year_id, "session": g.session,
            "applied_on": _iso(g.applied_on), "wanted_from": _iso(g.wanted_from), "room_type": g.room_type, "meal_plan": g.meal_plan,
            "guardian_name": g.guardian_name, "guardian_phone": g.guardian_phone, "notes": g.notes,
            "status": registration_view(g.status, housed), "closed_reason": g.closed_reason,
            "bed": {"allocation_id": g.allocation_id, "block": g.block, "room_no": g.room_no, "bed_no": g.bed_no,
                    "monthly_fee": _f(g.monthly_fee), "room_fee": None if g.room_fee is None else _f(g.room_fee),
                    "mess_fee": None if g.mess_fee is None else _f(g.mess_fee)} if housed else None}


@router.get("/registrations")
async def list_registrations(
    view: str = Query(default="open", pattern=r"^(open|applied|allotted|closed|all)$"),
    _: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    rows = [_reg_out(g) for g in (await db.execute(text(
        f"SELECT {_REG_COLS} FROM {_REG_FROM} ORDER BY g.applied_on DESC, s.first_name LIMIT 1000"))).all()]
    counts = {k: sum(1 for r in rows if r["status"] == k) for k in ("applied", "allotted", "cancelled", "left")}
    pick = {"open": ("applied", "allotted"), "applied": ("applied",), "allotted": ("allotted",),
            "closed": ("cancelled", "left"), "all": ("applied", "allotted", "cancelled", "left")}[view]
    return {"items": [r for r in rows if r["status"] in pick], "counts": counts}


@router.get("/registrations/candidates")
async def registration_candidates(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    """Students whose admission form said Hostel Required: Yes, with no open registration
    and no bed: the ones still to be registered."""
    rows = (await db.execute(text(
        "SELECT s.id::text AS id, s.first_name, s.last_name, s.admission_no, s.gender, s.academic_year_id::text AS academic_year_id, "
        "(SELECT c.name FROM sections sec JOIN classes c ON c.id = sec.class_id WHERE sec.id = s.section_id) AS class_name, "
        "s.profile->>'guardianName' AS guardian_name, COALESCE(s.profile->>'guardianPhone', s.profile->>'phone') AS guardian_phone "
        "FROM students s WHERE s.status = 'active' AND lower(COALESCE(s.profile->>'hostelRequired', '')) = 'yes' "
        "AND NOT EXISTS (SELECT 1 FROM hostel_allocations a WHERE a.student_id = s.id AND a.status = 'active') "
        "AND NOT EXISTS (SELECT 1 FROM hostel_registrations g WHERE g.student_id = s.id AND g.status IN ('applied','allotted')) "
        "ORDER BY s.first_name LIMIT 500"))).all()
    return [{"student_id": r.id, "name": f"{r.first_name} {r.last_name or ''}".strip(), "admission_no": r.admission_no, "gender": r.gender,
             "class_name": r.class_name, "academic_year_id": r.academic_year_id, "guardian_name": r.guardian_name,
             "guardian_phone": r.guardian_phone} for r in rows]


@router.post("/registrations", status_code=status.HTTP_201_CREATED)
async def register(body: RegistrationIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    sid = active_school_id(principal)
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"hostel-reg:{sid}"})
    st = (await db.execute(text("SELECT first_name, last_name, status FROM students WHERE id = CAST(:s AS uuid)"), {"s": body.student_id})).first()
    if st is None or st.status != "active":
        raise ValidationError("Not an active student")
    name = f"{st.first_name} {st.last_name or ''}".strip()
    if (await db.execute(text("SELECT 1 FROM hostel_allocations WHERE student_id = CAST(:s AS uuid) AND status = 'active'"), {"s": body.student_id})).first():
        raise ConflictError(f"{name} already has a bed in the hostel")
    if (await db.execute(text("SELECT 1 FROM hostel_registrations WHERE student_id = CAST(:s AS uuid) AND status IN ('applied','allotted')"),
                         {"s": body.student_id})).first():
        raise ConflictError(f"{name} is already registered for the hostel")
    year = None
    if body.academic_year_id:
        year = (await db.execute(text("SELECT name, start_date, end_date FROM academic_years WHERE id = CAST(:y AS uuid)"),
                                 {"y": body.academic_year_id})).first()
        if year is None:
            raise ValidationError("That session is not one of the school's")
        if body.wanted_from and ((year.start_date and body.wanted_from < year.start_date) or (year.end_date and body.wanted_from > year.end_date)):
            raise ValidationError(f"The start date must fall inside the {year.name} session.")
    rtype = " ".join((body.room_type or "").split())
    if rtype:
        types = await _room_types(db)
        if rtype.lower() not in {t.lower() for t in types}:
            raise ValidationError(f"“{rtype}” is not a room type in Hostel Setup.")
    meal = " ".join((body.meal_plan or "").split())
    if meal:
        if meal.lower() not in {m.lower() for m in await _meal_plans(db)}:
            raise ValidationError(f"“{meal}” is not a meal plan in Hostel Setup.")
    phone = (body.guardian_phone or "").strip()
    if phone and not is_indian_mobile(phone):
        raise ValidationError("Enter a valid 10-digit mobile number for the guardian.")
    gid = (await db.execute(text(
        "INSERT INTO hostel_registrations (school_id, student_id, academic_year_id, wanted_from, room_type, meal_plan, guardian_name, "
        "guardian_phone, notes, created_by) VALUES (:sch, CAST(:s AS uuid), CAST(:y AS uuid), :w, :t, :m, :gn, :gp, :n, :by) RETURNING id::text"
    ), {"sch": sid, "s": body.student_id, "y": body.academic_year_id or None, "w": body.wanted_from, "t": rtype or None, "m": meal or None,
        "gn": (body.guardian_name or "").strip() or None, "gp": phone or None, "n": (body.notes or "").strip() or None,
        "by": principal.user_id})).scalar_one()
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="hostel.register", entity_type="student",
                       entity_id=body.student_id, summary=f"{name} registered for the hostel" + (f" ({year.name})" if year else ""))
    g = (await db.execute(text(f"SELECT {_REG_COLS} FROM {_REG_FROM} WHERE g.id = CAST(:id AS uuid)"), {"id": gid})).one()
    return _reg_out(g)


@router.post("/registrations/{registration_id}/cancel")
async def cancel_registration(registration_id: str, body: RegistrationCancelIn, principal: Principal = Depends(_edit),
                              db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    g = (await db.execute(text("SELECT status, student_id::text AS sid FROM hostel_registrations WHERE id = CAST(:id AS uuid)"),
                          {"id": registration_id})).first()
    if g is None:
        raise NotFoundError("Registration not found")
    if g.status != "applied":
        raise ValidationError("Only a registration still waiting for a bed can be cancelled; check the student out instead")
    await db.execute(text("UPDATE hostel_registrations SET status = 'cancelled', closed_reason = :r, updated_at = now() WHERE id = CAST(:id AS uuid)"),
                     {"r": body.reason.strip(), "id": registration_id})
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="hostel.register_cancel",
                       entity_type="student", entity_id=g.sid, summary=f"Hostel registration cancelled: {body.reason.strip()}")
    return {"id": registration_id, "status": "cancelled"}
