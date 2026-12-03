"""Teacher bug sheet, TEST 2: the staff portal's Attendance and My Students.

* BUG-003: Attendance offers only the sections the teacher is class teacher of,
  with a clear message (not the whole school) when there are none.
* BUG-019: with exactly one such section its register opens with no picker.
* BUG-004 / BUG-005: Attendance Records and Period Attendance are tabs of
  Attendance (Mark / Period / Records), not menu items of their own; their old
  routes still render, inside the tabbed layout.
* BUG-006: My Students opens on the class-teacher section's pupils, with a
  "Classes I teach" switch for the other sections, grouped by section.

The server half of BUG-003 is backend/erp-service/tests/
test_sheet_tch2_003_daily_register_is_the_class_teachers.py. There is no JS test
runner in this frontend (CI for erp-web is typecheck + build), so these read the
source.
"""

from __future__ import annotations

import pathlib
import re

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
STAFF = WEB / "app" / "(staff)" / "staff" / "(app)"
ATT = STAFF / "attendance"


def _read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def test_bug_003_daily_register_offers_only_class_teacher_sections() -> None:
    src = _read(ATT / "page.tsx")
    assert "TEST 2 BUG-003" in src
    # Only the class-teacher sections (the co-class teacher beside them too,
    # Principal BUG-004); no timetable union, no school-wide fallback.
    assert "sections.filter((s) => s.class_teacher_id === teacherId || s.assistant_teacher_id === teacherId)" in src
    assert "timetableByTeacher" not in src
    assert ": sections)" not in src, "falls back to every section in the school"
    assert "You&apos;re not a class teacher of any section" in src
    # The way out of that message is a real link to the register they do keep.
    assert 'href="/attendance/periods"' in src


def test_bug_019_one_class_opens_without_a_picker() -> None:
    src = _read(ATT / "page.tsx")
    assert "TEST 2 BUG-019" in src
    assert "mySections.length === 1 ? mySections[0]! : null" in src
    assert "const sectionId = onlySection ? onlySection.id : pickedId" in src
    # The select only renders when there is a choice to make.
    assert re.search(r"\{onlySection \? \(\s*<p", src), "one class shows its name, not a dropdown"


def test_bug_004_005_attendance_is_one_menu_item_with_three_tabs() -> None:
    nav = _read(WEB / "portals" / "staff" / "lib" / "nav.ts")
    assert nav.count('href: "/attendance"') == 1
    assert '"/attendance/periods"' not in nav and '"/attendance/records"' not in nav
    assert '"Period Attendance"' not in nav and '"Attendance Records"' not in nav

    layout = _read(ATT / "layout.tsx")
    assert "TEST 2 BUG-004" in layout and "BUG-005" in layout
    for href, label in (("/attendance", "Mark"), ("/attendance/periods", "Period"), ("/attendance/records", "Records")):
        assert f'href: "{href}", label: "{label}"' in layout, label
    assert 'role="tablist"' in layout and "{children}" in layout

    # The old routes still render (inside the layout), each without its own h1.
    for sub in ("periods", "records"):
        page = _read(ATT / sub / "page.tsx")
        assert "export default function" in page
        assert "<h1" not in page and "PageHeader" not in page, sub
    assert "<h1" not in _read(ATT / "page.tsx")


def test_bug_006_my_students_opens_on_the_class_teachers_own_section() -> None:
    hook = _read(WEB / "portals" / "staff" / "lib" / "my-classes.ts")
    assert "classTeacherSectionIds" in hook and "s.class_teacher_id === teacherId" in hook

    src = _read(STAFF / "students" / "page.tsx")
    assert "TEST 2 BUG-006" in src
    assert 'viewPick ?? (hasOwn ? "mine" : "teach")' in src, "defaults to their own class, else what they teach"
    assert '"Classes I teach"' in src
    # Their own class's list is only their own sections; the others sit behind the switch.
    assert 'view === "mine" ? ownSections : hasOwn ? otherSections : allMySections' in src
    assert "useMyStudents(mySections)" in src
    # Grouped by section whenever the list spans more than one.
    assert "const grouped = scoped.length > 1" in src and "newGroup" in src


def test_bug_005_certificate_class_picker_keeps_the_server_order() -> None:
    src = _read(WEB / "portals" / "principal" / "components" / "CertificateForm.tsx")
    assert "Teacher BUG-005" in src
    assert "sectionLabel.get(s.id) ?? s.name).sort(" not in src


ROOT = WEB.parents[2]


def test_bug_003_skolar_ai_teacher_register_is_the_class_teachers_too() -> None:
    """The Skolar-Ai teacher app posts to the same /attendance/bulk."""
    lib = _read(ROOT / "Skolar-Ai" / "teacher" / "src" / "lib" / "erp.js")
    assert "const classTeacherSections = teacherId ? sections.filter((s) => s.class_teacher_id === teacherId) : []" in lib
    page = _read(ROOT / "Skolar-Ai" / "teacher" / "src" / "pages" / "Attendance.jsx")
    assert "cls.classTeacherSections" in page and "cls.mySections" not in page
    assert "You&apos;re not a class teacher of any section" in page
    assert "const sectionId = onlyOne ? onlyOne.id : pickedId" in page  # BUG-019
    assert "localeCompare" not in page  # Teacher BUG-005: server order


def test_bug_003_brochure_flow_marks_the_register_as_the_class_teacher() -> None:
    src = _read(WEB.parents[1] / "scripts" / "qa" / "brochure_flow.py")
    daily = src[src.index("    async def daily():"):src.index('await step("teacher marks the daily register')]
    assert "UPDATE sections SET class_teacher_id" in daily
    # Put back afterwards, queued before the register is posted.
    assert daily.index("c.undo(\"UPDATE sections SET class_teacher_id") < daily.index('c.t.post("/api/erp/attendance/bulk"')
