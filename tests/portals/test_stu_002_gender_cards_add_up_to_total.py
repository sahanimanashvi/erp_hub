"""STU-002: the roster's gender cards account for every student.

The students roster shows Total Students, Boys, Girls, Active and Active
Classes. Boys counted `gender === "Male"` and Girls `gender === "Female"`, and
nothing counted the rest - so a student recorded as "Other", or with no gender
at all (an admission conversion never asks for one), appeared in Total and in
no gender card. The tester measured Total 7 with Boys 4 + Girls 1, and the two
students created from admissions in neither.

The page now also shows "Other / not set", computed as the REMAINDER
(total - boys - girls) rather than by matching more values, so a student cannot
fall between the cards whatever is stored: Boys + Girls + Other/not set is
Total by construction. The card is drawn only when it would count somebody, so
a school that records every student's gender keeps the five cards it had.

The Gender filter gained a "Not recorded" option for the same reason: the case
counts the table "using More Filters > Gender", and without it the new card
named rows the table could not list.

There is no JS test runner in this frontend (CI for erp-web is typecheck +
build), so these tests read the page's source, as WEB-028's and TRN-050's do.
The arithmetic itself is also checked here against the shape of the source, and
the browser walk in the PR covers the rendered numbers.
"""

from __future__ import annotations

import pathlib
import re

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "app"
    / "(principal)"
    / "app"
    / "(app)"
    / "students"
    / "page.tsx"
)


def _source() -> str:
    return PAGE.read_text()


def test_the_remainder_is_counted_rather_than_matched() -> None:
    """The defect's cause: only Male and Female were ever counted."""
    source = _source()
    assert re.search(r"const otherGender = total - boys - girls;", source), (
        "the roster no longer counts the students who are neither Boys nor Girls"
    )


def test_the_roster_shows_an_other_or_not_set_card() -> None:
    """What the tester looks for: a card the leftover students land in."""
    source = _source()
    assert '"Other / not set"' in source, "the Other / not set card has gone"
    assert "otherGender > 0" in source, (
        "the Other / not set card should appear only when it counts somebody"
    )
    assert "pct(otherGender)" in source, "the Other / not set card has lost its percentage"


def test_every_gender_card_is_a_share_of_the_same_total() -> None:
    """Boys, Girls and the remainder are all counted over `rows`, the Total.

    Total is `rows.length`; if a later edit counted a card over `filtered`
    instead, the cards would stop adding up to the number beside them - which
    is this case's whole complaint.
    """
    source = _source()
    assert "const total = rows.length;" in source
    for who in ("boys", "girls"):
        assert re.search(rf"const {who} = rows\.filter", source), f"{who} is no longer counted over rows"


def test_the_gender_filter_can_list_the_students_with_no_gender() -> None:
    """The case counts the table through More Filters > Gender."""
    source = _source()
    options = re.findall(r'<option value="([^"]*)">([^<]*)</option>', source)
    genders = {value: label for value, label in options if label in {"Male", "Female", "Other", "Not recorded"}}
    assert "Male" in genders and "Female" in genders, "the Gender filter has lost its usual options"
    assert "—" in genders, "the Gender filter cannot list students with no gender recorded"
    assert genders["—"] == "Not recorded"


def test_the_roster_still_prints_a_dash_for_a_student_with_no_gender() -> None:
    """Why the filter's value is a dash: that is what the table shows.

    The two have to agree; if the table starts printing something else, this
    test fails rather than the filter quietly matching nothing.
    """
    assert 'gender: s.gender ? cap(s.gender) : "—",' in _source(), (
        "the roster's gender cell no longer falls back to a dash - the Gender filter's "
        '"Not recorded" option matches that dash and must be changed with it'
    )
