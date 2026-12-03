"""Transport, the hostel and the library, for the three sessions.

Transport. Six routes out of east Bengaluru, five on 41-seat buses and one on a
20-seat van, each run by a vehicle on Manage Vehicle (routes link to vehicles by
registration number, transport.py:280-327) and a driver on Manage Driver; three
drivers are the school's own Bus Driver staff (driver_staff_id). Stops are the
pickup points the families' localities sit on (people_data.LOCALITIES), with
morning pickup and afternoon drop times that go forward along the route. A pupil
rides if their home is far enough; who rides now has a transport assignment
(one per pupil, never more riders than seats). Every session's enrollment says
whether the pupil used transport that year, and the profile carries the route and
bus. Per-stop monthly fees are set per session on Manage Transport Fee. The last
three weeks of trips are logged (all ended); the last school day's trips have GPS
pings, so every bus reads "offline" now, which is true on a holiday morning.

Hostel. Green Valley Residency boards a small number of pupils from Class 6 to 12
in a boys' block and a girls' block. Each session's stay is its own allocation:
past ones ended the day after their session closed, exactly as
hostel_stays.end_stays_of_closed_sessions would end them. Registrations, gate
passes, complaints and the weekly menu fill the rest of the module.

Library. Settings (categories, a fine per day and the loan period), a catalogue
of several hundred titles, and loans across the three sessions issued on school
days to pupils on the roll at the time, returned with fines worked out by the
same rule the return screen uses (library.py _fine). No copy is lent twice at
once, and available_copies is total minus what is still out.
"""
from __future__ import annotations

import math
from datetime import date, datetime, timedelta

import people_data as P
from ctx import Ctx, Jsonb
from demo import CLASS_ORDER, PARENT_CHILDREN
from s15_ids import Series, drop_stale, numbering, put, put_many, sid
from s15_library import CATEGORIES, catalogue
from school_calendar import is_school_day, school_days

from s15_transport_data import (ATTENDANTS, BOARDS, CONTRACT_DRIVERS, DEMO_ROUTE, DEMO_STOP, ROUTES, SCHOOL,
                                VEHICLES)

SCHOOL_LAT, SCHOOL_LNG = SCHOOL
# Monthly bus fee by distance tier (2026-27); earlier sessions were lower.
TIER_FEE = {0: 1950, 1: 2250, 2: 2550}
FEE_RISE = {"2024-25": 0.88, "2025-26": 0.94, "2026-27": 1.0}


def run(ctx: Ctx) -> None:
    roster = _roster(ctx)
    riders = transport(ctx, roster)
    boarders = hostel(ctx, roster, riders)
    library(ctx, roster)
    _profiles(ctx, roster, riders, boarders)


# ── who was here, when ─────────────────────────────────────────────────────────
def _roster(ctx: Ctx) -> list[dict]:
    rows = ctx.dicts("""
        SELECT e.id AS enr, e.student_id AS id, s.admission_no AS adm, s.first_name AS first,
               coalesce(s.last_name,'') AS last, s.gender, s.status AS student_status, y.name AS year,
               c.name AS class, sec.name AS letter, sec.id AS section_id, e.enrolled_on, e.left_on, e.status,
               e.is_current, s.profile->>'address' AS address, s.profile->>'fatherName' AS father,
               s.profile->>'fatherContact' AS father_phone
          FROM student_enrollments e JOIN students s ON s.id=e.student_id
          JOIN academic_years y ON y.id=e.academic_year_id
          JOIN sections sec ON sec.id=e.section_id JOIN classes c ON c.id=sec.class_id
         WHERE e.school_id=%s AND c.name NOT LIKE 'QA%%' AND s.admission_no NOT LIKE 'QA%%'
         ORDER BY s.admission_no, y.start_date""", (ctx.school,))
    for r in rows:
        yr = ctx.year(r["year"])
        r["from"] = r["enrolled_on"] or yr.start
        r["to"] = min(r["left_on"] - timedelta(days=1) if r["left_on"] else yr.end, yr.end, ctx.today)
        parts = (r["address"] or "").split(", ")
        r["locality"] = parts[-2] if len(parts) >= 2 else "Whitefield"
        r["ci"] = CLASS_ORDER.index(r["class"])
    return rows


