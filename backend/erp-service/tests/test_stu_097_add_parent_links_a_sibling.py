"""STU-097: Add Parent links a sibling's existing parent instead of copying it.

Adding the same mother for a second child created a second guardian record, so
the Parents list showed her twice - one row per child - and Total Parents
counted one family as two. The bulk import has always done the opposite
("sibling merge by phone", `migration.py`), which is why the same family comes
out right when it arrives by spreadsheet and wrong when the office types it in.

`add_guardian` now looks for the person already on file under that phone number
and links them to the new child. The phone alone is not enough on this screen,
unlike the import: a household shares one mobile, and Add Parent is where a
father and a mother are both added for one child - matching on the number alone
would have linked the mother onto the father's record. So the name has to match
as well, read the way a person reads it (case and spacing ignored).

These test the choice itself, which is where the defect was; the query that
feeds it is one phone-filtered page, the same call the import makes.
"""

from __future__ import annotations

import os
from dataclasses import dataclass

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes.people import _one_name, _the_same_parent  # noqa: E402


@dataclass
class Row:
    """A guardian as the repository hands it back (only the names matter here)."""

    first_name: str | None
    last_name: str | None = None
    id: str = "g1"


#: P1 as the Parents list shows her, already linked to the first child.
MOTHER = Row("QA", "Mother One", id="existing")


def test_the_sibling_s_parent_is_found_and_linked() -> None:
    """The case exactly: same name, same phone, second child."""
    assert _the_same_parent([MOTHER], "QA", "Mother One") is MOTHER


@pytest.mark.parametrize(
    "first,last",
    [
        ("qa", "mother one"),
        ("QA", "  Mother   One "),
        ("QA ", "MOTHER ONE"),
    ],
)
def test_the_name_is_read_the_way_a_person_reads_it(first: str, last: str) -> None:
    """Typing it again by hand must not mint a second mother."""
    assert _the_same_parent([MOTHER], first, last) is MOTHER


def test_a_different_parent_on_the_same_phone_is_a_new_record() -> None:
    """A household shares one mobile - the father is not the mother.

    This is the case that stops this fix from being a phone-only merge: Add
    Parent is the screen where both are given for one child.
    """
    assert _the_same_parent([MOTHER], "QA", "Father One") is None


def test_a_parent_with_no_name_is_never_matched() -> None:
    """An empty name would otherwise match the first row on that phone."""
    assert _the_same_parent([MOTHER], "", None) is None
    assert _the_same_parent([MOTHER], "   ", "  ") is None


def test_the_right_one_is_picked_out_of_several_on_one_phone() -> None:
    """Father, mother and an aunt can all carry the household number."""
    father = Row("QA", "Father One", id="dad")
    aunt = Row("QA", "Aunt One", id="aunt")
    assert _the_same_parent([father, MOTHER, aunt], "QA", "Mother One") is MOTHER
    assert _the_same_parent([father, MOTHER, aunt], "QA", "Father One") is father


def test_nobody_on_file_means_a_new_record() -> None:
    assert _the_same_parent([], "QA", "Mother One") is None


def test_a_one_word_name_still_compares() -> None:
    """Guardians are often stored with a first name only."""
    single = Row("Sunita", None, id="single")
    assert _the_same_parent([single], "Sunita", None) is single
    assert _the_same_parent([single], "Sunita", "Sharma") is None
    assert _one_name("Sunita", None) == "sunita"
