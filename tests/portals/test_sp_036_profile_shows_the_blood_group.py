"""SP-036: a correction the office makes reaches the student's own profile.

The principal set QA Student One's blood group to B+ in the school's Edit
Student dialog and it saved - reopening the dialog showed B+. But the student's
own Profile still read "Blood Group —", reload after reload.

The two screens disagreed over the spelling of one key in the student's profile
bag. Everything that writes it writes `bloodGroup`: the admission form, the
office's Edit Student dialog, the custom-fields bag, and the ID-card printer -
and doc_issue.py reads both spellings for that very reason. The student portal's
Profile read `blood_group` alone, which nothing writes, so the value was always
missing and the page did what it should with a missing value: it showed a dash.

These tests read the source, because the defect is one key name and is visible
without a browser.
"""

from __future__ import annotations

import pathlib
import re

WEBSITE = (
    pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "app"
)

STUDENT_PROFILE = WEBSITE / "(student)" / "student" / "(app)" / "profile" / "page.tsx"
SCHOOL_STUDENTS = WEBSITE / "(principal)" / "app" / "(app)" / "students" / "page.tsx"


def _profile_reads(source: str) -> str:
    """The block that pulls the admission form's extended detail off the record."""
    start = source.index("const extra = (rec?.profile")
    return source[start : source.index("const guardians", start)]


def test_the_student_profile_reads_the_blood_group_the_school_saved() -> None:
    block = _profile_reads(STUDENT_PROFILE.read_text())
    match = re.search(r"const bloodGroup = ([^;]+);", block)
    assert match, f"the Profile no longer derives a blood group: {block}"
    assert 'str("bloodGroup")' in match.group(1), (
        "the student's Profile reads only the snake_case blood_group, which "
        "nothing writes - a blood group the office saved shows as a dash"
    )


def test_the_school_still_writes_the_spelling_the_profile_reads() -> None:
    """If the office's key ever changes, this pair has to be revisited together."""
    saved = SCHOOL_STUDENTS.read_text()
    assert "bloodGroup: f.bloodGroup" in saved, (
        "the Edit Student dialog no longer saves profile.bloodGroup; the "
        "student Profile's read has to follow it"
    )


def test_a_missing_blood_group_is_still_a_dash_not_an_invented_value() -> None:
    """Reading both spellings must not turn an empty record into a guess."""
    source = STUDENT_PROFILE.read_text()
    assert '{ label: "Blood Group", value: orDash(bloodGroup) }' in source, (
        "an absent blood group has to stay a dash"
    )
    block = _profile_reads(source)
    assert 'typeof v === "string" && v.trim() ? v : null' in block, (
        "the defensive read of the profile bag is gone"
    )
