"""Teacher bug sheet BUG-005: class dropdowns showed classes in a random order,
"a universal problem on every portal".

Two layers. The section list (`GET /api/erp/sections`) had no order and came
back newest first; it now returns sections in class teaching order (see
backend/erp-service/tests/test_tch_005_sections_in_class_order.py). And the
"Class · Section" pickers below then re-sorted that list as text, which puts
"Class 10" before "Class 2" and "LKG" before "Nursery" whatever the server sent.
They now keep the server's order.

There is no JS test runner in this frontend (CI for erp-web is typecheck +
build), so these read the source.
"""

from __future__ import annotations

import pathlib
import re

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
PRINCIPAL = WEB / "app" / "(principal)" / "app" / "(app)"
STAFF = WEB / "app" / "(staff)" / "staff" / "(app)"

# Each picker that lists classes or "Class · Section" across classes.
PICKERS = [
    STAFF / "attendance" / "page.tsx",
    STAFF / "online-class" / "schedule" / "page.tsx",
    STAFF / "subjects" / "page.tsx",
    WEB / "portals" / "staff" / "lib" / "my-classes.ts",
    PRINCIPAL / "attendance" / "periods" / "page.tsx",
    PRINCIPAL / "attendance" / "subject-wise" / "page.tsx",
    PRINCIPAL / "students" / "documents" / "page.tsx",
    PRINCIPAL / "virtual-classroom" / "page.tsx",
    PRINCIPAL / "setup" / "houses" / "page.tsx",
]

# A sort of class/section labels or class names as text.
TEXT_SORT = re.compile(r"\.sort\(\(a, b\) => a\.(label|name|className)\.localeCompare\(b\.(label|name|className)")


def test_class_pickers_keep_the_server_order() -> None:
    for path in PICKERS:
        src = path.read_text(encoding="utf-8")
        assert "Teacher BUG-005" in src, f"{path.name}: the reason for the order is noted"
        hits = [m.group(0) for m in TEXT_SORT.finditer(src)]
        # The online-class page still sorts its SUBJECT names, which is right.
        if path.name == "page.tsx" and "online-class" in str(path):
            assert all("name" in h for h in hits) and len(hits) == 1, hits
            continue
        assert not hits, f"{path}: re-sorts classes as text: {hits}"


APP = pathlib.Path(__file__).resolve().parents[3] / "mobile" / "skolar_app" / "lib" / "features"

# The Android app's teacher pickers, which re-sorted the same lists as text.
APP_PICKERS = {
    APP / "homework" / "homework_form_screen.dart": "a.label.compareTo(b.label));",
    APP / "homework" / "mark_homework_screen.dart": "(_className[a] ?? '').compareTo(_className[b] ?? '')",
}


def test_app_class_pickers_keep_the_server_order() -> None:
    for path, text_sort in APP_PICKERS.items():
        src = path.read_text(encoding="utf-8")
        assert "Teacher BUG-005" in src, path.name
        assert text_sort not in src, f"{path.name} re-sorts classes as text"
    courses = (APP / "courses" / "teacher_courses_screen.dart").read_text(encoding="utf-8")
    assert "Teacher BUG-005" in courses and "_sectionLabel.keys.indexed" in courses
