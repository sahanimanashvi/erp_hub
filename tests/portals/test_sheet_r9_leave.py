"""Bug sheet round 9 (Principal Portal), HR & Payroll - Leave.

BUG-90: one date format, "26 Nov 2026", through packages/shared-api dates.ts on
every leave screen (principal, teacher), as the parent portal's default already reads.
BUG-91: each request on Leave and Approve Leave shows the employee's taken and left days.
BUG-92/97: Assign Leave and Add Employee Leave are buttons + forms on the Leave page;
their menu items are gone (old addresses still render the same forms).
BUG-93: unpaid leave has a balance on Leave Assign.
BUG-94: the assign table is keyed by employee, so picking another one reloads it.
BUG-95: the teacher's tiles read their own Leave Assign count (GET /leave/mine/balance).
BUG-96/98: no leave form takes a past date.
The server side is erp-service tests/test_sheet_r9_leave.py.
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
STAFF = WEB / "app" / "(staff)" / "staff" / "(app)"
PARENT = WEB / "app" / "(parent)" / "parent" / "(app)"
COMP = WEB / "portals" / "principal" / "components"
LEAVE = COMP / "leave"
SIDEBAR = COMP / "shell" / "Sidebar.tsx"
DATES = ERP / "packages" / "shared-api" / "src" / "dates.ts"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def _node(expr: str):
    script = f"import {{ fmtDay, fmtDayTime, fmtDayRange }} from {json.dumps(str(DATES))};console.log(JSON.stringify({expr}));"
    out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_bug_90_one_format_dd_mon_yyyy() -> None:
    assert _node('[fmtDay("2026-11-26"), fmtDay("2026-09-05"), fmtDay(""), fmtDay("2026-11-26", {year: false})]') == [
        "26 Nov 2026", "05 Sep 2026", "—", "26 Nov"]
    assert _node('[fmtDayRange("2026-11-26", "2026-11-26"), fmtDayRange("2026-11-26", "2026-11-28"), '
                 'fmtDayRange("2026-12-30", "2027-01-02")]') == [
        "26 Nov 2026", "26 Nov – 28 Nov 2026", "30 Dec 2026 – 02 Jan 2027"]
    assert _node('fmtDayTime(new Date(2026, 10, 26, 14, 5))') == "26 Nov 2026, 02:05 pm"


def test_bug_90_leave_screens_format_through_the_shared_helper() -> None:
    assert 'export * from "./dates";' in _r(ERP / "packages" / "shared-api" / "src" / "index.ts")
    leave = _r(APP / "leave" / "page.tsx")
    assert "{fmtDayRange(l.from_date, l.to_date)}" in leave and "{l.from_date} →" not in leave
    approve = _r(APP / "employee-leave" / "approve-leave" / "page.tsx")
    assert "{fmtDayRange(r.from_date, r.to_date)}" in approve and "toLocaleDateString" not in approve
    apply = _r(APP / "employee-leave" / "apply-leave" / "page.tsx")
    assert "fmtDay(d)" in apply and "toLocaleDateString" not in apply
    staff = _r(STAFF / "leave" / "page.tsx")
    assert "{fmtDayRange(r.from_date, r.to_date)}" in staff and "toLocaleDateString" not in staff
    # The parent portal reads the same by default (App Preferences, PP-059).
    assert '"app.dateFormat": "DD Mon YYYY"' in _r(WEB / "portals" / "parent" / "lib" / "preferences.ts")


def test_bug_92_97_forms_open_from_buttons_on_the_leave_page() -> None:
    leave = _r(APP / "leave" / "page.tsx")
    assert 'onClick={() => setForm("assign")}' in leave and 'onClick={() => setForm("add")}' in leave
    assert "<LeaveAssignForm notify={showToast} />" in leave
    assert '<AddEmployeeLeaveForm notify={showToast} onDone={() => setForm("")} />' in leave
    side = _r(SIDEBAR)
    assert 'label: "Leave Assign"' not in side and 'label: "Add Leave"' not in side
    assert '"/employee-leave/leave-assign": "/leave",' in side
    assert '"/employee-leave/add-leave": "/leave",' in side
    # The old addresses render the same forms, not copies of them.
    assert "<LeaveAssignForm notify={notify} />" in _r(APP / "employee-leave" / "leave-assign" / "page.tsx")
    assert "<AddEmployeeLeaveForm notify={notify} />" in _r(APP / "employee-leave" / "add-leave" / "page.tsx")


def test_bug_91_requests_show_taken_and_left() -> None:
    for page in (APP / "leave" / "page.tsx", APP / "employee-leave" / "approve-leave" / "page.tsx"):
        src = _r(page)
        assert "api.leaveBalances()" in src, page
        assert "<LeaveBalanceNote balances=" in src, page
        assert 'queryKey: ["leave-balances"]' in src, page
    note = _r(LEAVE / "bits.tsx")
    assert "{b.taken}</span> taken" in note and "left of {b.assigned}" in note


def test_bug_93_unpaid_leave_has_a_balance() -> None:
    form = _r(LEAVE / "LeaveAssignForm.tsx")
    assert '{blank ? "—" : balance}' in form
    assert "t.paid && !blank" not in form


def test_bug_94_the_table_is_keyed_by_the_employee() -> None:
    form = _r(LEAVE / "LeaveAssignForm.tsx")
    assert "key={selected.id}" in form
    # Counts start from the chosen employee's saved doc, not an effect that
    # could leave the previous one's numbers on screen.
    assert "useEffect" not in form
    assert "useState<Record<string, string>>(() =>" in form


def test_bug_95_teacher_tiles_read_their_own_assigned_count() -> None:
    staff = _r(STAFF / "leave" / "page.tsx")
    assert "api.myLeaveBalance()" in staff
    assert "mine(code)?.assigned ??" in staff
    api = _r(ERP / "packages" / "shared-api" / "src" / "endpoints.ts")
    assert '"/api/erp/hr/leave/mine/balance"' in api and "/api/erp/hr/leave/balances" in api
    assert "api.myLeaveBalance()" in _r(APP / "employee-leave" / "apply-leave" / "page.tsx")


def test_bug_96_98_no_leave_form_takes_a_past_date() -> None:
    apply = _r(APP / "employee-leave" / "apply-leave" / "page.tsx")
    assert "min={earliest}" in apply and "firstDayProblem(fromDate, hours)" in apply
    add = _r(LEAVE / "AddEmployeeLeaveForm.tsx")
    # Unless the office ticks "Record past leave" (round 10, test_sheet_r10_hr.py).
    assert "min={earliest}" in add and "const earliest = backdated ? floor : today;" in add
    assert "fromDate < today && !backdated" in add
    # Teacher and parent forms already did (Teacher BUG-016, Parent BUG-04).
    assert "min={earliest}" in _r(STAFF / "leave" / "page.tsx")
    assert "min={earliest}" in _r(PARENT / "leave-requests" / "page.tsx")
