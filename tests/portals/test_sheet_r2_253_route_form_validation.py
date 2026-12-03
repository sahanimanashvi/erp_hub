"""Principal BUG-253 (re-test failed): Routes & Assignments' New Route took garbage.

After the first fix a route could still be named "@@1" or "x", a stop line
could be "!!" or "1", stops could run backwards in time, a route could be made
with no stops at all, and the bus list offered vehicles saved before the
registration rule. Now: names are words (the shared nameProblem), stop times go
forward, a route has at least two stops, only buses with a real registration are
offered (with their seats), the fare is required and 0 to 1,00,000. erp-service
holds the same (transport_rules.check_route, and the bus must be on Manage
Vehicle). Manage Transport Route and the Setup wizard's Routes step got the same
name and time checks.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
PAGE = (WEB / "app" / "(principal)" / "app" / "(app)" / "transport" / "page.tsx").read_text()
ROUTE_PAGE = (WEB / "app" / "(principal)" / "app" / "(app)" / "transport" / "route" / "page.tsx").read_text()
STAGE = (WEB / "portals" / "principal" / "components" / "transport-setup" / "RoutesStage.tsx").read_text()
RULES = (ERP / "backend" / "erp-service" / "app" / "transport_rules.py").read_text()
API = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "transport.py").read_text()
MODAL = PAGE[PAGE.index("function RouteModal("):PAGE.index("function AssignModal(")]
PARSE = PAGE[PAGE.index("function parseStopLines("):PAGE.index("function RouteModal(")]


def test_new_route_names_and_stops_are_words():
    assert 'nameProblem(f.name, "Route name", 128)' in MODAL
    assert 'nameProblem(name, "Stop name")' in PARSE


def test_stops_go_forward_and_there_are_at_least_two():
    assert "rawTime <= last.time" in PARSE
    assert "stops.length < 2" in PARSE


def test_only_real_buses_are_offered_with_their_seats():
    assert "!vehicleNoProblem(String(v.data.number ?? \"\"))" in MODAL
    assert "{b.seats ? ` · ${b.seats} seats` : \"\"}" in MODAL


def test_the_fare_is_required_and_capped():
    assert 'if (f.fare === "") return setErr(' in MODAL
    assert "Number(f.fare) > FARE_MAX" in MODAL


def test_the_other_route_forms_check_names_too():
    assert 'nameProblem(f.name, "Route Name", 128)' in ROUTE_PAGE
    assert 'nameProblem(f.from, "Route From")' in ROUTE_PAGE and 'nameProblem(f.to, "Route To")' in ROUTE_PAGE
    assert 'nameProblem(f.name, "Route name", 128)' in STAGE
    assert "s.time <= last.time" in STAGE


def test_the_api_holds_the_same():
    assert "name_problem(n, what, max_len=max_len)" in RULES
    assert "stops are listed in the order the bus reaches them" in RULES
    assert "pick it from Manage Vehicle" in RULES
    assert "await _assert_vehicle_on_file(db, data.get(\"vehicle_no\"))" in API