# ── transport ──────────────────────────────────────────────────────────────────
def transport(ctx: Ctx, roster: list[dict]) -> dict:
    cur = ctx.cur
    vrng = ctx.rng("transport:vehicles")
    go_live = ctx.at(date(2024, 3, 25), 10)
    staff_drivers = ctx.dicts("""SELECT id, first_name||' '||coalesce(last_name,'') AS name, phone FROM staff
                                  WHERE school_id=%s AND designation='Bus Driver' ORDER BY employee_no""", (ctx.school,))
    for i, (label, number, model, seats, gps) in enumerate(VEHICLES):
        ctx.record("transport-vehicle", {"number": number}, {
            "name": label, "model": model, "gpsId": gps, "seats": seats, "enabled": True,
            "attendantName": ATTENDANTS[i % len(ATTENDANTS)], "attendantPhone": P.mobile(vrng)}, created=go_live)
    drivers = []
    for i in range(len(ROUTES)):
        if i < len(staff_drivers):
            d = staff_drivers[i]
            name, phone, staff_id = d["name"].strip(), d["phone"], d["id"]
        else:
            name, phone = CONTRACT_DRIVERS[i - len(staff_drivers)]
            staff_id = None
        licence = f"KA{53 if i % 2 else 3:02d}{2004 + i * 2}{vrng.randint(10**6, 10**7 - 1):07d}"
        ctx.record("transport-driver", {"license": licence}, {
            "name": name, "phone": phone, "email": "", "age": str(32 + i * 4),
            "address": P.address(vrng)[0], "aadhaar": P.aadhaar(vrng)}, created=go_live)
        drivers.append((name, phone, staff_id))
    stop_info = {}
    for ri, (_n, _v, stops) in enumerate(ROUTES):
        for stop, lat, lng, _p, _d, dist in stops:
            tier = 0 if dist < 5 else (1 if dist < 9 else 2)
            stop_info[stop] = (ri, tier, dist)
            ctx.record("transport-stoppage", {"name": stop}, {"lat": f"{lat:.4f}", "lng": f"{lng:.4f}", "enabled": True},
                       created=go_live)
    route_ids = []
    for ri, (name, vi, stops) in enumerate(ROUTES):
        rid = sid("route", name)
        dname, dphone, dstaff = drivers[ri]
        put(ctx, "transport_routes", rid, {
            "name": name, "vehicle_no": VEHICLES[vi][1], "driver_name": dname, "driver_phone": dphone,
            "driver_staff_id": dstaff, "gps_device_id": VEHICLES[vi][4], "is_active": True,
            "stops": [{"name": s, "time": p, "drop_time": d, "lat": lat, "lng": lng} for s, lat, lng, p, d, _k in stops],
            "fare": TIER_FEE[1], "created_at": go_live})
        route_ids.append(rid)
        ctx.count("routes")
    # Fee types and per-stop fees, per session.
    for yr in ctx.years:
        f = FEE_RISE[yr.name]
        made = ctx.at(yr.start - timedelta(days=12), 11) if yr.start > date(2024, 4, 1) else go_live
        for ftype, mode in (("School Bus", "Bus"), ("School Van", "Van")):
            ctx.record("fee-transport-fee-type", {"name": ftype, "session": yr.name},
                       {"mode": mode, "enabled": True}, created=made)
        for stop, (ri, tier, dist) in stop_info.items():
            ctx.record("fee-transport-fee", {"session": yr.name, "routeId": str(route_ids[ri]), "stoppage": stop}, {
                "feeType": "School Van" if VEHICLES[ROUTES[ri][1]][0].startswith("Van") else "School Bus",
                "route": ROUTES[ri][0], "distance": f"{dist:.1f} km", "amount": int(round(TIER_FEE[tier] * f, -1)),
                "enabled": True}, created=made)
            ctx.count("stop fees")

    # Who rode, per session. A family's choice mostly holds from year to year.
    riders: dict[tuple, tuple[int, str]] = {}          # (student id, year) -> (route index, stop)
    demo_kids = _demo_kid_ids(ctx)
    # Seats are a hard limit every session: a family that asks once the bus is full
    # makes its own arrangements. The demo family is seated first.
    seats_left = {(y.name, ri): VEHICLES[ROUTES[ri][1]][3] for y in ctx.years for ri in range(len(ROUTES))}
    for r in sorted(roster, key=lambda r: (ctx.year(r["year"]).start, r["id"] not in demo_kids, r["adm"])):
        ri, stops, p = BOARDS.get(r["locality"], (2, ["ITPL Main Gate"], 0.15))
        stop = ctx.rng(f"stop:{r['id']}").choice(stops)
        if r["ci"] <= 8:
            p += 0.08
        p *= 0.72
        choice = ctx.rng(f"rides:{r['id']}").random()
        rides = choice < p
        if r["id"] in demo_kids:
            rides, ri, stop = True, DEMO_ROUTE, DEMO_STOP
        if not rides or seats_left[(r["year"], ri)] <= 0:
            continue
        seats_left[(r["year"], ri)] -= 1
        riders[(r["id"], r["year"])] = (ri, stop)
    # Enrollment flags for every session.
    flags = [(r["enr"], (r["id"], r["year"]) in riders) for r in roster]
    cur.executemany("UPDATE student_enrollments SET uses_transport=%s WHERE id=%s", [(f, e) for e, f in flags])
    # Assignments: today's riders only (the table has no year).
    cur_name = ctx.current.name
    rows = []
    for r in roster:
        if not (r["is_current"] and r["status"] == "active") or (r["id"], cur_name) not in riders:
            continue
        ri, stop = riders[(r["id"], cur_name)]
        first_year = min((y for (s, y) in riders if s == r["id"]), default=cur_name)
        began = max(ctx.year(first_year).start, r["from"] if first_year == cur_name else ctx.year(first_year).start)
        rows.append((sid("assign", r["id"]), r["id"], route_ids[ri], stop, None, ctx.at(began, 9)))
    # A pupil the office has already put on a bus keeps that seat; ours is not added.
    theirs = {r[0] for r in ctx.all("SELECT student_id FROM transport_assignments WHERE school_id=%s AND id <> ALL(%s)",
                                    (ctx.school, [r[0] for r in rows]))}
    rows = [r for r in rows if r[1] not in theirs]
    put_many(ctx, "transport_assignments", ["id", "student_id", "route_id", "stop_name", "drop_stop_name", "created_at"],
             rows)
    ctx.count("bus riders now", len(rows))
    _requests(ctx, roster, riders, route_ids)
    _trips(ctx, route_ids, drivers, riders, roster, demo_kids)
    return riders


