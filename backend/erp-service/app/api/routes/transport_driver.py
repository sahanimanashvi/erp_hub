"""Drivers, their trips, and "bus is near your stop" alerts.

A route's driver is a staff member with a login (Transport > Drivers & Alerts sets
who). In the Staff Portal the driver sees their route, its stops and who gets on at
each, starts a trip (the morning pickup or the afternoon drop) and, while it runs,
their phone sends the bus's position. Each position is a ping like any tracker's,
so Live Tracking and the parents' Bus Tracker show it at once.

As the bus comes within the school's alert distance of a stop it has not yet reached
on this trip, the families of the students who use that stop are told the bus is
near, once per stop per trip. A pickup runs the stops in order and a drop in reverse.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError, ValidationError
from skolar_common.notify import guardians_of_student, notify_users
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import my_staff_row
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.routes.transport import _last_stop, _latest_pings, _metres
from app.models import TransportPing, TransportRoute

router = APIRouter(prefix="/api/erp/transport", tags=["transport-driver"])

_manage = require(Permission.ERP_MANAGE)
_read = require(Permission.ERP_READ)

DEFAULT_ALERTS = {"enabled": True, "near_metres": 1000}
# A trip left running (the driver forgot to end it) stops counting after this long.
STALE_AFTER = timedelta(hours=6)


async def _alert_rule(db: AsyncSession) -> dict:
    v = (await db.execute(text("SELECT value FROM school_settings WHERE key = 'transport_alerts' LIMIT 1"))).scalar_one_or_none()
    return {**DEFAULT_ALERTS, **(v if isinstance(v, dict) else {})}


# --------------------------------------------------------------------------- office: who drives

class DriverIn(BaseModel):
    staff_id: str | None = None


@router.get("/drivers")
async def drivers(_: Principal = Depends(_read), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Routes with their driver, and the staff who could drive (those with a login)."""
    routes = [{"route_id": r.id, "name": r.name, "vehicle_no": r.vehicle_no, "driver_name": r.driver_name, "driver_phone": r.driver_phone,
               "driver_staff_id": r.sid, "driver_login": r.login, "stops": len(r.stops or []),
               "stops_located": sum(1 for s in (r.stops or []) if isinstance(s, dict) and s.get("lat") is not None),
               "trip_running": bool(r.trip)}
              for r in (await db.execute(text(
                  "SELECT r.id::text AS id, r.name, r.vehicle_no, r.driver_name, r.driver_phone, r.stops, r.driver_staff_id::text AS sid, "
                  "NULLIF(trim(concat(st.first_name, ' ', st.last_name)), '') AS login, "
                  "(SELECT 1 FROM transport_trips t WHERE t.route_id = r.id AND t.ended_at IS NULL) AS trip "
                  "FROM transport_routes r LEFT JOIN staff st ON st.id = r.driver_staff_id ORDER BY r.name"))).all()]
    staff = [{"staff_id": s.id, "name": s.name, "designation": s.designation, "phone": s.phone}
             for s in (await db.execute(text(
                 "SELECT id::text AS id, trim(concat(first_name, ' ', last_name)) AS name, designation, phone FROM staff "
                 "WHERE status = 'active' AND user_id IS NOT NULL ORDER BY first_name"))).all()]
    return {"routes": routes, "staff": staff, "alerts": await _alert_rule(db)}


