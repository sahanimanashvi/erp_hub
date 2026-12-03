"""Principal BUG-31 (round 2): Employee Search's Add / Edit Employee took a back-dated joining date.

Round 1 kept the picker open back to 1 Jan 1950 (Add Employee has no date of birth,
so the 18th-birthday floor never applied there). A new joiner now joins today or
later; a past date needs the "Already working here" tick, which the API also
demands (people.check_joining_date, tests/test_sheet_r2_31_joining_date_not_back_dated.py).
Both forms share one JoiningDateInput that says why under the box as the date is
picked or typed, since `min` on a date input stops only the picker.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
STAFF = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "staff"
FORM = (STAFF / "AddTeacherForm.tsx").read_text(encoding="utf-8")
ADD = (STAFF / "add" / "page.tsx").read_text(encoding="utf-8")
BOUNDS = FORM[FORM.index("export function joiningBounds("):FORM.index("export function joiningDateProblem(")]
PROBLEM = FORM[FORM.index("export function joiningDateProblem("):FORM.index("export function JoiningDateInput(")]
INPUT = FORM[FORM.index("export function JoiningDateInput("):FORM.index("export type TeacherFormValue")]


def test_a_new_joiners_picker_starts_today() -> None:
    assert "if (!joinedEarlier) return { min: today, max: ahead };" in BOUNDS
    # The 1950 floor is only for someone already working here, and then up to today.
    assert 'let min = "1950-01-01";' in BOUNDS and "return { min, max: today };" in BOUNDS


def test_a_typed_past_date_is_refused_without_the_tick() -> None:
    assert "if (joining < today && !joinedEarlier)" in PROBLEM
    assert "cannot be in the past" in PROBLEM
    assert "if (joining > today && joinedEarlier)" in PROBLEM


def test_the_reason_shows_under_the_box_as_it_is_entered() -> None:
    assert "joiningDateProblem(value, dob, joinedEarlier)" in INPUT
    assert 'role="alert" data-testid="joining-date-error"' in INPUT
    assert 'data-testid="joined-earlier"' in INPUT and "{JOINED_EARLIER_LABEL}" in INPUT
    assert "min={min} max={max}" in INPUT


def test_add_employee_uses_it_and_checks_on_save() -> None:
    assert "<JoiningDateInput value={v.joiningDate} dob={v.dob} joinedEarlier={v.joinedEarlier}" in ADD
    assert "joiningDateProblem(v.joiningDate, v.dob, v.joinedEarlier)" in ADD
    # A date of birth on Add Employee, so the 18th-birthday floor can apply here too.
    assert 'data-testid="dob" value={v.dob}' in ADD


def test_edit_uses_it_and_an_employee_on_record_from_the_past_is_pre_ticked() -> None:
    assert "<JoiningDateInput value={f.joiningDate} dob={f.dob} joinedEarlier={f.joinedEarlier}" in FORM
    assert "joiningDateProblem(f.joiningDate, f.dob, f.joinedEarlier)" in FORM
    assert "joinedEarlier: p.joinedEarlier === true ||" in FORM
    # Sent to the API, which takes a past date only with it.
    assert "joinedEarlier: v.joinedEarlier," in FORM


def test_the_label_matches_the_apis_message() -> None:
    api = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "people.py").read_text(encoding="utf-8")
    label = 'JOINED_EARLIER_LABEL = "Already working here (joined before today)"'
    assert label in api and f"export const {label};" in FORM
