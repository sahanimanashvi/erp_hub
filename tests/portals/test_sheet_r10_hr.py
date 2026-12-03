"""Bug sheet round 10 (Principal Portal), HR.

BUG-21: Employee Payroll Details, "UAN and PAN mandatory". PAN is starred and
required for every employee (was: while TDS is ticked), on web and the Android
app, with its ABCDE1234F shape still checked. UAN stays required while PF
applies and now says so next to the box ("Required when PF applies").
BUG-98: Add Employee Leave has a "Record past leave" tick, off by default. Only
with it may the from date be a past day, back to the start of the current
session (said on the form); the request then carries `backdated: true`. The
teacher's, parent's and the principal's own Apply Leave forms still refuse a
past day. The server side is erp-service tests/test_sheet_r10_hr.py.
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[3]
ERP = ROOT / "ERP_SMS"
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
STAFF = WEB / "app" / "(staff)" / "staff" / "(app)"
PARENT = WEB / "app" / "(parent)" / "parent" / "(app)"
DETAILS = (APP / "employee-salary" / "payroll-details" / "page.tsx").read_text(encoding="utf-8")
PROBLEM = DETAILS[DETAILS.index("function problem()"):DETAILS.index("const save = useMutation")]
APP_SCREEN = (ROOT / "mobile" / "skolar_app" / "lib" / "features" / "payroll_hr" / "payroll_details_screen.dart").read_text(encoding="utf-8")
ADD = WEB / "portals" / "principal" / "components" / "leave" / "AddEmployeeLeaveForm.tsx"
FORM = ADD.read_text(encoding="utf-8")
API = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "hr.py").read_text(encoding="utf-8")
ENDPOINTS = (ERP / "packages" / "shared-api" / "src" / "endpoints.ts").read_text(encoding="utf-8")


# ---- BUG-21 -------------------------------------------------------------------

def test_pan_is_starred_for_every_employee() -> None:
    assert "const needPan = true;" in DETAILS
    assert 'appliesTo(draft.statutory, "tds")' not in DETAILS
    assert '<ReqField label="PAN" required={needPan} hint="Required for every employee: 5 letters, 4 digits and a letter, like ABCPE1234F.">' in DETAILS
    assert "aria-required={needPan}" in DETAILS and "miss(needPan, draft.statutory.pan)" in DETAILS


def test_save_is_refused_without_a_pan_and_the_format_is_still_checked() -> None:
    assert "if (needPan && !s.pan) return \"Enter the employee's PAN: it is required for every employee" in PROBLEM
    assert 'if (st("pan") && s.pan && !PAN_SHAPE.test(s.pan))' in PROBLEM
    assert "const PAN_SHAPE = /^[A-Z]{5}\\d{4}[A-Z]$/;" in DETAILS
    assert "TDS applies to this employee, so enter their PAN" not in DETAILS


def test_uan_says_required_when_pf_applies() -> None:
    assert 'const needUan = appliesTo(draft.statutory, "pf");' in DETAILS
    assert '<ReqField label="UAN (12 digits)" required={needUan} hint={needUan ? "Required when PF applies:' in DETAILS
    assert '"Required when PF applies. Not needed while PF is unticked below."' in DETAILS
    assert 'if (needUan && !s.uan) return "PF applies to this employee' in PROBLEM


def test_the_android_app_requires_the_pan_too() -> None:
    assert "_field(_pan, 'PAN *'," in APP_SCREEN
    assert "helper: 'Required for every employee'," in APP_SCREEN
    assert "if (_pan.text.trim().isEmpty) return 'Enter the employee\\'s PAN" in APP_SCREEN
    assert "_applies('tds') && _pan" not in APP_SCREEN
    assert "helper: _applies('pf') ? 'Required when PF applies'" in APP_SCREEN


# ---- BUG-98 -------------------------------------------------------------------

def test_the_record_past_leave_tick_is_off_by_default() -> None:
    assert "const [backdated, setBackdated] = useState(false);" in FORM
    assert 'data-testid="record-past-leave"' in FORM and "Record past leave" in FORM
    # Unticked, the from date starts today, as round 9 had it.
    assert "const earliest = backdated ? floor : today;" in FORM
    assert "min={earliest}" in FORM
    assert 'if (fromDate < today && !backdated) return notify("Leave cannot start on a past date.' in FORM


def test_the_form_says_how_far_back_and_holds_it() -> None:
    assert "the from date can go back to ${fmtDay(floor)}, the start of the current session." in FORM
    assert "if (fromDate < floor) return notify(" in FORM
    assert 'queryKey: ["academic-years"]' in FORM and "find((y) => y.is_current)?.start_date" in FORM


def test_the_request_carries_the_flag_only_for_a_past_day() -> None:
    assert "...(backdated && fromDate < today ? { backdated: true } : {})," in FORM
    assert "backdated?: boolean;" in ENDPOINTS
    assert "if not body.backdated:" in API and "backdated_floor(await _current_session_start(db), today)" in API


def test_unticking_clears_a_past_day() -> None:
    assert 'if (!on && fromDate && fromDate < today) { setFromDate(""); setToDate(""); }' in FORM


def test_self_service_forms_still_refuse_a_past_day() -> None:
    assert "firstDayProblem(fromDate, hours)" in (APP / "employee-leave" / "apply-leave" / "page.tsx").read_text(encoding="utf-8")
    for page in (STAFF / "leave" / "page.tsx", PARENT / "leave-requests" / "page.tsx"):
        src = page.read_text(encoding="utf-8")
        assert "min={earliest}" in src, page
        assert "backdated" not in src, page


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_the_floor_matches_the_api(tmp_path: pathlib.Path) -> None:
    # Pull backdatedFloor out of the component (which imports React) and run it alone.
    start = FORM.index("export function backdatedFloor(")
    fn = tmp_path / "floor.ts"
    fn.write_text(FORM[start:FORM.index("\n}\n", start) + 3], encoding="utf-8")

    def floor(session_start: str | None, today: str) -> str:
        script = (f"import {{ backdatedFloor }} from {json.dumps(str(fn))};"
                  f"console.log(JSON.stringify(backdatedFloor({json.dumps(session_start)}, {json.dumps(today)})));")
        out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
                             capture_output=True, text=True, check=True)
        return json.loads(out.stdout)

    assert floor("2026-04-01", "2026-11-27") == "2026-04-01"
    assert floor(None, "2026-11-27") == "2026-01-01"
    assert floor("2027-04-01", "2026-11-27") == "2026-01-01"