@router.put("/routes/{route_id}/driver")
async def set_driver(route_id: str, body: DriverIn, principal: Principal = Depends(_manage), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    if body.staff_id:
        st = (await db.execute(text(
            "SELECT id::text AS id, trim(concat(first_name, ' ', last_name)) AS name, phone, user_id FROM staff WHERE id = CAST(:s AS uuid)"
        ), {"s": body.staff_id})).first()
        if st is None:
            raise NotFoundError("Staff member not found")
        if st.user_id is None:
            raise ValidationError(f"{st.name} has no login yet; create one in HR first")
        res = await db.execute(text(
            "UPDATE transport_routes SET driver_staff_id = CAST(:s AS uuid), driver_name = COALESCE(NULLIF(driver_name, ''), :n), "
            "driver_phone = COALESCE(NULLIF(driver_phone, ''), :p), updated_at = now() WHERE id = CAST(:r AS uuid)"
        ), {"s": body.staff_id, "n": st.name, "p": st.phone, "r": route_id})
    else:
        res = await db.execute(text("UPDATE transport_routes SET driver_staff_id = NULL, updated_at = now() WHERE id = CAST(:r AS uuid)"), {"r": route_id})
    if not res.rowcount:
        raise NotFoundError("Route not found")
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="transport.driver",
                       entity_type="transport_route", entity_id=route_id, summary="Driver login " + ("assigned" if body.staff_id else "removed"))
    return {"route_id": route_id, "driver_staff_id": body.staff_id}


