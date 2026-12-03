"""STU-073: Bulk Import stores a gender the rest of the ERP can read.

A batch row with Gender "M" and one with "boy" validated, provisioned, and
were stored exactly as typed. The roster then showed "M" and "Boy", the
Boys/Girls cards counted neither (they look for "male"/"female"), and the Edit
dialog showed "Male" only because a select falls back to its first option - so
the screen disagreed with the record. Upload Student has always refused those
values; Bulk Import accepted them.

Gender is now normalised on the way in, to the three words every reader of
`students.gender` expects - the roster, the gender cards, the hostel's
boys/girls rooms, the U-DISE and AISHE returns. A word nobody can act on is
refused at Validate, where the batch screen shows it beside the row, rather
than stored and discovered later.

The rule is a pure function, which is where the defect was; the batch flow
around it is unchanged.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.schemas import normalise_gender  # noqa: E402


#: Every way a school writes "a boy", and the one value the ERP stores.
MALE = ["Male", "male", "MALE", "M", "m", "boy", "Boy", " boy ", "B"]
FEMALE = ["Female", "female", "F", "f", "girl", "Girl", "G"]
OTHER = ["Other", "other", "O", "transgender", "Transgender", "T"]


@pytest.mark.parametrize("typed", MALE)
def test_a_boy_is_stored_as_male(typed: str) -> None:
    """The case exactly: "M" and "boy" become Male."""
    assert normalise_gender(typed) == ("male", True)


@pytest.mark.parametrize("typed", FEMALE)
def test_a_girl_is_stored_as_female(typed: str) -> None:
    assert normalise_gender(typed) == ("female", True)


@pytest.mark.parametrize("typed", OTHER)
def test_the_third_option_is_stored_as_other(typed: str) -> None:
    assert normalise_gender(typed) == ("other", True)


def test_one_spelling_comes_out_of_many() -> None:
    """The point of normalising: the roster and the cards can read it."""
    assert {normalise_gender(t)[0] for t in MALE} == {"male"}
    assert {normalise_gender(t)[0] for t in FEMALE} == {"female"}
    assert {normalise_gender(t)[0] for t in OTHER} == {"other"}


@pytest.mark.parametrize("blank", ["", "   ", None])
def test_an_empty_cell_is_not_an_error(blank: object) -> None:
    """Not every school records gender, and a blank is not a bad value."""
    assert normalise_gender(blank) == (None, True)


@pytest.mark.parametrize("junk", ["abc", "mail", "boyish", "1", "male/female", "—"])
def test_a_word_nobody_can_act_on_is_refused(junk: str) -> None:
    """Refused at Validate instead of stored as typed - the defect's cause.

    `False` is what makes the batch row fail with "bad gender: …", so the
    office fixes the spreadsheet rather than finding it in the roster weeks
    later.
    """
    assert normalise_gender(junk) == (None, False)


def test_the_stored_values_are_the_three_the_rest_of_the_erp_knows() -> None:
    """StudentCreate's own rule is `^(male|female|other)$`; this agrees."""
    from app.schemas import GENDER_WORDS

    assert set(GENDER_WORDS.values()) == {"male", "female", "other"}
