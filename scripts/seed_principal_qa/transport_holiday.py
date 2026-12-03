"""QA fixtures for Transport, Tracking & Holiday (section 19).

Idempotent and additive: every row is prefixed ``QA-`` and matched on that
prefix, so re-running updates in place and never touches a school's own fleet.

What it puts in place, and why each case needs it:

* **Vehicles / drivers / stoppages** — the Manage screens store master data in
  ``module_records`` (``transport-vehicle`` / ``-driver`` / ``-stoppage``). Green
  Valley had none, so the route form's vehicle and driver pickers were empty and
  nothing could be assigned. One of the buses (``QA-BUS-MINI``) seats 2 on
  purpose: TC-TRN-012 needs a route that can actually fill up.
* **Twelve "QA-Pager Route NN" routes** — TC-TRN-008 pages the route list ten at
  a time, which needs more than ten routes to page through.
* **QA-Capacity Route** — a route on the 2-seat bus, for the over-capacity refusal.
* **QA-Fare Route** — carries a fare, for TC-TRN-013 (assignment raises the fee).
* **A holiday to collide with** — TC-HOL-003 adds a holiday overlapping an
  existing one, so there has to be a known one to overlap. ``QA-Overlap Anchor``
  sits on 2027-03-10..12, clear of the school's own calendar.

Deliberately NOT seeded: student→route assignments. Those are what the cases
create and delete, and a fixture that pre-fills seats would make the capacity
arithmetic depend on the order the tests ran in.
"""

from __future__ import annotations

import json

import psycopg

SCHOOL_PREFIX = "QA-"

VEHICLES = [
    # name, number, model, gps, seats
    ("QA-Bus North", "QA-BUS-01", "Tata Starbus", "QA-GPS-01", 40),
    ("QA-Bus South", "QA-BUS-02", "Ashok Leyland Lynx", "QA-GPS-02", 32),
    # Two seats, on purpose: a route on this bus can be filled and then refused.
    ("QA-Mini Van", "QA-BUS-MINI", "Force Traveller", "QA-GPS-03", 2),
]

DRIVERS = [
    # name, licence, phone, email, age
    ("QA-Driver Ramesh", "QA-DL-1001", "9800000101", "qa.ramesh@example.test", "44"),
    ("QA-Driver Sunita", "QA-DL-1002", "9800000102", "qa.sunita@example.test", "39"),
    ("QA-Driver Imran", "QA-DL-1003", "9800000103", "qa.imran@example.test", "51"),
]

STOPPAGES = [
    "QA-Stop Lakeview",
    "QA-Stop Market",
    "QA-Stop Temple Road",
    "QA-Stop Civil Lines",
    "QA-Stop Railway Gate",
    "QA-Stop School Gate",
]

# Enough routes that the ten-per-page list has a second page to move to.
PAGER_ROUTES = 12

HOLIDAYS = [
    # name, first day, last day, type, note
    ("QA-Overlap Anchor", "2027-03-10", "2027-03-12", "Public Holiday",
     "QA fixture: something for an overlapping holiday to collide with."),
]


def _record(cur, school_id: str, module: str, key_field: str, key: str, data: dict) -> None:
    """Upsert one module_records row, identified by a field inside its JSON.

    The store has no natural key of its own, so the row is found by the field the
    screen treats as the identifier (a registration number, a licence, a name).
    """
    cur.execute(
        "SELECT id FROM module_records WHERE school_id = %s AND module = %s AND data ->> %s = %s LIMIT 1",
        (school_id, module, key_field, key),
    )
    row = cur.fetchone()
    if row:
        cur.execute("UPDATE module_records SET data = %s, updated_at = now() WHERE id = %s",
                    (json.dumps(data), row[0]))
    else:
        cur.execute(
            "INSERT INTO module_records (school_id, module, data) VALUES (%s, %s, %s)",
            (school_id, module, json.dumps(data)),
        )


