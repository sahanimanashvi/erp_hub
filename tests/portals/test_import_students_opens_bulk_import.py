"""Search Student's Import Students opens Bulk Import; Upload Student left the menu.

The school had three ways to bring students in from a file: the paste dialog on
Search Student (six columns, no session or parents), Upload Student, and Bulk
Import. Only Bulk Import takes every detail, any session, class and section,
and keeps the file and who uploaded it, so the other two are no longer offered:
Import Students goes there, and Upload Student is off the sidebar.
"""

from __future__ import annotations

import pathlib

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
STUDENTS = (WEB / "app" / "(principal)" / "app" / "(app)" / "students" / "page.tsx").read_text(encoding="utf-8")
SIDEBAR = (WEB / "portals" / "principal" / "components" / "shell" / "Sidebar.tsx").read_text(encoding="utf-8")


def test_import_students_is_a_link_to_bulk_import() -> None:
    assert '<Link href="/migration" data-testid="import-students-link"' in STUDENTS
    i = STUDENTS.index('data-testid="import-students-link"')
    assert "Import Students" in STUDENTS[i:i + 400]


def test_the_paste_dialog_is_gone() -> None:
    assert "ImportStudentsModal" not in STUDENTS
    assert 'setModal("import")' not in STUDENTS


def test_upload_student_is_off_the_sidebar_and_bulk_import_stays() -> None:
    assert 'label: "Upload Student"' not in SIDEBAR
    assert '{ href: "/migration", label: "Import Students", stage: "Records" },' in SIDEBAR
