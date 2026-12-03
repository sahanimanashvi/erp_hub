"""Principal BUG-353 / TEST 2 BUG-036, round 7: drop-off times for the way home.

The owner's call: a route's stops get a drop-off time each (the school to home
run) beside the morning pickup time. Transport Setup's Routes step and Assign
Stoppage To Route set it; the assignment screens read "Pickup: <stop> at <time>
/ Drop: <stop> at <time>"; the parent's Bus Tracker shows the drop-off time.
The API side is in backend/erp-service/tests/test_sheet_r7_transport_drop_times.py.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
PRIN = WEB / "app" / "(principal)" / "app" / "(app)"
SETUP = WEB / "portals" / "principal" / "components" / "transport-setup"
ROUTES = (SETUP / "RoutesStage.tsx").read_text()
STAGE = (SETUP / "StudentsStage.tsx").read_text()
SETUP_PAGE = (PRIN / "transport-setup" / "page.tsx").read_text()
STOPPAGE = (PRIN / "transport" / "assign-stoppage" / "page.tsx").read_text()
ASSIGN = (PRIN / "transport" / "assign-student" / "page.tsx").read_text()
PAGE = (PRIN / "transport" / "page.tsx").read_text()
MODAL = PAGE[PAGE.index("function AssignModal("):]
PARENT = (WEB / "app" / "(parent)" / "parent" / "(app)" / "transport" / "page.tsx").read_text()
RULES = (WEB / "portals" / "principal" / "lib" / "transport-rules.ts").read_text()
TYPES = (ERP / "packages" / "shared-api" / "src" / "types.ts").read_text()
STOPLINE = (ERP / "packages" / "shared-ui" / "src" / "components" / "bus-track.tsx").read_text()


def test_the_stop_type_carries_a_drop_time_and_the_save_its_warnings():
    assert "export interface TransportStop { name: string; time?: string | null; drop_time?: string | null;" in TYPES
    route = TYPES[TYPES.index("export interface TransportRoute {"):]
    assert "warnings?: string[];" in route[:route.index("}")]


def test_transport_setup_routes_step_has_a_drop_off_time_per_stop():
    assert '{key === "routes" && <RoutesStage' in SETUP_PAGE
    # Each stop on the route: its pickup time and its drop-off time.
    assert "aria-label={`Pickup time at ${s.name}`}" in ROUTES
    assert "aria-label={`Drop-off time at ${s.name}`}" in ROUTES
    assert 'value={s.drop_time ?? ""}' in ROUTES
    assert "drop_time: e.target.value || null" in ROUTES
    # Adding a stop takes both.
    assert '<Field label="Drop-off time" optional' in ROUTES
    assert "{ name: pick, time: time || null, drop_time: dropTime || null }" in ROUTES
    # Reloaded on edit: the stop objects are copied whole, drop_time included.
    assert "setStops((r.stops ?? []).map((s) => ({ ...s })));" in ROUTES
    # The saved route's list says both times.
    assert "drop-off ${s.drop_time}" in ROUTES


def test_transport_setup_shows_what_the_api_warns():
    assert "setWarnings(saved?.warnings ?? []);" in ROUTES
    assert "data-drop-warnings" in ROUTES and "Route saved. {warnings.join(\" \")}" in ROUTES


def test_assign_stoppage_to_route_takes_and_keeps_a_drop_off_time():
    assert 'aria-label="Drop-off Time"' in STOPPAGE
    assert "drop_time: s.drop_time ?? null" in STOPPAGE  # reloaded with the route
    assert "{ name: pick, time: time || null, drop_time: dropTime || null }" in STOPPAGE
    assert "Drop-off {s.drop_time}" in STOPPAGE
    assert "setWarnings(saved?.warnings ?? []);" in STOPPAGE


def test_the_trip_line_names_both_stops_with_their_times():
    assert "export function tripLines(" in RULES
    assert "pickup: `Pickup: ${pickup}${pt ? ` at ${pt}` : \"\"}`" in RULES
    assert "drop: `Drop: ${dropName}${dt ? ` at ${dt}` : \"\"}`" in RULES
    # The pickup reads the stop's morning time, the drop its drop-off time.
    assert "const pt = at(pickup)?.time;" in RULES and "const dt = at(dropName)?.drop_time;" in RULES


def test_assign_student_to_route_reads_pickup_and_drop_with_times():
    assert "tripLines(route.stops, stop, dropStop)" in ASSIGN
    assert "{trip.pickup} / {trip.drop}" in ASSIGN and "data-trip-summary" in ASSIGN
    assert 'stopOption(s, "pickup")' in ASSIGN and 'stopOption(s, "drop")' in ASSIGN
    # The change-stops box says it too.
    assert "tripLines(stops, editStops.stop, editStops.drop)" in ASSIGN
    # Still "Pickup" and "Drop", as the tester asked (TEST 2 BUG-036).
    assert "Drop-off" not in ASSIGN + MODAL + STAGE


def test_routes_and_assignments_and_the_setup_students_step_say_it_too():
    assert "tripLines(stops, stop, dropStop)" in MODAL and "{trip.pickup} / {trip.drop}" in MODAL
    assert 'stopOption(s, "drop")' in MODAL
    assert "tripLines(route.stops, stop, dropStop)" in STAGE and "data-trip-summary" in STAGE
    assert 'label: stopOption(s, "drop")' in STAGE
    # The route cards on Routes & Assignments show each stop's drop time.
    assert "drop ${s.drop_time}" in PAGE


def test_the_parent_sees_the_drop_off_time():
    assert "const myDrop = route?.stops.find((s) => s.name === (plan?.drop_stop_name ?? plan?.stop_name))" in PARENT
    assert "Drop-off at {myDrop.name}: {myDrop.drop_time}" in PARENT
    assert "${myDrop.drop_time ? ` at ${myDrop.drop_time}` : \"\"}" in PARENT
    # On the live stop line as well.
    assert "drop-off {stops[i]!.drop_time}" in STOPLINE
