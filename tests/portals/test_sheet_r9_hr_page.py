"""Bug sheet round 9 (Principal Portal), Employee > HR.

BUG-04..07, BUG-17: Add Employee opened a five-box pop-up (free-text department and
role, any text for a phone, no email check, no required marks). It opens the Add
Employee form now, which has all of those.
BUG-08: the page is named as the menu names it, "HR".
BUG-14: Run Payroll is not repeated at the top; the Payroll Summary card has it.
BUG-15: the staff table fits the card (seven columns) and scrolls inside it.
BUG-18: Upload Employee is a button on HR, not a menu item of its own.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
HR = WEB / "app" / "(principal)" / "app" / "(app)" / "hr" / "page.tsx"
SIDEBAR = WEB / "portals" / "principal" / "components" / "shell" / "Sidebar.tsx"


def _src() -> str:
    return HR.read_text(encoding="utf-8")


def test_add_employee_opens_the_add_employee_form() -> None:
    src = _src()
    assert 'onClick={() => router.push("/staff/add")}' in src
    assert 'modal === "add"' not in src
    assert "FormModal" not in src
    assert '{ name: "role", label: "Role", placeholder: "e.g. Teacher" }' not in src


def test_the_page_is_called_like_its_menu_item() -> None:
    # Renamed "HR Overview" on 27 Nov so it is not mistaken for the HR & Payroll
    # module; page and menu still read the same (BUG-08).
    assert '<PageTitle>{"HR Overview"}</PageTitle>' in _src()
    assert '{ href: "/hr", label: "HR Overview", stage: "Records" }' in SIDEBAR.read_text(encoding="utf-8")


def test_run_payroll_is_only_on_the_payroll_summary_card() -> None:
    src = _src()
    top = src[src.index("<StatsBar"):src.index("{stats.map((s) => (")]
    assert "setModal(\"payroll\")" not in top and "<IndianRupee" not in top
    assert "Re-run payroll" in src


def test_the_staff_table_fits_and_scrolls_inside_its_card() -> None:
    src = _src()
    assert '<div className="max-h-[70vh] overflow-auto">' in src
    assert '<thead className="sticky top-0 z-10 bg-white">' in src
    assert "min-w-[880px]" not in src
    assert src.count("<th ") == 7
    assert "xl:grid-cols-[minmax(0,1fr)_320px]" not in src


def test_upload_employee_is_a_button_on_hr_not_a_menu_item() -> None:
    src = _src()
    assert 'onClick={() => router.push("/staff/upload")}' in src and "Upload Employees" in src
    side = SIDEBAR.read_text(encoding="utf-8")
    assert '{ href: "/staff/upload", label: "Upload Employee" }' not in side
    assert '"/staff/upload": "/hr",' in side
