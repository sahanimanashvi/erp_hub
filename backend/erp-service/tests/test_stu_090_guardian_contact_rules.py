"""STU-090: a parent's phone and email are checked before they are saved.

Add Parent took Phone "abc" and Email "a@b" and saved both as typed - 201,
"Parent added", and a row showing "abc". A guardian's phone is the number the
school rings when a child is ill, and Upload Student had been refusing exactly
these for its own rows all along, so the contact rules were simply not wired to
this form.

The schemas now hold a guardian to the same rules as every other contact field
in erp-service: the helpers moved above the guardian models so they can be used
there, and nothing about them changed.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.schemas import GuardianCreate, GuardianUpdate  # noqa: E402
from pydantic import ValidationError as PydanticValidationError  # noqa: E402

MODELS = [GuardianCreate, GuardianUpdate]


def _make(model, **kw):
    return model(first_name="QA", **kw) if model is GuardianCreate else model(**kw)


@pytest.mark.parametrize("model", MODELS)
@pytest.mark.parametrize("bad", ["abc", "12345", "1234567890", "98765 43210x", "notaphone"])
def test_a_phone_nobody_can_ring_is_refused(model, bad):
    with pytest.raises(PydanticValidationError) as e:
        _make(model, phone=bad)
    assert "10-digit" in str(e.value)


@pytest.mark.parametrize("model", MODELS)
@pytest.mark.parametrize("bad", ["a@b", "not-an-email", "@example.com", "who@ example.com"])
def test_an_email_that_cannot_receive_mail_is_refused(model, bad):
    """"a@b" is the one the browser's own check lets through."""
    with pytest.raises(PydanticValidationError) as e:
        _make(model, email=bad)
    assert "valid email" in str(e.value)


@pytest.mark.parametrize("model", MODELS)
def test_a_real_number_and_address_are_kept(model):
    g = _make(model, phone="9876500011", email="parent@example.com")
    assert (g.phone, g.email) == ("9876500011", "parent@example.com")


@pytest.mark.parametrize("model", MODELS)
@pytest.mark.parametrize("typed", ["+91 98765 00013", "098765 00013", "98765-00013"])
def test_however_the_parent_typed_it(model, typed):
    """The same normalisation the admission form gets (ADM-148)."""
    assert _make(model, phone=typed).phone == "9876500013"


@pytest.mark.parametrize("model", MODELS)
def test_a_guardian_without_a_phone_or_email_is_still_allowed(model):
    """Not every guardian has either; blank means "not given", not invalid."""
    g = _make(model, phone="", email="")
    assert (g.phone, g.email) == (None, None)
    assert _make(model).phone is None