@router.get("/alerts")
async def alerts(days: int = Query(default=7, ge=1, le=60), _: Principal = Depends(_read), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    rows = (await db.execute(text(
        "SELECT a.stop_name, a.distance_m, a.recipients, a.sent_at, r.name AS route, t.direction FROM transport_stop_alerts a "
        "JOIN transport_routes r ON r.id = a.route_id JOIN transport_trips t ON t.id = a.trip_id "
        "WHERE a.sent_at > now() - make_interval(days => :d) ORDER BY a.sent_at DESC LIMIT 500"), {"d": days})).all()
    return [{"route": r.route, "stop": r.stop_name, "direction": r.direction, "distance_m": r.distance_m, "recipients": r.recipients,
             "sent_at": r.sent_at.isoformat()} for r in rows]


# --------------------------------------------------------------------------- the driver

async def _me(principal: Principal, db: AsyncSession) -> Any:
    me = await my_staff_row(principal, db)
    if me is None:
        raise ForbiddenError("This login is not linked to a staff record")
    return me


async def _route_for(db: AsyncSession, staff_id: str, route_id: str) -> TransportRoute:
    route = (await db.execute(select(TransportRoute).where(TransportRoute.id == route_id))).scalar_one_or_none()
    drv = (await db.execute(text("SELECT driver_staff_id::text FROM transport_routes WHERE id = CAST(:r AS uuid)"), {"r": route_id})).scalar_one_or_none()
    if route is None or drv != staff_id:
        raise ForbiddenError("You are not the driver of that route")
    return route


async def _open_trip(db: AsyncSession, route_id: str) -> Any:
    t = (await db.execute(text(
        "SELECT id::text AS id, direction, started_at, driver_staff_id::text AS driver FROM transport_trips WHERE route_id = CAST(:r AS uuid) AND ended_at IS NULL"
    ), {"r": route_id})).first()
    if t is not None and datetime.now(timezone.utc) - t.started_at > STALE_AFTER:
        await db.execute(text("UPDATE transport_trips SET ended_at = started_at + make_interval(hours => 6), updated_at = now() WHERE id = CAST(:i AS uuid)"), {"i": t.id})
        return None
    return t


@router.get("/driver/me")
async def driver_me(principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    """The routes this login drives, each with its stops, who boards where, and the trip running."""
    me = await my_staff_row(principal, db)
    if me is None:
        return []
    routes = list((await db.execute(text(
        "SELECT id FROM transport_routes WHERE driver_staff_id = CAST(:s AS uuid) AND is_active ORDER BY name"), {"s": str(me.id)})).scalars())
    if not routes:
        return []
    rows = list((await db.execute(select(TransportRoute).where(TransportRoute.id.in_(routes)).order_by(TransportRoute.name))).scalars())
    riders = (await db.execute(text(
        "SELECT a.route_id::text AS route_id, a.stop_name, s.id::text AS sid, trim(concat(s.first_name, ' ', s.last_name)) AS name, "
        "c.name AS class_name, sec.name AS section_name FROM transport_assignments a JOIN students s ON s.id = a.student_id "
        "LEFT JOIN sections sec ON sec.id = s.section_id LEFT JOIN classes c ON c.id = sec.class_id "
        "WHERE a.route_id = ANY(CAST(:r AS uuid[])) AND s.status = 'active' ORDER BY s.first_name"), {"r": [str(r) for r in routes]})).all()
    latest = await _latest_pings(db, routes)
    out = []
    for r in rows:
        trip = await _open_trip(db, str(r.id))
        p = latest.get(str(r.id))
        stops = []
        for st in r.stops or []:
            if not isinstance(st, dict):
                continue
            stops.append({"name": st.get("name"), "time": st.get("time"), "located": st.get("lat") is not None,
                          "students": [{"student_id": x.sid, "name": x.name, "class": f"{x.class_name or ''} {x.section_name or ''}".strip()}
                                       for x in riders if x.route_id == str(r.id) and (x.stop_name or "") == (st.get("name") or "")]})
        no_stop = [{"student_id": x.sid, "name": x.name} for x in riders if x.route_id == str(r.id) and not any((x.stop_name or "") == s["name"] for s in stops)]
        out.append({"route_id": str(r.id), "name": r.name, "vehicle_no": r.vehicle_no, "stops": stops, "unassigned_stop": no_stop,
                    "riders": sum(1 for x in riders if x.route_id == str(r.id)),
                    "trip": {"id": trip.id, "direction": trip.direction, "started_at": trip.started_at.isoformat()} if trip else None,
                    "last": {"lat": float(p.lat), "lng": float(p.lng), "last_stop": p.last_stop, "at": p.recorded_at.isoformat()} if p else None})
    return out


class TripIn(BaseModel):
    route_id: str
    direction: str = Field(default="pickup", pattern=r"^(pickup|drop)$")


@router.post("/driver/trips", status_code=status.HTTP_201_CREATED)
async def start_trip(body: TripIn, principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    me = await _me(principal, db)
    await _route_for(db, str(me.id), body.route_id)
    if await _open_trip(db, body.route_id):
        raise ConflictError("A trip is already running on this route; end it first")
    tid = (await db.execute(text(
        "INSERT INTO transport_trips (school_id, route_id, driver_staff_id, direction) VALUES (:s, CAST(:r AS uuid), CAST(:d AS uuid), :dir) RETURNING id::text"
    ), {"s": active_school_id(principal), "r": body.route_id, "d": str(me.id), "dir": body.direction})).scalar_one()
    return {"id": tid, "direction": body.direction}


@router.post("/driver/trips/{trip_id}/end")
async def end_trip(trip_id: str, principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    me = await _me(principal, db)
    res = await db.execute(text(
        "UPDATE transport_trips SET ended_at = now(), updated_at = now() WHERE id = CAST(:i AS uuid) AND driver_staff_id = CAST(:d AS uuid) AND ended_at IS NULL"
    ), {"i": trip_id, "d": str(me.id)})
    if not res.rowcount:
        raise NotFoundError("No running trip of yours with that id")
    sent = (await db.execute(text("SELECT COUNT(*) FROM transport_stop_alerts WHERE trip_id = CAST(:i AS uuid)"), {"i": trip_id})).scalar_one()
    return {"id": trip_id, "ended": True, "alerts_sent": int(sent)}


class DriverPing(BaseModel):
    trip_id: str
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    speed_kmph: float | None = Field(default=None, ge=0, le=250)
    heading_deg: int | None = Field(default=None, ge=0, le=360)
    accuracy_m: float | None = None


async def _near_alerts(db: AsyncSession, route: TransportRoute, trip: Any, lat: float, lng: float, passed: str | None) -> list[dict]:
    """Tell the families at each stop ahead that is now within the alert distance, once per trip."""
    rule = await _alert_rule(db)
    if not rule.get("enabled"):
        return []
    near = float(rule.get("near_metres") or 1000)
    stops = [s for s in (route.stops or []) if isinstance(s, dict) and s.get("name")]
    if trip.direction == "drop":
        stops = list(reversed(stops))
    names = [s["name"] for s in stops]
    # Stops already passed on this trip need no warning.
    start = names.index(passed) + 1 if passed in names else 0
    done = {r[0] for r in (await db.execute(text("SELECT stop_name FROM transport_stop_alerts WHERE trip_id = CAST(:t AS uuid)"), {"t": trip.id})).all()}
    sent = []
    for st in stops[start:]:
        if st["name"] in done or st.get("lat") is None or st.get("lng") is None:
            continue
        d = _metres(lat, lng, float(st["lat"]), float(st["lng"]))
        if d > near:
            continue
        kids = [r[0] for r in (await db.execute(text(
            "SELECT a.student_id FROM transport_assignments a JOIN students s ON s.id = a.student_id "
            "WHERE a.route_id = :r AND a.stop_name = :n AND s.status = 'active'"), {"r": route.id, "n": st["name"]})).all()]
        users: set[str] = set()
        for k in kids:
            users.update(await guardians_of_student(db, k))
        minutes = max(1, round(d / 1000 / 25 * 60))  # about 25 km/h through town
        n = await notify_users(
            db, school_id=route.school_id, user_ids=users, kind="transport",
            title=f"Bus is near {st['name']}",
            body=f"{route.name}{f' ({route.vehicle_no})' if route.vehicle_no else ''} is about {round(d / 100) * 100 if d >= 100 else int(d)} m away, "
                 f"around {minutes} min. Please be at the stop." if trip.direction == "pickup"
                 else f"{route.name} is about {minutes} min from {st['name']} with your child.",
            reference_id=trip.id,
        ) if users else 0
        await db.execute(text(
            "INSERT INTO transport_stop_alerts (school_id, trip_id, route_id, stop_name, distance_m, recipients) "
            "VALUES (:s, CAST(:t AS uuid), :r, :n, :d, :c) ON CONFLICT (trip_id, stop_name) DO NOTHING"
        ), {"s": route.school_id, "t": trip.id, "r": route.id, "n": st["name"], "d": int(d), "c": n})
        sent.append({"stop": st["name"], "distance_m": int(d), "families": n})
    return sent


@router.post("/driver/ping", status_code=status.HTTP_201_CREATED)
async def driver_ping(body: DriverPing, principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    me = await _me(principal, db)
    trip = (await db.execute(text(
        "SELECT id::text AS id, route_id::text AS route_id, direction, started_at, ended_at, driver_staff_id::text AS driver "
        "FROM transport_trips WHERE id = CAST(:i AS uuid)"), {"i": body.trip_id})).first()
    if trip is None or trip.driver != str(me.id):
        raise NotFoundError("No trip of yours with that id")
    if trip.ended_at is not None:
        raise ValidationError("This trip has ended")
    route = await _route_for(db, str(me.id), trip.route_id)
    now = datetime.now(timezone.utc)
    prev = (await _latest_pings(db, [route.id])).get(str(route.id))
    # The bus's progress starts afresh with each trip.
    if prev is not None and prev.recorded_at < trip.started_at:
        prev = None
    ordered = route
    if trip.direction == "drop":
        ordered = TransportRoute(name=route.name, stops=list(reversed(route.stops or [])))
    passed = _last_stop(ordered, body.lat, body.lng, prev, now)
    row = TransportPing(school_id=route.school_id, route_id=route.id, vehicle_no=route.vehicle_no, lat=body.lat, lng=body.lng,
                        speed_kmph=body.speed_kmph, heading_deg=body.heading_deg, last_stop=passed, recorded_at=now)
    db.add(row)
    await db.flush()
    sent = await _near_alerts(db, route, trip, body.lat, body.lng, passed)
    return {"recorded_at": now.isoformat(), "last_stop": passed, "alerts": sent}
