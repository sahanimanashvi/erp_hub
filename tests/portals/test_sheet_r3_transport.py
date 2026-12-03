"""Principal sheet TEST 2, Transport & Tracking: BUG-036, BUG-042, BUG-043.

BUG-036: Assign Student To Route asked for a "Stoppage"; it asks for a Pickup
stop and a Drop stop, both required, on all three screens that assign a seat
(Assign Student To Route, Routes & Assignments' Assign, the Setup wizard). The
drop is stored in transport_assignments.drop_stop_name (migration 0085, on
main); no new migration.

BUG-042 / BUG-043: Add a driver held Aadhaar to 12 digits and the licence to
2 letters + 13 digits already; the boxes now also refuse other characters and
extra length, a licence typed "MH-14 2011/0012345" is one code, and the age is
18 to 70 (it was 18 to 100). Both driver forms share transport-rules.ts;
erp-service's record_rules.check_driver holds the same and stores the
normalised licence and Aadhaar.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)" / "transport"
ASSIGN = (APP / "assign-student" / "page.tsx").read_text()
PAGE = (APP / "page.tsx").read_text()
DRIVER = (APP / "driver" / "page.tsx").read_text()
SETUP = WEB / "portals" / "principal" / "components" / "transport-setup"
STAGE = (SETUP / "StudentsStage.tsx").read_text()
MASTER = (SETUP / "MasterStage.tsx").read_text()
RULES_TS = (WEB / "portals" / "principal" / "lib" / "transport-rules.ts").read_text()
RULES_PY = (ERP / "backend" / "erp-service" / "app" / "record_rules.py").read_text()
MODAL = PAGE[PAGE.index("function AssignModal("):]


def test_036_the_forms_ask_for_pickup_and_drop():
    assert "<Lbl req>Pickup Stop</Lbl>" in ASSIGN and "<Lbl req>Drop Stop</Lbl>" in ASSIGN
    assert "Stoppage</Lbl>" not in ASSIGN
    assert '<Field label="Pickup stop" req>' in MODAL and '<Field label="Drop stop" req>' in MODAL
    assert '<Field label="Pickup stop">' in STAGE and '<Field label="Drop stop">' in STAGE
    assert "Boarding" not in ASSIGN + MODAL + STAGE and "Drop-off" not in ASSIGN + MODAL + STAGE


def test_036_both_stops_are_required():
    assert 'if (!dropStop) return setError("Please select the drop stop.")' in ASSIGN
    assert 'if (!dropStop) return setErr("Pick the drop stop.")' in MODAL
    assert 'if (!dropStop) return setError("Choose the drop stop.")' in STAGE
    assert 'if (!editing.drop) return setError("Choose the drop stop.")' in STAGE
    assert "!editStops.drop" in ASSIGN


def test_036_the_list_shows_pickup_and_drop():
    assert "<th className=\"px-4 py-3\">Pickup / Drop</th>" in ASSIGN
    # Through tripLines since round 7 ("Pickup: <stop> at <time>").
    assert "tripLines(routes.find((x) => x.id === r.route_id)?.stops, r.stop_name, r.drop_stop_name)" in ASSIGN
    assert "pickup: `Pickup: ${pickup}" in RULES_TS


def test_042_043_rules_are_shared_by_both_driver_forms():
    for src in (DRIVER, MASTER):
        assert "driverAgeProblem" in src and "licenceProblem" in src and "aadhaarProblem" in src
        assert "LICENCE_INPUT_MAX" in src
    assert "18 to 100" not in DRIVER + MASTER


def test_042_043_the_boxes_take_only_what_fits():
    assert 'setAge(e.target.value.replace(/\\D/g, "").slice(0, String(DRIVER_AGE_MAX).length))' in DRIVER
    assert 'setAadhaar(e.target.value.replace(/[^\\d ]/g, "").slice(0, 14))' in DRIVER
    assert ".replace(/[^A-Z0-9 .\\/-]/g, \"\")" in DRIVER
    assert 'allow: /[0-9 ]/, maxLength: 14' in MASTER
    assert "min: DRIVER_AGE_MIN, max: DRIVER_AGE_MAX" in MASTER


def test_042_043_web_and_api_hold_the_same_shapes():
    assert "export const DRIVER_AGE_MIN = 18;" in RULES_TS and "export const DRIVER_AGE_MAX = 70;" in RULES_TS
    assert "DRIVER_AGE_MIN, DRIVER_AGE_MAX = 18, 70" in RULES_PY
    assert 'replace(/[\\s.\\/-]/g, "")' in RULES_TS
    assert 're.sub(r"[\\s\\-/.]", "", str(v or "")).upper()' in RULES_PY
    assert "/^[A-Z]{2}\\d{13}$/" in RULES_TS and '_LICENCE = re.compile(r"[A-Z]{2}[0-9]{13}")' in RULES_PY
