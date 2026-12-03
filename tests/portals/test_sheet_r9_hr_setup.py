"""Bug sheet round 9 (Principal Portal), HR & Payroll set-up.

BUG-74/75: Department has no Address field and no Created From/To filter.
BUG-80: Salary Structure's heads list closes once a head is picked (and on a
click outside). BUG-81: each structure in the list has Edit.
BUG-82: Loss of pay is no longer offered on Payroll Rules (shown only while a
school still has it saved on, so it can be switched off).
BUG-83: only a rule's switch toggles it, not its whole tile.
BUG-84: a PF / ESI / PT / TDS head the rules calculate is not offered in a
structure, and Assign Salary Structure leaves one out of the deductions.
BUG-85: Assign Salary Structure shows what the rules deduct, from the server.
BUG-86: Pay Scales has Delete. BUG-87: a work deadline cannot be in the past.
BUG-88: Duty Monitoring picks Staff from the roster.

Server side: backend/erp-service/tests/test_sheet_r9_hr_setup.py.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
SAL = APP / "employee-salary"
LIB = WEB / "portals" / "principal" / "lib"
API = ERP / "packages" / "shared-api" / "src"
BACK = ERP / "backend" / "erp-service" / "app"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def test_department_has_no_address_or_created_filter() -> None:
    src = _r(APP / "staff" / "department" / "page.tsx")
    assert 'key: "address"' not in src
    assert "dateFilter={false}" in src


def test_structure_heads_list_closes_after_a_pick() -> None:
    src = _r(SAL / "salary-structure" / "page.tsx")
    toggle = src[src.index("const toggleHead"):src.index("function resetForm")]
    assert "setHeadsOpen(false)" in toggle
    assert 'document.addEventListener("mousedown", onDown)' in src
    assert "ref={headsRef}" in src


def test_structure_list_has_edit() -> None:
    src = _r(SAL / "salary-structure" / "page.tsx")
    assert "onClick={() => startEdit(r)}" in src
    assert "await store.update({ id: editId" in src
    assert "r.id !== editId && r.name.trim().toLowerCase()" in src  # its own name is not a duplicate
    assert '{editId ? "Update" : "Submit"}' in src


def test_payroll_rules_lop_hidden_and_only_the_switch_toggles() -> None:
    src = _r(SAL / "payroll-rules" / "page.tsx")
    toggle = src[src.index("function Toggle"):src.index("const num")]
    assert "<label" not in toggle
    assert 'role="switch"' in toggle and "aria-labelledby" in toggle
    assert "{lopSavedOn && (" in src
    assert "const lopSavedOn = !!((q.data?.value ?? {}) as PayrollRules).lop?.enabled;" in src


def test_statutory_heads_are_kept_out_of_structures() -> None:
    lib = _r(LIB / "salary-structure.ts")
    assert "export function statutoryCodeOf(" in lib and "export function coveredBy(" in lib
    st = _r(SAL / "salary-structure" / "page.tsx")
    assert "disabled={off}" in st and "By Payroll Rules" in st
    assert "is calculated by Payroll Rules: remove its head" in st
    assign = _r(SAL / "assign-structure" / "page.tsx")
    assert "if (coveredBy(h, rulesActive)) leftOut.push" in assign
    assert "setDeductions(String(dedN))" in assign
    # The server refuses one too.
    rec = _r(BACK / "api" / "routes" / "records.py")
    assert 'if module == "hr-salary-structure":' in rec and "check_salary_structure(" in rec


def test_assign_structure_shows_the_rules_deductions() -> None:
    assign = _r(SAL / "assign-structure" / "page.tsx")
    assert "api.structurePayPreview(previewFor)" in assign  # renamed when merged with r9-salary's month preview
    assert 'data-testid="rules-preview"' in assign
    assert "Payroll Rules on:" in assign
    ep = _r(API / "endpoints.ts")
    assert '"/api/erp/hr/payroll/preview", { method: "POST"' in ep
    hr = _r(BACK / "api" / "routes" / "hr.py")
    assert '@router.post("/payroll/preview")' in hr


def test_pay_scales_can_be_deleted() -> None:
    src = _r(SAL / "pay-scales" / "page.tsx")
    assert "api.deletePayScale(s.id)" in src
    assert "aria-label={`Delete ${s.name}`}" in src
    assert 'deletePayScale: (id: string) => apiFetch<void>(`/api/erp/hr/pay/scales/${id}`, { method: "DELETE" })' in _r(API / "endpoints.ts")
    assert '@router.delete("/scales/{scale_id}"' in _r(BACK / "api" / "routes" / "salary_revisions.py")


def test_work_deadline_not_in_the_past() -> None:
    src = _r(APP / "work-allocation" / "page.tsx")
    assert '{ key: "deadline", label: "Deadline", type: "date", notPast: true }' in src
    rm = _r(WEB / "portals" / "principal" / "components" / "RecordsModule.tsx")
    assert 'min={f.type === "date" && f.notPast ? today : f.min}' in rm
    assert "cannot be in the past." in rm


def test_duty_monitoring_picks_staff_from_the_roster() -> None:
    src = _r(APP / "duty-monitoring" / "page.tsx")
    assert '{ key: "staff", label: "Staff", type: "select", options: staffNames, required: true }' in src
    assert "api.staff()" in src