def _demo_kid_ids(ctx: Ctx) -> set:
    ids = set()
    for cname, letter, roll in PARENT_CHILDREN:
        v = ctx.one("""SELECT e.student_id FROM student_enrollments e JOIN sections s ON s.id=e.section_id
                         JOIN classes c ON c.id=s.class_id
                        WHERE e.school_id=%s AND e.is_current AND c.name=%s AND s.name=%s AND e.roll_no=%s""",
                    (ctx.school, cname, letter, str(roll)))
        if v:
            ids.add(v)
    return ids


def _requests(ctx: Ctx, roster, riders, route_ids) -> None:
    """Parents asking to change a stop or stop the bus, through the office."""
    rng = ctx.rng("transport:requests")
    cur_name = ctx.current.name
    current = [r for r in roster if r["is_current"] and r["status"] == "active" and (r["id"], cur_name) in riders]
    rng.shuffle(current)
    # About one family in thirty asks for a change in a term; the last few are still open.
    plans = []
    for k in range(max(6, len(current) // 28)):
        ago = 200 - k * (196 // max(6, len(current) // 28))
        status = "pending" if ago <= 6 else rng.choices(["approved", "declined"], [80, 20])[0]
        kind = "stop_service" if rng.random() < 0.15 else "change_stop"
        if kind == "stop_service" and status == "approved":
            status = "declined"                     # an approved stop would have taken them off the bus
        plans.append((kind, status, max(ago, 2)))
    for (kind, status, ago), r in zip(plans, current):
        ri, stop = riders[(r["id"], cur_name)]
        stops = [s[0] for s in ROUTES[ri][2]]
        other = next(s for s in stops if s != stop)
        made = ctx.today - timedelta(days=ago)
        # An approved change moved the child to the stop they ride from now.
        current_stop, new_stop = (other, stop) if status == "approved" else (stop, other)
        data = {"student_id": str(r["id"]), "student_name": f"{r['first']} {r['last']}".strip(), "kind": kind,
                "route_id": str(route_ids[ri]), "route_name": ROUTES[ri][0], "current_stop": current_stop,
                "new_stop": new_stop if kind == "change_stop" else None,
                "from_date": (made + timedelta(days=7)).isoformat(),
                "reason": "Moved house" if kind == "change_stop" else "Parent will drop the child",
                "status": status, "requested_by": str(ctx.principal)}
        if status != "pending":
            data.update(decided_by=str(ctx.principal), decided_at=ctx.at(made + timedelta(days=2), 12).isoformat(),
                        decision_note="Seat available at the new stop" if status == "approved"
                        else "Bus at capacity at that stop this term")
        ctx.record("transport-requests", {"student_id": str(r["id"]), "from_date": data["from_date"]}, data,
                   created=ctx.at(made, 10))
        ctx.count("transport requests")


def _trips(ctx: Ctx, route_ids, drivers, riders, roster, demo_kids) -> None:
    """Three weeks of runs, all ended; pings for the last school day; stop alerts for
    the one family with the app (the demo parent)."""
    days = [d for d in school_days(ctx.today - timedelta(days=24), ctx.today - timedelta(days=1))]
    ctx.setting("transport_alerts", {"enabled": True, "near_metres": 800})
    trips, alerts, pings = [], [], []
    demo_stop = DEMO_STOP
    for d in days:
        for ri, (name, vi, stops) in enumerate(ROUTES):
            staff_id = drivers[ri][2]
            rng = ctx.rng(f"trip:{d}:{ri}")
            first = _t(d, stops[0][3]) - timedelta(minutes=8)
            pickup = (sid("trip", ri, d, "pickup"), route_ids[ri], staff_id, "pickup", first,
                      _t(d, "07:46") + timedelta(minutes=rng.randint(0, 9)), first)
            first_drop = _t(d, "13:58") + timedelta(minutes=rng.randint(0, 5))
            drop = (sid("trip", ri, d, "drop"), route_ids[ri], staff_id, "drop", first_drop,
                    _t(d, stops[0][4]) + timedelta(minutes=rng.randint(2, 10)), first_drop)
            trips += [pickup, drop]
            if ri == DEMO_ROUTE:
                at = _t(d, next(s[3] for s in stops if s[0] == demo_stop)) - timedelta(minutes=rng.randint(3, 6))
                alerts.append((sid("alert", pickup[0], demo_stop), pickup[0], route_ids[ri], demo_stop,
                               rng.randint(620, 800), 1, at, at))
            if d == days[-1]:
                pings += _pings(ctx, ri, route_ids[ri], VEHICLES[vi][1], stops, d, riders, roster)
    drop_stale(ctx, "transport_trips", [x[0] for x in trips], "true", ())
    put_many(ctx, "transport_trips", ["id", "route_id", "driver_staff_id", "direction", "started_at", "ended_at",
                                      "created_at"], trips)
    put_many(ctx, "transport_stop_alerts", ["id", "trip_id", "route_id", "stop_name", "distance_m", "recipients",
                                            "sent_at", "created_at"], alerts)
    drop_stale(ctx, "transport_pings", [x[0] for x in pings], "true", ())
    put_many(ctx, "transport_pings", ["id", "route_id", "vehicle_no", "lat", "lng", "speed_kmph", "heading_deg",
                                      "last_stop", "occupancy", "recorded_at", "created_at"], pings)
    ctx.count("trips", len(trips))
    ctx.count("gps pings", len(pings))


def _t(d: date, hhmm: str) -> datetime:
    h, m = hhmm.split(":")
    return ctx_at(d, int(h), int(m))


def ctx_at(d: date, h: int, m: int) -> datetime:
    from ctx import IST
    return datetime(d.year, d.month, d.day, h, m, tzinfo=IST)


def _pings(ctx, ri, route_id, vehicle, stops, d, riders, roster) -> list[tuple]:
    """A position every two minutes along the morning run, the last one at the school gate."""
    pts = [(s[1], s[2], s[0], _t(d, s[3])) for s in stops] + [(SCHOOL_LAT, SCHOOL_LNG, "School", _t(d, "07:50"))]
    load = sum(1 for (s, y), (r, _st) in riders.items() if y == ctx.current.name and r == ri)
    out = []
    for (la1, ln1, name1, t1), (la2, ln2, _n2, t2) in zip(pts, pts[1:]):
        steps = max(1, int((t2 - t1).total_seconds() // 120))
        heading = int((math.degrees(math.atan2(ln2 - ln1, la2 - la1)) + 360) % 360)
        for k in range(steps):
            f = k / steps
            at = t1 + timedelta(minutes=2 * k)
            seq = pts.index((la1, ln1, name1, t1))
            occ = round(load * (seq + 1) / len(stops))
            out.append((sid("ping", route_id, at), route_id, vehicle, round(la1 + (la2 - la1) * f, 6),
                        round(ln1 + (ln2 - ln1) * f, 6), 0 if k == 0 else 24 + (k * 7) % 14, heading, name1,
                        min(occ, load), at, at))
    return out


# ── hostel ─────────────────────────────────────────────────────────────────────
HOSTEL = "Green Valley Residency"
BLOCKS = [("Boys Block", "Boys", "boys"), ("Girls Block", "Girls", "girls")]
ROOM_TYPES = [("Triple Sharing", 3, 8500, 15000, "Non-AC"), ("Twin Sharing", 2, 10500, 15000, "Non-AC")]
MEALS = [("Full Board - Veg", "Breakfast, lunch, snacks, dinner", "Veg Only", 4200),
         ("Full Board - Veg & Non-Veg", "Breakfast, lunch, snacks, dinner", "Veg & Non-Veg", 4800)]
WARDENS = [("Mr. Prakash Hegde", "9845120376", "Boys Block", "Chief Warden"),
           ("Mrs. Sheela Thomas", "9900213458", "Girls Block", "Assistant Warden")]
# About one pupil in eighteen boards (Class 6 up), a share that grew each year.
BOARDERS = {"2024-25": 44, "2025-26": 52, "2026-27": 60}
# Rooms per floor: (floor, room type, how many) per block.
FLOORS = {"boys": [("G", "Triple Sharing", 6), ("1", "Triple Sharing", 6), ("2", "Twin Sharing", 6)],
          "girls": [("G", "Triple Sharing", 5), ("1", "Triple Sharing", 5), ("2", "Twin Sharing", 5)]}
HOSTEL_RISE = {"2024-25": 0.9, "2025-26": 0.95, "2026-27": 1.0}
MENU = {
    "breakfast": ["Idli, vada, sambar, chutney", "Masala dosa, chutney", "Poha, banana, milk", "Upma, kesari bath",
                  "Aloo paratha, curd", "Pongal, vada, chutney", "Bread, omelette or paneer bhurji, milk"],
    "lunch": ["Rice, dal, beans palya, curd", "Chapati, rajma, rice, raita", "Bisi bele bath, papad, curd rice",
              "Rice, sambar, cabbage poriyal, rasam", "Chapati, chole, jeera rice", "Veg pulao, raita, dal",
              "Rice, chicken curry or paneer butter masala, dal"],
    "snacks": ["Biscuits, tea", "Sundal", "Banana bajji, tea", "Fruit", "Sweet corn", "Bhel puri", "Cake, milk"],
    "dinner": ["Chapati, mixed veg, rice, dal", "Rice, rasam, potato fry, curd", "Ragi mudde, saaru, rice",
               "Chapati, dal makhani, rice", "Veg biryani, raita", "Chapati, kurma, rice, rasam",
               "Rice, egg curry or veg kurma, chapati"],
}


def hostel(ctx: Ctx, roster: list[dict], riders: dict) -> dict:
    cur = ctx.cur
    setup = ctx.at(date(2024, 3, 26), 11)
    ctx.record("hostel-hostel", {"name": HOSTEL}, {"type": "Co-ed", "wardenName": WARDENS[0][0],
                                                   "wardenPhone": WARDENS[0][1], "status": "Active"}, created=setup)
    for name, kind, _g in BLOCKS:
        ctx.record("hostel-block", {"name": name}, {"type": kind, "hostel": HOSTEL, "floors": 3,
                                                    "rooms": sum(n for _f, _t, n in FLOORS[_g]),
                                                    "warden": WARDENS[0 if kind == "Boys" else 1][0], "status": "Active"},
                   created=setup)
    for t, beds, fee, dep, ac in ROOM_TYPES:
        ctx.record("hostel-room-type", {"type": t}, {"beds": beds, "fee": fee, "deposit": dep, "ac": ac,
                                                      "status": "Active"}, created=setup)
    for name, timing, veg, fee in MEALS:
        ctx.record("hostel-meal", {"name": name}, {"timing": timing, "veg": veg, "fee": fee,
                                                   "inCharge": "Mess Supervisor - Ravi Kumar", "status": "Active"},
                   created=setup)
    for name, phone, block, role in WARDENS:
        ctx.record("hostel-warden", {"name": name}, {"phone": phone, "block": block, "role": role, "status": "Active"},
                   created=setup)
    for label, value in [("Outing", "Sundays 10:00 AM to 6:00 PM with a signed gate pass"),
                         ("Visiting hours", "Saturdays and Sundays, 4:00 PM to 6:00 PM"),
                         ("Study hours", "6:30 PM to 8:30 PM on school days"),
                         ("Lights out", "10:00 PM (9:30 PM for Classes 6 to 8)"),
                         ("Mobile phones", "Deposited with the warden; calls home 7:00 PM to 8:00 PM"),
                         ("Leave", "Home leave only with a parent or listed guardian as escort")]:
        ctx.record("hostel-policy", {"label": label}, {"value": value}, created=setup)
    for wd in range(7):
        for meal, items in MENU.items():
            cur.execute("""INSERT INTO hostel_menu (school_id, weekday, meal, items, created_at) VALUES (%s,%s,%s,%s,%s)
                           ON CONFLICT (school_id, weekday, meal) DO UPDATE SET items=EXCLUDED.items""",
                        (ctx.school, wd, meal, items[wd], setup))
    # Rooms: ground floor triples, first floor twins; one twin under repair.
    rooms: dict[str, list[dict]] = {"boys": [], "girls": []}
    for block, _kind, g in BLOCKS:
        plan = [(floor, f"{'G0' if floor == 'G' else floor + '0'}{i}", rtype, 3 if rtype.startswith("Triple") else 2)
                for floor, rtype, n in FLOORS[g] for i in range(1, n + 1)]
        for floor, no, rtype, beds in plan:
            status = "maintenance" if (g == "boys" and no == "206") else "active"
            rid = ctx.one("""
                INSERT INTO hostel_rooms (school_id, block, room_no, floor, room_type, beds, for_gender, status,
                                          notes, created_at)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON CONFLICT (school_id, block, room_no) DO UPDATE
                  SET floor=EXCLUDED.floor, room_type=EXCLUDED.room_type, beds=EXCLUDED.beds,
                      for_gender=EXCLUDED.for_gender, status=EXCLUDED.status, notes=EXCLUDED.notes
                RETURNING id""", (ctx.school, block, no, floor, rtype, beds, g, status,
                                  "Bathroom retiling in progress" if status != "active" else None, setup))
            if status == "active":
                rooms[g].append({"id": rid, "block": block, "no": no, "type": rtype, "beds": beds})

    # Boarders per session, Class 6 upwards; most stay on from one year to the next.
    by_year: dict[str, list[dict]] = {}
    for r in roster:
        if r["ci"] >= 8:
            by_year.setdefault(r["year"], []).append(r)
    boarders: dict[tuple, dict] = {}       # (student id, year) -> allocation facts
    prev: set = set()
    for yr in ctx.years:
        pool = by_year.get(yr.name, [])
        cont = [r for r in pool if r["id"] in prev and (r["id"], yr.name) not in riders
                and ctx.rng(f"stay:{r['id']}:{yr.name}").random() < 0.85]
        rest = [r for r in pool if r["id"] not in prev and (r["id"], yr.name) not in riders]
        ctx.rng(f"hostel:{yr.name}").shuffle(rest)
        chosen = (cont + rest)[:BOARDERS[yr.name]]
        beds = {g: [(rm, b) for rm in rooms[g] for b in range(1, rm["beds"] + 1)] for g in rooms}
        for r in sorted(chosen, key=lambda r: r["adm"]):
            g = "boys" if r["gender"] == "male" else "girls"
            if not beds[g]:
                continue
            rm, bed = beds[g].pop(0)
            boarders[(r["id"], yr.name)] = {"r": r, "room": rm, "bed": bed}
        prev = {s for (s, y) in boarders if y == yr.name}
    _stays(ctx, boarders)
    cur.executemany("UPDATE student_enrollments SET uses_hostel=%s WHERE id=%s",
                    [((r["id"], r["year"]) in boarders, r["enr"]) for r in roster])
    # A boarder does not ride the school bus that year.
    cur.executemany("UPDATE student_enrollments SET uses_transport=false WHERE id=%s",
                    [(b["r"]["enr"],) for b in boarders.values()])
    return boarders


def _stays(ctx: Ctx, boarders: dict) -> None:
    pass_no = Series("GP")
    regs, allocs, passes, complaints = [], [], [], []
    principal = ctx.principal
    for (stu, yname), b in sorted(boarders.items(), key=lambda kv: (kv[0][1], kv[1]["r"]["adm"])):
        r, rm = b["r"], b["room"]
        yr = ctx.year(yname)
        rng = ctx.rng(f"stay:{stu}:{yname}")
        reopen = date(yr.y, 6, 1)
        start = max(reopen, r["from"])
        if start > ctx.today or (r["left_on"] and r["left_on"] <= start):
            continue
        rtype = next(t for t in ROOM_TYPES if t[0] == rm["type"])
        meal = MEALS[1] if rng.random() < 0.6 else MEALS[0]
        room_fee = int(round(rtype[2] * HOSTEL_RISE[yname], -1))
        mess_fee = int(round(meal[3] * HOSTEL_RISE[yname], -1))
        if yr.is_current and r["status"] == "active":
            status, to, reason = "active", None, None
        elif r["status"] in ("transferred", "withdrawn") and r["left_on"] and r["left_on"] <= yr.end:
            status, to, reason = "ended", r["left_on"], "Left school"
        else:
            status, to, reason = "ended", yr.end + timedelta(days=1), f"Session {yname} ended"
        aid = sid("hostel-stay", stu, yname)
        allocs.append((aid, stu, rm["id"], b["bed"], start, to, meal[0], room_fee + mess_fee, room_fee, mess_fee,
                       status, reason, principal, ctx.at(start - timedelta(days=3), 11),
                       ctx.at(to if to and to <= ctx.today else start, 9)))
        applied = start - timedelta(days=rng.randint(30, 70))
        regs.append((sid("hostel-reg", stu, yname), stu, yr.id, applied, start, rm["type"], meal[0],
                     r["father"], r["father_phone"], None, "allotted" if status == "active" else "left", aid,
                     None if status == "active" else reason, principal, ctx.at(applied, 12)))
        # Gate passes: Sunday outings now and then, home leave over the long breaks.
        last = min(to - timedelta(days=1) if to else ctx.today, ctx.today)
        d = start
        while d <= last:
            if d.weekday() == 6 and rng.random() < 0.22:
                passes.append(_pass(ctx, pass_no, rng, stu, r, "outing", d, d, last))
            d += timedelta(days=1)
        for brk_from, brk_to in _breaks(yname):
            if start <= brk_from <= last and rng.random() < 0.9:
                passes.append(_pass(ctx, pass_no, rng, stu, r, "leave", brk_from, brk_to, last))
    # Current boarders: one approved outing for tomorrow, one winter-break request.
    current = [b for (s, y), b in boarders.items() if y == ctx.current.name and b["r"]["status"] == "active"]
    for i, b in enumerate(current[:2]):
        rng = ctx.rng(f"pass-now:{b['r']['id']}")
        if i == 0:
            passes.append(_pass(ctx, pass_no, rng, b["r"]["id"], b["r"], "outing", ctx.today + timedelta(days=1),
                                ctx.today + timedelta(days=1), ctx.today, status="approved"))
        else:
            passes.append(_pass(ctx, pass_no, rng, b["r"]["id"], b["r"], "leave", date(2026, 12, 23),
                                date(2027, 1, 1), ctx.today, status="requested"))
    # Waiting list and a withdrawn application for this session.
    waiting = _current_non_boarders(ctx, boarders)[:8]
    for i, r in enumerate(waiting):
        applied = ctx.today - timedelta(days=20 + i * 9)
        status = "cancelled" if i in (3, 7) else "applied"
        regs.append((sid("hostel-reg", r["id"], ctx.current.name), r["id"], ctx.current.id, applied,
                     date(2027, 1, 4), "Twin Sharing", MEALS[0][0], r["father"], r["father_phone"],
                     "Waiting for a bed in the twin rooms" if status == "applied" else None, status, None,
                     "Parents decided against boarding" if status == "cancelled" else None, principal,
                     ctx.at(applied, 12)))
    # Complaints, as wardens log them.
    issues = [("plumbing", "Tap in the washroom leaking", "normal"), ("electrical", "Tube light not working",
              "normal"), ("furniture", "Study table drawer broken", "low"), ("cleanliness", "Corridor not mopped "
              "on Sunday", "low"), ("food", "Dinner rice undercooked", "high"), ("maintenance", "Window latch loose",
              "normal"), ("electrical", "Fan regulator faulty", "normal"), ("plumbing", "No hot water in the "
              "morning", "high"), ("security", "Side gate left unlocked at night", "urgent")]
    for yr in ctx.years:
        ys = [b for (s, y), b in boarders.items() if y == yr.name]
        if not ys:
            continue
        crng = ctx.rng(f"complaints:{yr.name}")
        for k in range(len(ys) // 3 + 4):
            cat, desc, pri = issues[(k + yr.y) % len(issues)]
            b = crng.choice(ys)
            raised = date(yr.y, 6, 10) + timedelta(days=crng.randint(0, 280))
            if raised > ctx.today - timedelta(days=2):
                raised = ctx.today - timedelta(days=crng.randint(3, 40))
            recent = (ctx.today - raised).days < 12
            status = ("open" if k % 2 else "in_progress") if recent else ("closed" if k % 3 else "resolved")
            solved = None if status in ("open", "in_progress") else raised + timedelta(days=crng.randint(1, 6))
            complaints.append((sid("hostel-complaint", yr.name, k), b["room"]["id"], b["r"]["id"], cat, desc, pri,
                               status, "Estate maintenance" if cat != "food" else "Mess supervisor",
                               None if solved is None else "Attended and fixed", raised, solved, principal,
                               ctx.at(raised, 19)))
    # A bed or a pupil someone has already given an active stay (or an open
    # registration) keeps it: ours is left out rather than clashing with it.
    mine = [a[0] for a in allocs]
    busy = ctx.all("""SELECT room_id, bed_no, student_id FROM hostel_allocations
                       WHERE school_id=%s AND status='active' AND id <> ALL(%s)""", (ctx.school, mine))
    beds_taken = {(r, b) for r, b, _s in busy}
    pupils_taken = {s for _r, _b, s in busy}
    allocs = [a for a in allocs if a[10] != "active" or ((a[2], a[3]) not in beds_taken and a[1] not in pupils_taken)]
    open_regs = {r[0] for r in ctx.all("""SELECT student_id FROM hostel_registrations WHERE school_id=%s
                                           AND status IN ('applied','allotted') AND id <> ALL(%s)""",
                                       (ctx.school, [r[0] for r in regs]))}
    kept = {a[0] for a in allocs}
    regs = [r for r in regs if (r[11] is None or r[11] in kept)
            and not (r[10] in ("applied", "allotted") and r[1] in open_regs)]
    # Gate-pass numbers run in the order the passes were written.
    passes.sort(key=lambda p: (p[18], str(p[0])))
    passes = [(p[0], p[1], pass_no.next(p[18].date()), *p[3:]) for p in passes]
    put_many(ctx, "hostel_allocations", ["id", "student_id", "room_id", "bed_no", "from_date", "to_date", "meal_plan",
                                         "monthly_fee", "room_fee", "mess_fee", "status", "ended_reason", "created_by",
                                         "created_at", "updated_at"], allocs)
    put_many(ctx, "hostel_registrations", ["id", "student_id", "academic_year_id", "applied_on", "wanted_from",
                                           "room_type", "meal_plan", "guardian_name", "guardian_phone", "notes",
                                           "status", "allocation_id", "closed_reason", "created_by", "created_at"], regs)
    drop_stale(ctx, "hostel_passes", [x[0] for x in passes], "true", ())
    put_many(ctx, "hostel_passes", ["id", "student_id", "pass_no", "kind", "reason", "going_to", "escort_name",
                                    "escort_relation", "escort_phone", "leave_from", "return_by", "status",
                                    "decided_by", "decided_at", "refusal_reason", "out_at", "in_at", "created_by",
                                    "created_at"], passes)
    drop_stale(ctx, "hostel_complaints", [x[0] for x in complaints], "true", ())
    put_many(ctx, "hostel_complaints", ["id", "room_id", "student_id", "category", "description", "priority",
                                        "status", "assigned_to", "resolution", "raised_on", "resolved_on",
                                        "created_by", "created_at"], complaints)
    numbering(ctx, "gate_pass", "GP", pass_no.issued)
    ctx.count("hostel stays", len(allocs))
    ctx.count("gate passes", len(passes))
    ctx.count("hostel complaints", len(complaints))


def _current_non_boarders(ctx, boarders):
    now = {s for (s, y) in boarders if y == ctx.current.name}
    return ctx.dicts("""SELECT s.id, s.profile->>'fatherName' AS father, s.profile->>'fatherContact' AS father_phone
                          FROM students s JOIN student_enrollments e ON e.student_id=s.id AND e.is_current
                          JOIN classes c ON c.id=e.class_id
                         WHERE s.school_id=%s AND e.status='active' AND c.level BETWEEN 6 AND 9
                           AND s.id <> ALL(%s) AND NOT e.uses_transport
                         ORDER BY s.admission_no LIMIT 8""", (ctx.school, list(now)))


def _breaks(yname: str) -> list[tuple[date, date]]:
    from school_calendar import HOLIDAYS
    out = []
    for name, start, end, _k in HOLIDAYS[yname]:
        if name in ("Dasara Break", "Winter Break"):
            out.append((start - timedelta(days=1), (end or start) + timedelta(days=1)))
    return out


def _pass(ctx, series: Series, rng, stu, r, kind, d_from: date, d_to: date, last: date, status: str | None = None):
    leave_from = ctx_at(d_from, 10 if kind == "outing" else 15, 0)
    return_by = ctx_at(d_to, 18 if kind == "outing" else 17, 0)
    made = min(d_from - timedelta(days=rng.randint(1, 5 if kind == "outing" else 10)), last)   # never ahead of today
    if status is None:
        status = "returned"
        x = rng.random()
        if x < 0.05:
            status = "refused"
        elif x < 0.09:
            status = "cancelled"
    out_at = in_at = None
    if status == "returned":
        out_at = leave_from + timedelta(minutes=rng.randint(0, 40))
        in_at = return_by - timedelta(minutes=rng.randint(5, 90))
    decided = None if status in ("requested", "cancelled") else ctx.at(min(made + timedelta(days=1), last), 17)
    escort = r["father"] if kind == "leave" else None
    return (sid("pass", stu, d_from, kind), stu, None, kind,
            "Sunday outing" if kind == "outing" else "Home for the holidays",
            "Phoenix Marketcity" if kind == "outing" and rng.random() < 0.5 else ("Home" if kind == "leave"
                                                                                  else "Local guardian's house"),
            escort, "Father" if escort else None, r["father_phone"] if escort else None, leave_from, return_by,
            status, ctx.principal if decided else None, decided,
            "Pending exam preparation - outing not allowed this week" if status == "refused" else None,
            out_at, in_at, ctx.principal, ctx.at(made, 18 if made < last else 7))


# ── library ────────────────────────────────────────────────────────────────────
FINE_PER_DAY, LOAN_DAYS, MAX_BOOKS = 2, 14, 2


def library(ctx: Ctx, roster: list[dict]) -> None:
    ctx.setting("library:library_settings", {
        "cats": [{"id": i + 1, "name": name, "code": code} for i, (name, code) in enumerate(CATEGORIES)],
        "finePerDay": FINE_PER_DAY, "loanDays": LOAN_DAYS,
        "members": [{"type": "Student", "maxBooks": MAX_BOOKS, "maxDays": LOAN_DAYS}]})
    books = catalogue(ctx.rng("library:catalogue"))
    book_rows = []
    for b in books:
        bid = sid("book", b["isbn"])
        b["id"] = bid
        book_rows.append((bid, b["title"], b["author"], b["isbn"], b["category"], b["copies"], b["copies"],
                          ctx.at(b["added"], 12)))
    put_many(ctx, "library_books", ["id", "title", "author", "isbn", "category", "total_copies", "available_copies",
                                    "created_at"], book_rows)
    # Loans: readers are Class 1 upwards; a few heavy readers, many occasional.
    out_until: dict = {b["id"]: [] for b in books}      # book -> return dates of copies currently lent
    loans = []
    readers = [r for r in roster if r["ci"] >= 3]
    events = []
    for r in readers:
        rng = ctx.rng(f"reader:{r['id']}:{r['year']}")
        appetite = rng.choice([0, 1, 2, 3, 4, 6, 8, 12])
        days = school_days(max(r["from"], date(ctx.year(r["year"]).y, 6, 3)), r["to"])
        if not days:
            continue
        for _ in range(appetite):
            events.append((rng.choice(days), r, rng.random()))
    events.sort(key=lambda e: (e[0], e[1]["adm"]))
    fit = {}
    for b in books:
        fit.setdefault(b["level"], []).append(b)
    # What each reader has out: (book, returned on or None). A member holds at most
    # MAX_BOOKS at once and never two copies of one title - which is also what keeps
    # the loan key (book, reader, day) unique when one reader's two visits fall on
    # the same day.
    holding: dict = {}
    for issued, r, x in events:
        mine = [(b, d) for b, d in holding.get(r["id"], []) if d is None or d > issued]
        if len(mine) >= MAX_BOOKS:
            continue
        level = "junior" if r["ci"] <= 7 else ("middle" if r["ci"] <= 10 else "senior")
        pool = fit.get(level, []) + fit.get("all", [])
        rng = ctx.rng(f"loan:{r['id']}:{issued}:{x}")
        book = None
        for _ in range(6):
            cand = rng.choice(pool)
            busy = [d for d in out_until[cand["id"]] if d is None or d > issued]
            if cand["added"] <= issued and len(busy) < cand["copies"] and all(b != cand["id"] for b, _d in mine):
                book = cand
                break
        if book is None:
            continue
        due = issued + timedelta(days=LOAN_DAYS)
        lateness = rng.choices([0, 2, 4, 7, 12], [20, 2, 1, 1, 1], k=1)[0]
        back = issued + timedelta(days=rng.randint(4, LOAN_DAYS) + lateness)
        while not is_school_day(back):
            back += timedelta(days=1)
        if back > r["to"] and not (r["is_current"] and r["status"] == "active"):
            back = r["to"] if r["to"] >= issued else issued       # returned before leaving
        if back > ctx.today:
            returned, status, fine = None, "issued", 0
        else:
            returned, status = back, "returned"
            fine = max(0, (back - due).days) * FINE_PER_DAY
        out_until[book["id"]].append(returned)
        holding[r["id"]] = mine + [(book["id"], returned)]
        loans.append((sid("loan", book["id"], r["id"], issued), book["id"], r["id"],
                      f"{r['first']} {r['last']}".strip(), issued, due, returned, fine, status,
                      ctx.at(issued, 11, 20), ctx.at(returned or issued, 13, 10)))
    drop_stale(ctx, "library_loans", [l[0] for l in loans], "true", ())
    put_many(ctx, "library_loans", ["id", "book_id", "student_id", "student_name", "issued_at", "due_date",
                                    "returned_at", "fine_amount", "status", "created_at", "updated_at"], loans)
    # Titles an earlier run catalogued and this one does not, now with no loans.
    ctx.cur.execute("""DELETE FROM library_books b WHERE b.school_id=%s AND substr(b.id::text, 15, 1) = '5'
                         AND b.id <> ALL(%s) AND NOT EXISTS (SELECT 1 FROM library_loans l WHERE l.book_id=b.id)""",
                    (ctx.school, [b["id"] for b in books]))
    ctx.cur.execute("""
        UPDATE library_books b SET available_copies = GREATEST(0, b.total_copies - coalesce(
            (SELECT count(*) FROM library_loans l WHERE l.book_id=b.id AND l.status='issued'), 0))
         WHERE b.school_id=%s""", (ctx.school,))
    ctx.count("library books", len(books))
    ctx.count("library loans", len(loans))
    ctx.count("books out now", sum(1 for l in loans if l[8] == "issued"))


# ── profiles ──────────────────────────────────────────────────────────────────
def _profiles(ctx: Ctx, roster, riders, boarders) -> None:
    last = {}
    for r in roster:
        last[r["id"]] = r                          # ordered by year: the last placement wins
    rows = []
    for stu, r in last.items():
        key = (stu, r["year"])
        prof = {"transportRequired": "No", "transportRoute": "", "busNo": "",
                "hostelRequired": "No", "hostelName": "", "hostelRoom": ""}
        if key in boarders:
            b = boarders[key]
            prof.update(hostelRequired="Yes", hostelName=HOSTEL, hostelRoom=f"{b['room']['block']} {b['room']['no']}")
        elif key in riders:
            ri, _stop = riders[key]
            prof.update(transportRequired="Yes", transportRoute=ROUTES[ri][0], busNo=VEHICLES[ROUTES[ri][1]][1])
        rows.append((Jsonb(prof), stu))
    ctx.cur.executemany("UPDATE students SET profile = profile || %s WHERE id=%s", rows)
