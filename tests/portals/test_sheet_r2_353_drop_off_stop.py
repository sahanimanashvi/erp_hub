"""Principal BUG-353 (re-test failed): no drop-off stop for students on a route.

The first fix let a drop-off stop be chosen only while adding a student, on two
of the three screens that assign one: a student already on a route could not
be given one without being removed and added again, and Routes & Assignments'
Assign had no drop-off box. Now the drop-off stop starts as the boarding stop
(and follows it until picked on its own) on all three screens, the lists say
where each student gets off, and a student already assigned has a "Change
stops" action on Assign Student To Route and in Transport Setup. It is stored in
transport_assignments.drop_stop_name (migration 0085, already on main); no new
migration.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
ASSIGN = (WEB / "app" / "(principal)" / "app" / "(app)" / "transport" / "assign-student" / "page.tsx").read_text()
PAGE = (WEB / "app" / "(principal)" / "app" / "(app)" / "transport" / "page.tsx").read_text()
STAGE = (WEB / "portals" / "principal" / "components" / "transport-setup" / "StudentsStage.tsx").read_text()
RULES = (WEB / "portals" / "principal" / "lib" / "transport-rules.ts").read_text()


def test_the_drop_off_follows_the_boarding_stop_until_picked():
    assert "const pickStop = (v: string) => { setStop(v); if (!dropTouched) setDropStop(v);" in ASSIGN
    assert "const pickStop = (v: string) => { setStop(v); if (!dropTouched) setDropStop(v); };" in STAGE


def test_an_assigned_student_can_have_their_stops_changed():
    assert "Change ${r.student_name}'s stops" in ASSIGN
    assert "const saveStops = useMutation(" in ASSIGN
    assert 'drop_stop_name: e.drop && e.drop !== e.stop ? e.drop : undefined' in ASSIGN
    assert "Change ${a.student_name}'s stops" in STAGE
    assert "const saveStops = async () =>" in STAGE


def test_routes_and_assignments_asks_for_it_too():
    modal = PAGE[PAGE.index("function AssignModal("):]
    assert '<Field label="Drop stop" req>' in modal  # named Drop since Principal BUG-036
    assert "drop_stop_name: dropStop && dropStop !== stop ? dropStop : undefined" in modal


def test_the_lists_say_where_they_get_off():
    # "Pickup: … / Drop: …" since Principal BUG-036; no drop stop means the pickup.
    # Since round 7 both lists say it through tripLines, with the stops' times.
    assert "tripLines(routes.find((x) => x.id === r.route_id)?.stops, r.stop_name, r.drop_stop_name)" in ASSIGN
    assert "tripLines(route?.stops, a.stop_name, a.drop_stop_name)" in STAGE
    assert "const dropName = drop || pickup;" in RULES and "drop: `Drop: ${dropName}" in RULES
