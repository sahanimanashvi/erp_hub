"""Principal bug sheet, round 6, HR and payroll rows that failed their re-test.

BUG-32 / BUG-35  Employee Payroll Details: "there is no mandatory icon", "first
                 we have to make the UAN mandatory". Round 2 starred UAN / ESIC
                 IP only while the PF / ESI tick was on, and a tick never set
                 followed the school's Payroll Rules switch, which is off by
                 default: so on the tester's school the form opened with PF and
                 ESI unticked and no star anywhere. Now a scheme applies unless it
                 is unticked for the employee, as the payroll run deducts it
                 (hr._slip_input), so UAN, ESIC IP and PAN open starred and are
                 required; unticking the scheme is the way out. API and Android
                 app agree.
BUG-34           Same form, same note: PAN now opens starred too (TDS applies).
TEST 2 BUG-020   No Select all on the bulk salary form: fixed on main by PR #1088
                 (Assign Salary Structure, reached from Payroll Details > "Assign
                 salary to many"); it was not deployed when the sheet was
                 re-tested. Asserted here so it stays.
TEST 2 BUG-045   Employee email change did not reach the login: PR #1096 moved a
                 linked login; round 6 also finds an unlinked one by address
                 (erp-service test_sheet_r6_045_unlinked_staff_login.py) and the
                 Employee Search toast says so.
"""

from __future__ import annotations

import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[3]
ERP = ROOT / "ERP_SMS"
APP = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)"
DETAILS = (APP / "employee-salary" / "payroll-details" / "page.tsx").read_text(encoding="utf-8")
PROBLEM = DETAILS[DETAILS.index("function problem()"):DETAILS.index("const save = useMutation")]
API = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "payroll_files.py").read_text(encoding="utf-8")
HR = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "hr.py").read_text(encoding="utf-8")
APP_SCREEN = (ROOT / "mobile" / "skolar_app" / "lib" / "features" / "payroll_hr" / "payroll_details_screen.dart").read_text(encoding="utf-8")


# ---- BUG-32 / 34 / 35 ------------------------------------------------------

def test_a_scheme_never_set_applies_so_the_form_opens_starred() -> None:
    fn = DETAILS[DETAILS.index("function appliesTo("):DETAILS.index("/** A PAN's shape")]
    assert "return st[k] !== false;" in fn
    # The school's switch no longer decides the tick (it is off by default).
    assert "rules[k]?.enabled" not in fn and "rules: Rules" not in fn
    for need, k in (("needUan", "pf"), ("needEsic", "esi")):
        assert f'const {need} = appliesTo(draft.statutory, "{k}");' in DETAILS
    # PAN no longer follows the TDS tick: every employee needs one (round 10, BUG-21).
    assert "const needPan = true;" in DETAILS
    assert '<ReqField label="UAN (12 digits)" required={needUan}' in DETAILS
    assert '<ReqField label="ESIC IP number" required={needEsic}' in DETAILS
    assert '<ReqField label="PAN" required={needPan}' in DETAILS
    assert "Each applies unless unticked here." in DETAILS


def test_the_starred_boxes_are_never_saved_empty() -> None:
    assert 'if (needUan && !s.uan) return "PF applies to this employee' in PROBLEM
    assert 'if (needEsic && !s.esic_no) return "ESI applies to this employee' in PROBLEM
    assert "if (needPan && !s.pan) return \"Enter the employee's PAN" in PROBLEM


def test_the_api_and_the_payroll_run_agree_on_never_set() -> None:
    fn = API[API.index("def applies("):API.index("async def _check_details(")]
    assert 'return st.get(key) is not False' in fn
    assert "merged_rules" not in API
    # The run deducts each scheme unless it is switched off for the employee.
    assert "flag = lambda k: st.get(k) is not False" in HR


def test_the_android_app_stars_and_requires_the_same_boxes() -> None:
    assert "bool _applies(String k) => _st[k] != false;" in APP_SCREEN
    assert "_applies('pf') ? 'UAN (12 digits) *'" in APP_SCREEN
    assert "_applies('esi') ? 'ESIC IP number *'" in APP_SCREEN
    assert "_field(_pan, 'PAN *'," in APP_SCREEN  # every employee (round 10, BUG-21)
    assert "final why = _missing();" in APP_SCREEN


# ---- TEST 2 BUG-020 ----------------------------------------------------------

def test_the_bulk_salary_form_from_payroll_details_has_select_all() -> None:
    assert '<Link href="/employee-salary/assign-structure"' in DETAILS and "Assign salary to many" in DETAILS
    assign = (APP / "employee-salary" / "assign-structure" / "page.tsx").read_text(encoding="utf-8")
    assert 'aria-label="Select all employees shown"' in assign
    assert "Assign Salary Structure to Employees" in assign
    assert "{ids.length} of {active.length} selected" in assign
    assert "alsoIds" not in assign  # the old one-employee-plus-extras form


# ---- TEST 2 BUG-045 ----------------------------------------------------------

def test_employee_search_edit_sends_the_email_and_reports_the_moved_login() -> None:
    page = (APP / "staff" / "page.tsx").read_text(encoding="utf-8")
    form = (APP / "staff" / "AddTeacherForm.tsx").read_text(encoding="utf-8")
    assert "onSubmit={(v) => updateMut.mutate({ id: editing.id, body: toCreatePayload(v) })}" in page
    assert "email: v.email.trim() || null," in form
    assert 'return { moved: !!after && after !== before ? after : "" };' in page
    sle = (ERP / "backend" / "erp-service" / "app" / "staff_login_email.py").read_text(encoding="utf-8")
    assert "await _login_by_address(db, row, school_id)" in sle
