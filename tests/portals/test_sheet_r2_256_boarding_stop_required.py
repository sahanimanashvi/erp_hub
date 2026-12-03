"""Principal BUG-256 (re-test failed): a student assigned with no boarding stop.

The first fix asked for a stop only when the route had stops, and a follow-up
made the API accept a blank stop, so a student could still be put on a route
with nowhere to board: pick a route with no stops, or send no stop. Every
assignment now names one of the route's stops, on Assign Student To Route,
Routes & Assignments and Transport Setup, and erp-service refuses a blank stop
and a route without stops (transport_rules.require_boarding_stop).
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
ASSIGN = (WEB / "app" / "(principal)" / "app" / "(app)" / "transport" / "assign-student" / "page.tsx").read_text()
PAGE = (WEB / "app" / "(principal)" / "app" / "(app)" / "transport" / "page.tsx").read_text()
STAGE = (WEB / "portals" / "principal" / "components" / "transport-setup" / "StudentsStage.tsx").read_text()
API = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "transport.py").read_text()
RULES = (ERP / "backend" / "erp-service" / "app" / "transport_rules.py").read_text()


def test_assign_student_requires_a_stop_on_every_route():
    submit = ASSIGN[ASSIGN.index("function submit()"):ASSIGN.index("const routeName = ")]
    assert "if ((route?.stops?.length ?? 0) === 0) return setError(" in submit
    # Asked for as the pickup stop since Principal BUG-036.
    assert 'if (!stop) return setError("Please select the pickup stop.")' in submit
    assert "<Lbl req>Pickup Stop</Lbl>" in ASSIGN
    # The old optional-when-no-stops label is gone.
    assert "<Lbl req={(route?.stops?.length ?? 0) > 0}>Stoppage</Lbl>" not in ASSIGN
    assert "disabled={assign.isPending || (!!route && (route.stops?.length ?? 0) === 0)}" in ASSIGN


def test_routes_and_assignments_requires_it_too():
    modal = PAGE[PAGE.index("function AssignModal("):]
    assert 'if (stops.length === 0) return setErr(' in modal
    assert 'if (!stop) return setErr("Pick the pickup stop.")' in modal
    assert "stop_name: stop," in modal


def test_the_setup_wizard_requires_it_too():
    assert "if ((r?.stops?.length ?? 0) === 0) return setError(" in STAGE
    assert 'if (!stop) return setError("Choose the pickup stop.")' in STAGE


def test_the_api_refuses_a_blank_stop_and_a_route_without_stops():
    assert "stop_name = require_boarding_stop(route.stops, body.stop_name)" in API
    fn = RULES[RULES.index("def require_boarding_stop("):RULES.index("def usable_seats(")]
    assert "This route has no stops yet" in fn
    assert "Pick the stop where the student boards" in fn
