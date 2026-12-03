"""HR-142: Attendance Report on HR opens the staff attendance report.

It was rendered on the Quick Actions card with a label and an icon and no
handler, so a click did nothing: a dead button. It goes to View All Employee
Attendance, the report of every employee over a date range. The Quick Actions
card is gone now; Attendance Report was the one action on it found nowhere else
on the page, so it is a button at the top beside Add Employee.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
APP = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)"
HR = APP / "hr" / "page.tsx"
REPORT = APP / "attendance" / "employee-view-all" / "page.tsx"


def _top_actions(source: str) -> str:
    return source[source.index("<StatsBar"):source.index("{stats.map((s) => (")]


def test_hr_has_no_quick_actions_card() -> None:
    source = HR.read_text(encoding="utf-8")
    assert ">Quick Actions<" not in source
    assert "const quickActions" not in source


def test_every_former_quick_action_is_still_a_button_on_the_page() -> None:
    source = HR.read_text(encoding="utf-8")
    top = _top_actions(source)
    # Add Employee is a top button, opening the Add Employee form (round 9, BUG-17) ...
    assert 'onClick={() => router.push("/staff/add")}' in top and "Add Employee" in top
    # ... Generate Payslips is Run Payroll on the Payroll Summary card, once (round 9, BUG-14) ...
    assert 'onClick={() => setModal("payroll")}' not in top
    assert source.count('onClick={() => setModal("payroll")}') == 2  # Re-run payroll / Run Payroll
    # ... and Approve Leave is the Leave Overview card's button.
    assert 'onClick={() => setModal("leave")}' in source and "Review leave requests" in source


def test_attendance_report_opens_the_staff_attendance_report() -> None:
    source = HR.read_text(encoding="utf-8")
    top = _top_actions(source)
    assert 'onClick={() => router.push("/attendance/employee-view-all")}' in top
    assert "Attendance Report" in top
    assert 'import { useRouter } from "@principal/navigation";' in source
    assert REPORT.exists()
    assert '"staff"' in REPORT.read_text(encoding="utf-8")
