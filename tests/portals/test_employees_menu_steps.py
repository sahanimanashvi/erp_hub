"""The Employees menu is grouped into steps like every other module (27 Nov 2026).

Records (HR Overview, Employee Search, Add Employee) -> Pay details -> Moves. Its
first page is "HR Overview", not "HR", so it is not confused with HR & Payroll.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
SIDEBAR = ERP / "frontend" / "website" / "portals" / "principal" / "components" / "shell" / "Sidebar.tsx"


def _employees_block() -> str:
    src = SIDEBAR.read_text(encoding="utf-8")
    start = src.index('{ label: "Staff", icon: UserCog, children: [')
    return src[start:src.index("] },", start)]


def test_every_employees_page_has_a_step_in_order() -> None:
    kids = re.findall(r'\{ href: "([^"]+)", label: "([^"]+)", stage: "([^"]+)" \}', _employees_block())
    assert [(h, st) for h, _, st in kids] == [
        ("/hr", "Records"), ("/staff", "Records"), ("/staff/add", "Records"),
        ("/employee-salary/payroll-details", "Pay details"), ("/staff/transfers", "Moves"),
    ]
    assert re.search(r'\{ href: "[^"]+", label: "[^"]+" \}', _employees_block()) is None


def test_no_menu_item_is_called_just_hr() -> None:
    assert 'label: "HR" }' not in SIDEBAR.read_text(encoding="utf-8")
