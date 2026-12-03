"""HR-005: a second department with a name already on the list is refused.

Departments had no duplicate check, so a second 'QA Science' was saved and the
list showed it twice, while Add Employee's department picker (which de-duplicates
names, the field staff are filed under) showed it once. The page now uses the
shared RecordsModule's uniqueBy, which refuses the name on Add and on Edit.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "staff" / "department" / "page.tsx"
MODULE = ERP / "frontend" / "website" / "portals" / "principal" / "components" / "RecordsModule.tsx"


def test_departments_are_unique_by_name() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'module="departments"' in source
    assert 'uniqueBy="name"' in source


def test_unique_by_is_checked_on_add_and_edit_case_insensitively() -> None:
    source = MODULE.read_text(encoding="utf-8")
    assert "isTaken={(v) => taken(v)}" in source
    assert "isTaken={(v) => taken(v, editRec.id)}" in source
    assert ".trim().toLowerCase() === want" in source
    assert "is already on the list. Pick a different" in source
