"""STU-051: an uploaded row with no admission number gets one from the school's series.

The page made up `STU-<timestamp>-<row>`, so the server, which issues the next number
for a blank one, never got the chance. There is no JS test runner in this frontend, so
this reads the source as RPT-032's do; the browser walk in the PR covers the result.
"""

from __future__ import annotations

import pathlib

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "students" / "upload" / "page.tsx"
).read_text(encoding="utf-8")
# The row -> student mapping moved to the sheet shared with Add Student (Principal BUG-005).
SHEET = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "portals" / "principal" / "lib" / "student-sheet.ts"
).read_text(encoding="utf-8")


def test_stu_051_blank_goes_to_the_server():
    assert "admission_no: f.admissionNo || null," in SHEET
    assert "sheetRowToStudent(fields," in PAGE
    assert "`STU-" not in PAGE and "`STU-" not in SHEET
