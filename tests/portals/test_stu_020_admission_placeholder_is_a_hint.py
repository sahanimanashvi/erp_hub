"""STU-020: a cleared Admission No. does not look filled in.

On Add Student, clearing Admission No. left a grey "ADM-2026-0001" (or the next
number in the series) as its placeholder, which reads as a value, so "Admission
number is required." looked wrong. The placeholder is now a hint; the "Reset to
auto" link under the field still offers the next number.
"""

from __future__ import annotations

import pathlib

PAGE = (pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "app" / "(principal)" / "app"
        / "(app)" / "students" / "page.tsx")


def test_stu_020_the_admission_placeholder_is_a_hint_not_a_number():
    page = PAGE.read_text()
    assert 'placeholder="Type an admission number"' in page
    assert 'placeholder={nextNoQ.data?.admission_no || "ADM-2026-0001"}' not in page


def test_stu_020_the_required_check_still_points_at_the_field():
    page = PAGE.read_text()
    assert 'return fail("Admission number is required.", "admissionNo");' in page
    assert "Reset to auto" in page
