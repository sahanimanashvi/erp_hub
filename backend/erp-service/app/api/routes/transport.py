"""Transport — bus routes (principal-managed), per-student assignment, and live
vehicle tracking.

Tracking is three reads over one append-only `transport_pings` table: the
principal's fleet view, a student's own bus, and a parent's per-child Bus
Tracker. Every one of them derives `status` from the newest ping's age rather
than storing it, so a bus that stops reporting goes quiet on its own instead of
sitting there claiming to be "moving" for ever.

A route that names a GPS tracker (gps_device_id) is also fed from the GPS provider: each
tracking read pulls the bus's newest position and appends it as a ping, so the
reads above work unchanged. See _sync_gps and app/services/gps/ (Traccar or
Fleettrack, by GPS_PROVIDER).
"""

from __future__ import annotations

import math
import uuid

from fastapi import APIRouter, Depends, status
from skolar_common import numbering
from skolar_common.exceptions import AppError, ConflictError, NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import delete, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.serialize import orm_to_dict as _ser
from app.record_rules import norm_code
from app.services import gps
from app.school_hours import fmt as fmt_clock, school_hours
from app.transport_rules import check_boarding_stop, check_route, drop_time_warnings, require_boarding_stop, usable_seats
from app.models import ModuleRecord, Student, TransportAssignment, TransportPing, TransportRoute
from app.schemas import (
    MessageOut,
    TransportDriverRename,
    ChildBusTracking,
    ChildTransportOut,
    RouteTracking,
    TransportPingIn,
    TransportPingOut,
    TransportAssignCreate,
    TransportAssignmentOut,
    TransportRouteCreate,
    TransportRouteOut,
    TransportRouteUpdate,
    TransportStop,
)

router = APIRouter(prefix="/api/erp/transport", tags=["transport"])

_manage = require(Permission.ERP_MANAGE)
_read = require(Permission.ERP_READ)


def _as_uuid(value, field: str) -> uuid.UUID:
    """Reject a malformed id here rather than letting Postgres raise
    `invalid input syntax for type uuid` and turn a bad request into a 500."""
    try:
        return uuid.UUID(str(value))
    except (AttributeError, TypeError, ValueError):
        raise AppError(f"{field} is not a valid id") from None


# ---- routes ---------------------------------------------------------------
# A vehicle has one driver and one bus; running it on two routes at the same time
# is a scheduling mistake, not a choice, so the API refuses it rather than leaving
# two screens quietly disagreeing about where the bus is.
async def _assert_no_double_booking(
    db: AsyncSession, *, vehicle_no: str | None, driver_name: str | None, exclude_id=None,
) -> None:
    for field, value, label in (
        (TransportRoute.vehicle_no, vehicle_no, "Vehicle"),
        (TransportRoute.driver_name, driver_name, "Driver"),
    ):
        needle = (value or "").strip()
        if not needle:
            continue
        stmt = select(TransportRoute).where(
            func.lower(func.trim(field)) == needle.lower(),
            TransportRoute.is_active.is_(True),
        )
        if exclude_id is not None:
            stmt = stmt.where(TransportRoute.id != exclude_id)
        clash = (await db.execute(stmt.limit(1))).scalar_one_or_none()
        if clash is not None:
            raise ConflictError(
                f"{label} “{needle}” is already assigned to the active route “{clash.name}”.",
                details={"conflict": label.lower(), "route_id": str(clash.id), "route_name": clash.name},
            )


def _clean_device_id(value: str | None) -> str | None:
    return (value or "").strip() or None


