"""EXM-125 and EXM-010: Manage Exam exports its list and says when a class has no years.

EXM-125: the export lived on the old /exams hub and went when the hub became this
page, so nothing could be exported. EXM-010: a class with no year or semester read
"All years", as if every year were shown. These read the source rather than a
running portal; the walk itself is in the pull request.
"""

from __future__ import annotations

import pathlib

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "app"
    / "(principal)"
    / "app"
    / "(app)"
    / "exam-management"
    / "manage-exam"
    / "page.tsx"
).read_text()


def test_exm125_exports_the_hubs_columns():
    assert '"exam-results"' in PAGE
    for column in (
        "Exam Name", "Class", "Subject Scope", "Date Range",
        "Coordinator", "Marks Entry", "Result Status", "Pass %",
    ):
        assert f'"{column}"' in PAGE
    assert "Report exported ✓" in PAGE


def test_exm010_a_class_with_no_years_says_so():
    assert "No years configured" in PAGE
