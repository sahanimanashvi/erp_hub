"""The rules of the hostel flow that need no database (Principal bug sheet round 11).

BUG-134 lays the hostel out in order: hostel, blocks, floors per block, mess, room
types, rooms (block, floor, type), beds, registration, allocation, fees, collection,
dues, transfer and checkout. The parts that were missing or broken are built here. BUG-133: a stay's monthly fee is the room's standard
charge plus the mess charge, shown and kept apart, then added up.

Kept here, apart from the routes, so each rule is tested on its own.
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
from skolar_common.exceptions import ValidationError

CENT = Decimal("0.01")


def money(v: object) -> Decimal:
    return Decimal(str(v or 0)).quantize(CENT, rounding=ROUND_HALF_UP)


def monthly_total(room_fee: object, mess_fee: object) -> Decimal:
    """Room charge + mess charge = the monthly fee. A missing part is nothing (no mess)."""
    return money(money(room_fee) + money(mess_fee))


# --------------------------------------------------------------------------- floors

def floor_choices(floors: int) -> list[str]:
    """A block of ``floors`` floors: the ground floor (G), then 1, 2, ... up to floors - 1.
    A block of 3 floors is G, 1 and 2."""
    n = max(0, int(floors or 0))
    return (["G"] + [str(i) for i in range(1, n)]) if n else []


def floor_level(floor: str) -> int | None:
    """G / Ground / 0 is level 0; a number is itself; anything else has no level."""
    f = (floor or "").strip().lower()
    if f in ("g", "ground", "0"):
        return 0
    return int(f) if f.isdigit() else None


def floor_fits(floor: str | None, floors: int) -> bool:
    lvl = floor_level(floor or "")
    return lvl is not None and 0 <= lvl < int(floors or 0)


# --------------------------------------------------------------------------- charges

def shift_charges(
    *,
    cur_room: object,
    cur_mess: object,
    cur_total: object,
    cur_meal: str | None,
    room_fee: object = None,
    mess_fee: object = None,
    meal_plan: str | None = None,
    meal_given: bool = False,
) -> tuple[Decimal | None, Decimal | None, Decimal, str | None]:
    """The charges of the stay a room transfer starts: (room, mess, monthly total, meal plan).

    Nothing given: the stay carries on as it was, split and all. Otherwise the new room's
    charge and/or a new mess charge replace the old; a stay whose split was never
    recorded (given before the split was kept) needs both, or the other half is unknown."""
    meal = ((meal_plan or "").strip() or None) if meal_given else cur_meal
    if room_fee is None and mess_fee is None and not meal_given:
        room = None if cur_room is None else money(cur_room)
        mess = None if cur_mess is None else money(cur_mess)
        return room, mess, money(cur_total), meal
    split_known = cur_room is not None or cur_mess is not None
    if not split_known and (room_fee is None or mess_fee is None):
        raise ValidationError("This stay's room and mess charges were never recorded apart: give both for the new room.")
    room = money(room_fee) if room_fee is not None else money(cur_room)
    mess = money(mess_fee) if mess_fee is not None else money(cur_mess)
    if meal_given and meal is None:
        mess = money(0)  # no mess on the new stay
    return room, mess, monthly_total(room, mess), meal


# --------------------------------------------------------------------------- registration

REG_STATUSES = ("applied", "allotted", "cancelled", "left")


def registration_view(status: str, housed: bool) -> str:
    """What a registration reads as now: allotted, but its stay ended (checked out, or ended
    with its session), is left."""
    if status == "allotted" and not housed:
        return "left"
    return status


def is_indian_mobile(phone: str) -> bool:
    d = "".join(ch for ch in (phone or "") if ch.isdigit())
    if len(d) == 12 and d.startswith("91"):
        d = d[2:]
    return len(d) == 10 and d[0] in "6789"


# --------------------------------------------------------------------------- room types

def room_type_labels(rows: list[dict]) -> list[str]:
    """The names a room or a registration picks a Hostel Setup room type by, one per
    active type, in the order given.

    A school may set up one name twice, as AC and as Non-AC with its own beds and
    fee (DPS School: Standard AC 4 beds and Standard Non-AC 5 beds). Picked by the
    bare name, both read as one type, so Add a room offered "Standard" twice, both
    described as the first one found (AC), and its beds came from that one (sheet
    Pushkar BUG-168). A name held more than once is therefore told apart by its
    AC / Non-AC, as "Standard (AC)"; a name held once stays as it is, so rooms
    already saved under it keep matching. The website builds the same names
    (portals/principal/lib/hostel-room-types.ts)."""
    types = []
    for d in rows:
        d = d or {}
        name = " ".join(str(d.get("type") or "").split())
        if name and d.get("status") != "Inactive":
            types.append((name, " ".join(str(d.get("ac") or "").split())))
    counts: dict[str, int] = {}
    for name, _ in types:
        counts[name.lower()] = counts.get(name.lower(), 0) + 1
    return [f"{name} ({ac})" if ac and counts[name.lower()] > 1 else name for name, ac in types]