def _stops_keeping_pins(stored: list | None, incoming: list[TransportStop]) -> list[dict]:
    """The stops as sent, but a stop keeps the map position it already had.

    Where a stop is on the map is set in one place — the GPS step, or Tracking's
    "Save stop locations" — and none of the screens that edit a route's stop
    *list* show it. So a page that read the list, let a clerk reorder it and
    wrote it back sent every stop with no coordinates, and the route's pins were
    gone: silently, with nothing on screen to say so, and bus-near alerts and
    "stops away" dead for that route until somebody noticed (TRN-058).

    A stop that does not mention lat/lng therefore keeps the ones it had. A
    caller that does mention them still sets them, null included — that is how a
    pin is moved or cleared from the map it was placed on. Matched by name, the
    way the setup wizard already matches them.
    """
    was: dict[str, dict] = {}
    for s in stored or []:
        if isinstance(s, dict) and s.get("name") is not None:
            was.setdefault(str(s["name"]), s)
    out: list[dict] = []
    for stop in incoming:
        data = stop.model_dump()
        before = was.get(str(data.get("name")), {})
        # The drop-off time (BUG-353) the same way: the Tracking map and the
        # installed Android app write the stop list without knowing about it.
        for axis in ("lat", "lng", "drop_time"):
            if axis not in stop.model_fields_set and before.get(axis) is not None:
                data[axis] = before[axis]
        # A stop nobody gave a drop-off time is stored as it always was, without the key.
        if data.get("drop_time") is None and "drop_time" not in stop.model_fields_set:
            data.pop("drop_time", None)
        out.append(data)
    return out


async def _drop_warnings(db: AsyncSession, stops: list | None) -> list[str]:
    """Drop-off times not after the school day ends (BUG-353). Said, not refused."""
    if not any(isinstance(s, dict) and s.get("drop_time") for s in stops or []):
        return []
    hours = await school_hours(db)
    return drop_time_warnings(stops, hours.end, fmt_clock(hours.end), default_day=hours.source == "default")


async def _assert_device_free(db: AsyncSession, device_id: str | None, exclude_id=None) -> None:
    """One tracker, one route: two routes on one device would both claim its bus."""
    if not device_id:
        return
    stmt = select(TransportRoute).where(TransportRoute.gps_device_id == device_id)
    if exclude_id is not None:
        stmt = stmt.where(TransportRoute.id != exclude_id)
    clash = (await db.execute(stmt.limit(1))).scalar_one_or_none()
    if clash is not None:
        raise ConflictError(
            f"GPS device “{device_id}” is already linked to the route “{clash.name}”.",
            details={"conflict": "gps_device_id", "route_id": str(clash.id), "route_name": clash.name},
        )