def _route(cur, school_id: str, name: str, *, vehicle_no: str | None, driver_name: str | None,
           driver_phone: str | None, stops: list[dict], fare: int, is_active: bool = True) -> None:
    cur.execute("SELECT id FROM transport_routes WHERE school_id = %s AND name = %s LIMIT 1",
                (school_id, name))
    row = cur.fetchone()
    if row:
        cur.execute(
            "UPDATE transport_routes SET vehicle_no = %s, driver_name = %s, driver_phone = %s, "
            "stops = %s, fare = %s, is_active = %s, updated_at = now() WHERE id = %s",
            (vehicle_no, driver_name, driver_phone, json.dumps(stops), fare, is_active, row[0]),
        )
    else:
        cur.execute(
            "INSERT INTO transport_routes (school_id, name, vehicle_no, driver_name, driver_phone, "
            "stops, fare, is_active) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
            (school_id, name, vehicle_no, driver_name, driver_phone, json.dumps(stops), fare, is_active),
        )


def _holiday(cur, school_id: str, name: str, start: str, end: str, kind: str, note: str) -> None:
    cur.execute(
        "SELECT id FROM module_records WHERE school_id = %s AND module = 'holidays' AND data ->> 'name' = %s LIMIT 1",
        (school_id, name),
    )
    row = cur.fetchone()
    data = {"name": name, "date": start, "end_date": end, "type": kind, "description": note}
    if row:
        cur.execute("UPDATE module_records SET data = %s, updated_at = now() WHERE id = %s",
                    (json.dumps(data), row[0]))
    else:
        cur.execute("INSERT INTO module_records (school_id, module, data) VALUES (%s, 'holidays', %s)",
                    (school_id, json.dumps(data)))


def run(conn: psycopg.Connection, school_id: str) -> None:
    with conn.cursor() as cur:
        for name, number, model, gps, seats in VEHICLES:
            _record(cur, school_id, "transport-vehicle", "number", number, {
                "name": name, "number": number, "model": model,
                "gpsId": gps, "seats": seats, "enabled": True,
            })

        for name, licence, phone, email, age in DRIVERS:
            _record(cur, school_id, "transport-driver", "license", licence, {
                "name": name, "license": licence, "phone": phone,
                "email": email, "age": age, "address": "QA fixture",
            })

        for stop in STOPPAGES:
            _record(cur, school_id, "transport-stoppage", "name", stop, {
                "name": stop, "lat": "N/A", "lng": "N/A", "enabled": True,
            })

        # The pager routes carry no vehicle or driver: one bus cannot run twelve
        # routes at once, and the API is right to refuse that.
        for i in range(1, PAGER_ROUTES + 1):
            _route(
                cur, school_id, f"QA-Pager Route {i:02d}",
                vehicle_no=None, driver_name=None, driver_phone=None,
                stops=[{"name": STOPPAGES[0], "time": "07:30"}, {"name": STOPPAGES[-1], "time": "08:10"}],
                fare=0,
            )

        _route(
            cur, school_id, "QA-Capacity Route",
            vehicle_no="QA-BUS-MINI", driver_name="QA-Driver Imran", driver_phone="9800000103",
            stops=[{"name": "QA-Stop Civil Lines", "time": "07:15"},
                   {"name": "QA-Stop School Gate", "time": "07:55"}],
            fare=0,
        )
        _route(
            cur, school_id, "QA-Fare Route",
            vehicle_no="QA-BUS-01", driver_name="QA-Driver Ramesh", driver_phone="9800000101",
            stops=[{"name": "QA-Stop Lakeview", "time": "07:05"},
                   {"name": "QA-Stop Market", "time": "07:25"},
                   {"name": "QA-Stop School Gate", "time": "08:00"}],
            fare=1500,
        )

        for name, start, end, kind, note in HOLIDAYS:
            _holiday(cur, school_id, name, start, end, kind, note)
