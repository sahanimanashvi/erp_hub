"""XP-021: the class teacher's Assignments page lists the principal's homework.

The page kept only tasks whose teacher_id was the signed-in teacher, so homework
the principal set for 5-A never reached its class teacher to mark. The staff
list now names the class teacher on such a task (``looked_after_by``), and the
page keeps those too - read-only apart from marking, since the API lets only the
owner edit or delete.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(staff)" / "staff" / "(app)" / "assignments" / "page.tsx"
APP = ERP.parent / "mobile" / "skolar_app" / "lib" / "features" / "homework" / "mark_homework_screen.dart"


def test_the_list_keeps_tasks_the_teacher_looks_after() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "h.teacher_id === teacherId || h.looked_after_by === teacherId" in source
    assert "all.filter((h) => h.teacher_id === teacherId)" not in source


def test_edit_and_delete_stay_with_the_owner() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "useBulkSelection(visible.filter(canEdit)" in source
    assert "{canEdit(h) ? (" in source
    assert ">Class teacher</span>" in source


def test_the_app_keeps_them_too() -> None:
    assert "t['looked_after_by']" in APP.read_text(encoding="utf-8")