@router.post("/routes", response_model=TransportRouteOut, status_code=status.HTTP_201_CREATED)
async def create_route(
    body: TransportRouteCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> TransportRouteOut:
    data = body.model_dump()
    data["stops"] = _stops_keeping_pins(None, body.stops)
    check_route(data)
    await _assert_vehicle_on_file(db, data.get("vehicle_no"))
    data["gps_device_id"] = _clean_device_id(data.get("gps_device_id"))
    await _assert_device_free(db, data["gps_device_id"])
    if data.get("is_active", True):
        await _assert_no_double_booking(
            db, vehicle_no=data.get("vehicle_no"), driver_name=data.get("driver_name"),
        )
    warnings = await _drop_warnings(db, data.get("stops"))
    row = TransportRoute(school_id=active_school_id(principal), **data)
    db.add(row)
    await db.flush()
    out = TransportRouteOut.model_validate({**_ser(row), "warnings": warnings})
    await db.commit()
    return out


@router.get("/routes", response_model=list[TransportRouteOut])
async def list_routes(
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[TransportRouteOut]:
    rows = list((await db.execute(select(TransportRoute).order_by(TransportRoute.name))).scalars())
    return [TransportRouteOut.model_validate(_ser(r)) for r in rows]


@router.post("/drivers/rename", response_model=MessageOut)
async def rename_driver(
    body: TransportDriverRename,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MessageOut:
    """Carry a driver's new name to the routes that hold it as text (TRN-037).

    A rename on Manage Driver alone left the route on a name no driver has, and the
    route's edit form dropped the driver because the text matched nothing in its picker.
    """
    old, new = body.old_name.strip().lower(), body.new_name.strip()
    routes = 0
    for route in (await db.execute(select(TransportRoute))).scalars():
        if (route.driver_name or "").strip().lower() == old:
            route.driver_name = new
            routes += 1
    await db.commit()
    return MessageOut(message=f"Renamed on {routes} routes.")


@router.patch("/routes/{route_id}", response_model=TransportRouteOut)
async def update_route(
    # UUID, not str: a malformed id reached Postgres as `invalid input syntax for
    # type uuid` and came back a 500 instead of a 422.
    route_id: uuid.UUID,
    body: TransportRouteUpdate,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> TransportRouteOut:
    row = (await db.execute(select(TransportRoute).where(TransportRoute.id == route_id))).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Route not found")
    # exclude_unset, not exclude_none: a field the caller deliberately sent as
    # null (clearing the driver, say) must be applied, and one they left out
    # must not be.
    fields = body.model_dump(exclude_unset=True)
    # Same rule one level down, for a stop's map position: see _stops_keeping_pins.
    if "stops" in fields:
        fields["stops"] = _stops_keeping_pins(row.stops, body.stops or [])
    # Checked on what the edit changes (app/transport_rules.py).
    check_route(fields, stored=row)
    if "vehicle_no" in fields and norm_code(fields["vehicle_no"]) != norm_code(row.vehicle_no):
        await _assert_vehicle_on_file(db, fields["vehicle_no"])
    if "gps_device_id" in fields:
        fields["gps_device_id"] = _clean_device_id(fields["gps_device_id"])
        await _assert_device_free(db, fields["gps_device_id"], exclude_id=row.id)
    # Only what this edit actually changes is re-checked. Re-validating the
    # fields the caller left alone made a route that already clashed (data that
    # predates the check, or two rows seeded straight into the table)
    # permanently uneditable: you could not even correct its fare, because the
    # save was refused over a driver you were not touching. Reactivating a
    # parked route does check both, since that is the moment its bus and driver
    # go back on the road.
    reactivating = fields.get("is_active") is True and not row.is_active
    if fields.get("is_active", row.is_active):
        changed_vehicle = "vehicle_no" in fields and fields["vehicle_no"] != row.vehicle_no
        changed_driver = "driver_name" in fields and fields["driver_name"] != row.driver_name
        await _assert_no_double_booking(
            db,
            vehicle_no=fields.get("vehicle_no", row.vehicle_no) if (changed_vehicle or reactivating) else None,
            driver_name=fields.get("driver_name", row.driver_name) if (changed_driver or reactivating) else None,
            exclude_id=row.id,
        )
    warnings = await _drop_warnings(db, fields["stops"]) if "stops" in fields else []
    for k, v in fields.items():
        setattr(row, k, v)
    out = TransportRouteOut.model_validate({**_ser(row), "warnings": warnings})
    await db.commit()
    return out


@router.delete("/routes/{route_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_route(
    route_id: uuid.UUID,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    await db.execute(delete(TransportAssignment).where(TransportAssignment.route_id == route_id))
    await db.execute(delete(TransportRoute).where(TransportRoute.id == route_id))
    await db.commit()


# ---- assignments ----------------------------------------------------------
# Master data for vehicles lives in the generic record store (the "Manage Vehicle
# Details" screen), keyed to a route by its registration number. Seat capacity is
# the vehicle's property, not the route's, so it is read from there rather than
# duplicated onto transport_routes where the two could drift apart.
VEHICLE_MODULE = "transport-vehicle"


async def _vehicle_data(db: AsyncSession, vehicle_no: str | None) -> dict | None:
    """The vehicle record running this route (matched however its number is
    spaced), or None."""
    needle = norm_code(vehicle_no)
    if not needle:
        return None
    for r in (await db.execute(select(ModuleRecord).where(ModuleRecord.module == VEHICLE_MODULE))).scalars():
        if norm_code((r.data or {}).get("number")) == needle:
            return r.data or {}
    return None


async def _assert_vehicle_on_file(db: AsyncSession, vehicle_no: str | None) -> None:
    """A route runs a bus the school has on Manage Vehicle (BUG-253): a typed
    number that matches no vehicle record is refused."""
    if not str(vehicle_no or "").strip():
        return
    if await _vehicle_data(db, vehicle_no) is None:
        raise ValidationError(f"{vehicle_no} is not a vehicle on Manage Vehicle. Add the bus there first, then pick it here.")


def _present(v) -> str | None:
    """A stored value, or None for blank and the "N/A" the forms store for empty."""
    s = str(v or "").strip()
    return None if not s or s.upper() == "N/A" else s


async def _vehicle_seats(db: AsyncSession, vehicle_no: str | None) -> int | None:
    """Seats on the vehicle running this route, or None when unknown."""
    needle = norm_code(vehicle_no)
    if not needle:
        return None
    rows = (await db.execute(
        select(ModuleRecord).where(ModuleRecord.module == VEHICLE_MODULE)
    )).scalars()
    for r in rows:
        data = r.data or {}
        # Matched however the number is spaced, as the vehicle screens compare it.
        if norm_code(data.get("number")) != needle:
            continue
        # A capacity that is not a real count (BUG-257) caps nothing.
        return usable_seats(data.get("seats"))
    return None


# Stop fees set on Fees > Manage Transport Fee (route + stoppage + amount).
STOP_FEE_MODULE = "fee-transport-fee"


async def _stop_fee(db: AsyncSession, route: TransportRoute, stop_name: str | None) -> tuple[int, str] | None:
    """The fee set for this route's stop, as (amount, fee type), if there is one.

    An enabled row for the route and stop wins; one for the current session over
    one with no session named.
    """
    stop = (stop_name or "").strip().lower()
    if not stop:
        return None
    current = (await db.execute(text(
        "SELECT name FROM academic_years ORDER BY is_current DESC, start_date DESC NULLS LAST LIMIT 1"
    ))).scalar()
    best: tuple[int, tuple[int, str]] | None = None
    for r in (await db.execute(select(ModuleRecord).where(ModuleRecord.module == STOP_FEE_MODULE))).scalars():
        d = r.data or {}
        if d.get("enabled") is False:
            continue
        same_route = str(d.get("routeId") or "") == str(route.id) or (
            not d.get("routeId") and str(d.get("route") or "").strip().lower() == (route.name or "").strip().lower())
        if not same_route or str(d.get("stoppage") or "").strip().lower() != stop:
            continue
        session = str(d.get("session") or "")
        if session and current and session != current:
            continue
        try:
            amount = int(float(d.get("amount") or 0))
        except (TypeError, ValueError):
            continue
        if amount <= 0:
            continue
        rank = 0 if session else 1
        if best is None or rank < best[0]:
            best = (rank, (amount, str(d.get("feeType") or "Transport fee")))
    return best[1] if best else None


#: A transport bill is due this many days after it is raised (Parent BUG-048).
TRANSPORT_DUE_DAYS = 15


def transport_title(route_name: str, stop_name: str | None) -> tuple[str, str]:
    """(title, base) of a transport bill. "Transport fee: Route b (stop: g)" reads
    on a parent's Fees page; "Transport — b / g" did not (Parent BUG-054)."""
    base = f"Transport fee: Route {route_name}"
    return (f"{base} (stop: {stop_name.strip()})" if stop_name and stop_name.strip() else base), base


async def _raise_transport_fee(
    db: AsyncSession, *, school_id: str, route: TransportRoute, student_id, issued_by,
    stop_name: str | None = None,
) -> None:
    """Bill the student's transport, once, when a seat is assigned.

    This is the one transport billing path. The price is the fee set for the
    student's stop on Manage Transport Fee when there is one, else the route's
    fare. ``invoices`` is the payment service's table — read the same way
    elsewhere in this service — and the write is scoped to the caller's school by
    RLS. Moving the student to another stop on the same route does not re-bill:
    any open transport invoice for the route counts.
    """
    priced = await _stop_fee(db, route, stop_name)
    fare = priced[0] if priced else int(route.fare or 0)
    if fare <= 0:
        return
    title, base = transport_title(route.name, stop_name if priced else None)
    old_base = f"Transport — {route.name}"  # how bills were titled before
    student = (await db.execute(
        select(Student).where(Student.id == student_id).limit(1)
    )).scalar_one_or_none()
    if student is None:
        return
    esc = lambda v: v.replace("%", r"\%").replace("_", r"\_")  # noqa: E731
    already = (await db.execute(text(
        "SELECT 1 FROM invoices WHERE student_id = :s AND status <> 'cancelled' AND "
        "(title = :t OR title LIKE :p OR title = :ot OR title LIKE :op) LIMIT 1"
    ), {"s": str(student_id), "t": base, "p": esc(base) + " (stop: %",
        "ot": old_base, "op": esc(old_base) + " / %"})).first()
    if already:
        return
    # Whoever pays: the child's guardian if they have a login, else the student's.
    recipient = (await db.execute(text(
        "SELECT g.user_id FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id "
        "WHERE sg.student_id = :s AND g.user_id IS NOT NULL LIMIT 1"
    ), {"s": str(student_id)})).scalar()
    recipient = recipient or student.user_id or issued_by
    if recipient is None:
        return
    # A number, an issue date and a due date, as every other bill has: the
    # transport invoice printed "—" for all three (Parent BUG-048).
    today = date.today()
    invoice_no = await numbering.allocate(db, school_id=str(school_id), doc_type="invoice")
    await db.execute(text(
        "INSERT INTO invoices (school_id, recipient_user_id, student_id, student_name, title, amount, status, issued_by, "
        "invoice_no, issued_on, due_date) "
        "VALUES (:school, :rcpt, :sid, :sname, :title, :amt, 'pending', :by, :no, :issued, :due)"
    ), {
        "school": str(school_id), "rcpt": str(recipient), "sid": str(student_id),
        "sname": f"{student.first_name} {student.last_name or ''}".strip(),
        "title": title, "amt": fare, "by": str(issued_by) if issued_by else None,
        "no": invoice_no, "issued": today, "due": today + timedelta(days=TRANSPORT_DUE_DAYS),
    })


@router.post("/assignments", response_model=TransportAssignmentOut, status_code=status.HTTP_201_CREATED)
async def assign_student(
    body: TransportAssignCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> TransportAssignmentOut:
    student_id = _as_uuid(body.student_id, "student_id")
    route = (await db.execute(
        select(TransportRoute).where(TransportRoute.id == _as_uuid(body.route_id, "route_id")).limit(1)
    )).scalar_one_or_none()
    if route is None:
        raise NotFoundError("Route not found")
    # Every child boards at one of the route's stops (BUG-256): a blank stop, or
    # a route with no stops to board at, is refused.
    stop_name = require_boarding_stop(route.stops, body.stop_name)
    # The way back: one of the route's stops, matched the same way; blank or the
    # boarding stop itself is stored as blank ("where they board").
    drop_stop_name = check_boarding_stop(route.stops, body.drop_stop_name)
    if drop_stop_name == stop_name:
        drop_stop_name = None

    # A bus cannot carry more children than it has seats. Counted excluding this
    # student so moving someone already on the route is never blocked by
    # themselves.
    seats = await _vehicle_seats(db, route.vehicle_no)
    if seats is not None:
        taken = int((await db.execute(
            select(func.count()).select_from(TransportAssignment).where(
                TransportAssignment.route_id == route.id,
                TransportAssignment.student_id != student_id,
            )
        )).scalar() or 0)
        if taken >= seats:
            raise ConflictError(
                f"“{route.name}” is full — vehicle {route.vehicle_no} seats {seats} "
                f"and {taken} student(s) are already assigned.",
                details={"capacity": seats, "assigned": taken, "route_id": str(route.id)},
            )

    # One active assignment per student — replace any existing one.
    await db.execute(delete(TransportAssignment).where(TransportAssignment.student_id == student_id))
    row = TransportAssignment(
        school_id=active_school_id(principal),
        student_id=student_id, route_id=route.id, stop_name=stop_name, drop_stop_name=drop_stop_name,
    )
    db.add(row)
    await db.flush()
    out = TransportAssignmentOut.model_validate(_ser(row))
    await _raise_transport_fee(
        db, school_id=active_school_id(principal), route=route,
        student_id=student_id, issued_by=principal.user_id, stop_name=stop_name,
    )
    await db.commit()
    return out


@router.get("/assignments", response_model=list[dict])
async def list_assignments(
    # UUID, not str: a malformed value reached Postgres as `invalid input
    # syntax for type uuid` and surfaced as a 500 rather than a 422.
    route_id: uuid.UUID | None = None,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """Assignments joined with student name (for the manage screen)."""
    sql = (
        "SELECT a.id, a.student_id::text, a.route_id::text, a.stop_name, a.drop_stop_name, "
        "s.first_name, s.last_name, s.admission_no "
        "FROM transport_assignments a JOIN students s ON s.id = a.student_id"
    )
    params: dict = {}
    if route_id:
        sql += " WHERE a.route_id = :rid"
        params["rid"] = route_id
    rows = (await db.execute(text(sql + " ORDER BY s.first_name"), params)).all()
    return [{
        "id": str(r.id), "student_id": r.student_id, "route_id": r.route_id, "stop_name": r.stop_name,
        "drop_stop_name": r.drop_stop_name,
        "student_name": f"{r.first_name} {r.last_name or ''}".strip(), "admission_no": r.admission_no,
    } for r in rows]


@router.delete("/assignments/{student_id}", status_code=status.HTTP_204_NO_CONTENT)
async def unassign_student(
    student_id: uuid.UUID,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    await db.execute(delete(TransportAssignment).where(TransportAssignment.student_id == student_id))
    await db.commit()


# ---- parent view ----------------------------------------------------------
@router.get("/mine", response_model=list[ChildTransportOut])
async def my_transport(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[ChildTransportOut]:
    """The caller's children and their assigned route (if any)."""
    if principal.user_id is None:
        return []
    children = (await db.execute(text(
        "SELECT DISTINCT s.id::text AS sid, s.first_name, s.last_name FROM students s "
        "JOIN student_guardians sg ON sg.student_id = s.id "
        "JOIN guardians g ON g.id = sg.guardian_id WHERE g.user_id = :u"
    ), {"u": str(principal.user_id)})).all()
    out: list[ChildTransportOut] = []
    for c in children:
        assign = (await db.execute(
            select(TransportAssignment).where(TransportAssignment.student_id == c.sid)
        )).scalar_one_or_none()
        route = None
        stop = None
        drop = None
        vehicle: dict = {}
        if assign is not None:
            stop = assign.stop_name
            drop = assign.drop_stop_name
            r = (await db.execute(select(TransportRoute).where(TransportRoute.id == assign.route_id))).scalar_one_or_none()
            if r is not None:
                route = TransportRouteOut.model_validate(_ser(r))
                vehicle = await _vehicle_data(db, r.vehicle_no) or {}
        out.append(ChildTransportOut(
            student_id=c.sid, student_name=f"{c.first_name} {c.last_name or ''}".strip(),
            route=route, stop_name=stop, drop_stop_name=drop,
            attendant_name=_present(vehicle.get("attendantName")),
            attendant_phone=_present(vehicle.get("attendantPhone")),
        ))
    return out


# ---- tracking -------------------------------------------------------------
# A vehicle silent for longer than this is treated as offline rather than parked:
# a stale position on a map is worse than an honest "no signal".
_OFFLINE_AFTER_MINS = 10
# Below this the bus is standing still — at a stop, in traffic, or parked.
_MOVING_ABOVE_KMPH = 3.0


def _status(ping: TransportPing | None, now: datetime) -> tuple[str, int | None]:
    """Derived, never stored. Returns (status, minutes since the last ping)."""
    if ping is None:
        return "no_signal", None
    mins = int((now - ping.recorded_at).total_seconds() // 60)
    if mins >= _OFFLINE_AFTER_MINS:
        return "offline", mins
    speed = float(ping.speed_kmph or 0)
    return ("moving" if speed > _MOVING_ABOVE_KMPH else "idle"), mins


def _ping_out(p: TransportPing | None) -> TransportPingOut | None:
    if p is None:
        return None
    return TransportPingOut(
        lat=float(p.lat), lng=float(p.lng),
        speed_kmph=float(p.speed_kmph) if p.speed_kmph is not None else None,
        heading_deg=p.heading_deg, last_stop=p.last_stop, occupancy=p.occupancy,
        recorded_at=p.recorded_at,
    )


async def _latest_pings(db: AsyncSession, route_ids: list) -> dict:
    """Newest ping per route, in one pass — not one query per bus."""
    if not route_ids:
        return {}
    newest = (
        select(TransportPing.route_id, func.max(TransportPing.recorded_at).label("t"))
        .where(TransportPing.route_id.in_(route_ids))
        .group_by(TransportPing.route_id)
        .subquery()
    )
    rows = (await db.execute(
        select(TransportPing).join(
            newest,
            (TransportPing.route_id == newest.c.route_id)
            & (TransportPing.recorded_at == newest.c.t),
        )
    )).scalars()
    return {str(p.route_id): p for p in rows}


# Within this distance of a stop's coordinates, the bus is at that stop.
_AT_STOP_METRES = 150


def _metres(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance (haversine). Plenty for 150 m on a city street."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = (math.sin((p2 - p1) / 2) ** 2
         + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lng2 - lng1) / 2) ** 2)
    return 6_371_000 * 2 * math.asin(math.sqrt(a))


def _stop_reached(stops: list, lat: float, lng: float) -> int | None:
    """Index of the nearest stop within _AT_STOP_METRES, if any has coordinates."""
    best: tuple[float, int] | None = None
    for i, st in enumerate(stops or []):
        if not isinstance(st, dict) or st.get("lat") is None or st.get("lng") is None:
            continue
        d = _metres(lat, lng, float(st["lat"]), float(st["lng"]))
        if d <= _AT_STOP_METRES and (best is None or d < best[0]):
            best = (d, i)
    return best[1] if best else None


def _last_stop(route: TransportRoute, lat: float, lng: float, prev: TransportPing | None, at: datetime) -> str | None:
    """The last stop the bus has passed, worked out from where it is.

    Forward only, and only within one day: the bus is "past" a stop until it
    reaches a later one, so leaving a stop does not blank it, and a GPS wobble
    back near an earlier stop does not send it backwards. A new day starts
    clean. The final stop (the school, on a morning run) is not taken as the
    day's first stop: a bus parked at school before its run has not passed
    anybody's stop yet.
    """
    stops = list(route.stops or [])
    names = [str(st.get("name", "")) if isinstance(st, dict) else "" for st in stops]
    same_day = prev is not None and prev.recorded_at.date() == at.date()
    prev_idx = names.index(prev.last_stop) if same_day and prev.last_stop in names else None
    idx = _stop_reached(stops, lat, lng)
    if idx is not None and prev_idx is None and idx == len(stops) - 1 and len(stops) > 1:
        idx = None
    if idx is None or (prev_idx is not None and idx < prev_idx):
        idx = prev_idx
    return names[idx] if idx is not None else None


async def _sync_gps(db: AsyncSession, routes: list[TransportRoute], latest: dict) -> None:
    """Append each tracked bus's newest GPS position as a ping, when newer
    than the last one stored. Updates `latest` in place. A no-op when the provider is
    not configured or no route names a tracker."""
    linked = [r for r in routes if r.gps_device_id]
    # A provider that pushes positions (a webhook) instead of being asked would
    # land them as pings in a receiver route; these reads would not change.
    if not linked or not gps.configured():
        return
    names = {r.gps_device_id: f"{r.name} ({r.vehicle_no})" if r.vehicle_no else r.name for r in linked}
    added = False
    by_school: dict[str, list[TransportRoute]] = {}
    for r in linked:
        by_school.setdefault(str(r.school_id), []).append(r)
    positions: dict = {}
    for sid, rs in by_school.items():
        positions.update(await gps.latest_positions(sid, [r.gps_device_id for r in rs], names))
    for r in linked:
        pos = positions.get(r.gps_device_id)
        prev = latest.get(str(r.id))
        if pos is None or (prev is not None and prev.recorded_at >= pos.fixed_at):
            continue
        row = TransportPing(
            school_id=r.school_id, route_id=r.id, vehicle_no=r.vehicle_no,
            lat=pos.lat, lng=pos.lng, speed_kmph=pos.speed_kmph, heading_deg=pos.heading_deg,
            last_stop=_last_stop(r, pos.lat, pos.lng, prev, pos.fixed_at),
            recorded_at=pos.fixed_at,
        )
        db.add(row)
        latest[str(r.id)] = row
        added = True
    if added:
        await db.flush()


async def _tracking_for(db: AsyncSession, routes: list[TransportRoute]) -> list[RouteTracking]:
    now = datetime.now(timezone.utc)
    latest = await _latest_pings(db, [r.id for r in routes])
    await _sync_gps(db, routes, latest)
    counts = dict((str(rid), n) for rid, n in (await db.execute(
        select(TransportAssignment.route_id, func.count())
        .group_by(TransportAssignment.route_id)
    )).all())
    out: list[RouteTracking] = []
    for r in routes:
        p = latest.get(str(r.id))
        status_, mins = _status(p, now)
        out.append(RouteTracking(
            route_id=str(r.id), route_name=r.name, vehicle_no=r.vehicle_no,
            driver_name=r.driver_name, driver_phone=r.driver_phone,
            is_active=r.is_active, stops=list(r.stops or []),
            gps_device_id=r.gps_device_id,
            students=counts.get(str(r.id), 0),
            status=status_, minutes_since_ping=mins, last=_ping_out(p),
        ))
    return out


@router.post("/routes/{route_id}/ping", response_model=TransportPingOut, status_code=status.HTTP_201_CREATED)
async def record_ping(
    route_id: uuid.UUID,
    body: TransportPingIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> TransportPingOut:
    """Record where a vehicle is. Append-only — each call adds to the trail."""
    route = (await db.execute(
        select(TransportRoute).where(TransportRoute.id == route_id).limit(1)
    )).scalar_one_or_none()
    if route is None:
        raise NotFoundError("Route not found")
    row = TransportPing(
        school_id=active_school_id(principal),
        route_id=route.id,
        vehicle_no=route.vehicle_no,
        lat=body.lat, lng=body.lng,
        speed_kmph=body.speed_kmph, heading_deg=body.heading_deg,
        last_stop=body.last_stop, occupancy=body.occupancy,
        recorded_at=body.recorded_at or datetime.now(timezone.utc),
    )
    db.add(row)
    await db.flush()
    out = _ping_out(row)
    await db.commit()
    return out


@router.get("/gps-status")
async def gps_status(_: Principal = Depends(_read)) -> dict:
    """Which GPS provider feeds the buses, and whether it is connected — so the
    setup screens can say so instead of looking live while nothing arrives."""
    return gps.status()


@router.get("/tracking", response_model=list[RouteTracking])
async def fleet_tracking(
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[RouteTracking]:
    """Every route with its bus's latest position — the principal's fleet board."""
    routes = list((await db.execute(
        select(TransportRoute).order_by(TransportRoute.name.asc())
    )).scalars())
    return await _tracking_for(db, routes)


@router.get("/tracking/mine", response_model=list[ChildBusTracking])
async def my_bus(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[ChildBusTracking]:
    """The logged-in student's own bus, resolved from their token."""
    if principal.user_id is None:
        return []
    student = (await db.execute(
        select(Student).where(Student.user_id == principal.user_id).limit(1)
    )).scalar_one_or_none()
    if student is None:
        return []
    return await bus_for_students(db, [student.id])


async def bus_for_students(db: AsyncSession, student_ids: list) -> list[ChildBusTracking]:
    """Shared by the student's own view and the parent's per-child tracker.

    Takes ids rather than ORM rows: the guardian route resolves its child with a
    raw ownership query that yields only (id, section_id), and hydrating a whole
    Student there just to read a name would be the tail wagging the dog.
    """
    if not student_ids:
        return []
    students = list((await db.execute(
        select(Student).where(Student.id.in_(student_ids))
    )).scalars())
    if not students:
        return []
    assigns = {
        str(a.student_id): a
        for a in (await db.execute(
            select(TransportAssignment).where(
                TransportAssignment.student_id.in_([s.id for s in students])
            )
        )).scalars()
    }
    route_ids = {a.route_id for a in assigns.values()}
    routes = list((await db.execute(
        select(TransportRoute).where(TransportRoute.id.in_(route_ids))
    )).scalars()) if route_ids else []
    tracking = {t.route_id: t for t in await _tracking_for(db, routes)}

    out: list[ChildBusTracking] = []
    for s in students:
        a = assigns.get(str(s.id))
        if a is None:
            continue
        t = tracking.get(str(a.route_id))
        if t is None:
            continue
        names = [str(st.get("name", "")) for st in (t.stops or []) if isinstance(st, dict)]
        idx = names.index(a.stop_name) if a.stop_name in names else None
        # How many stops until the bus reaches this child, counted from the last
        # stop it reported passing. None whenever either end is unknown — a made-up
        # "2 stops away" is worse than no number at all.
        away = None
        if idx is not None and t.last and t.last.last_stop in names:
            away = idx - names.index(t.last.last_stop)
        out.append(ChildBusTracking(
            student_id=str(s.id),
            student_name=f"{s.first_name} {s.last_name or ''}".strip() or None,
            stop_name=a.stop_name, stop_index=idx, stops_away=away, route=t,
        ))
    return out
