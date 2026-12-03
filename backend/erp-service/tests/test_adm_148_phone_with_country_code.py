"""ADM-148: a phone typed with +91 and spaces is accepted.

A parent filling the public admission form typed "+91 98765 00013". The form's
own check passed it - it validates the number with the punctuation stripped -
and then posted the raw text, which the server refused with "phone: Enter a
valid 10-digit Indian mobile number". The enquiry was lost at the last step,
for a number that was perfectly good.

The server now takes the country code and the punctuation off before judging
the number, and stores the ten digits a school actually dials, so no client has
to be trusted to do it.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.schemas import (  # noqa: E402
    AdmissionCreate,
    AdmissionUpdate,
    PublicEnquiryCreate,
)
from pydantic import ValidationError as PydanticValidationError  # noqa: E402

#: Every shape a person writes one mobile number in. All of them are 9876500013.
SAME_NUMBER = [
    "9876500013",
    "+91 98765 00013",
    "+919876500013",
    "91 98765 00013",
    "098765 00013",
    "98765-00013",
    "98765 00013",
    "(98765) 00013",
    " 9876500013 ",
]


@pytest.mark.parametrize("model", [AdmissionCreate, PublicEnquiryCreate])
@pytest.mark.parametrize("typed", SAME_NUMBER)
def test_the_number_is_accepted_however_it_was_typed(model, typed):
    kw = {"school_slug": "demo"} if model is PublicEnquiryCreate else {}
    assert model(applicant_name="QA", phone=typed, **kw).phone == "9876500013"


@pytest.mark.parametrize("typed", SAME_NUMBER)
def test_an_edit_accepts_the_same_shapes(typed):
    assert AdmissionUpdate(phone=typed).phone == "9876500013"


# The point of normalising is that the school can ring the number and find the
# enquiry again; two records for one family defeats both.
def test_one_number_is_stored_one_way():
    stored = {AdmissionCreate(applicant_name="QA", phone=t).phone for t in SAME_NUMBER}
    assert stored == {"9876500013"}


@pytest.mark.parametrize("model", [AdmissionCreate, PublicEnquiryCreate])
@pytest.mark.parametrize(
    "bad",
    [
        "98765 43210x",  # a typo, not punctuation: the x must still be refused
        "+91 12345 67890",  # a country code does not make 1234567890 a mobile
        "+91 98765",  # too short, however it is dressed
        "+91 98765 000134",  # one digit too many
        "9876500013 9876500014",  # two numbers in one box
    ],
)
def test_punctuation_does_not_rescue_a_number_that_is_wrong(model, bad):
    kw = {"school_slug": "demo"} if model is PublicEnquiryCreate else {}
    with pytest.raises(PydanticValidationError) as e:
        model(applicant_name="QA", phone=bad, **kw)
    assert "10-digit" in str(e.value)


def test_a_bare_ten_digits_starting_91_is_left_alone():
    """9198765000 is somebody's number, not a country code and eight digits."""
    assert AdmissionCreate(applicant_name="QA", phone="9198765000").phone == "9198765000"


def test_the_public_form_posts_the_number_it_checked():
    """The form validated the stripped number and sent the raw text (ADM-148).

    Read off the page source: the body must send the checked value, so a parent
    is never refused for something the form told them was fine.
    """
    import pathlib

    page = (
        pathlib.Path(__file__).resolve().parents[3]
        / "frontend"
        / "website"
        / "app"
        / "(school)"
        / "school-apply"
        / "page.tsx"
    ).read_text(encoding="utf-8")
    assert 'const phone = v.phone.replace(/\\D/g, "").replace(/^91/, "").slice(-10);' in page
    assert "phone: phone || undefined," in page
    assert "phone: v.phone.trim() || undefined," not in page
