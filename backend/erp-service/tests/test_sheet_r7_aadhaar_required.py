"""Principal TEST 2 BUG-007: "Require Aadhaar at admission", a per-school setting.

On unless the school turns it off (``admission_settings.require_aadhaar``).
While it is on, POST /api/erp/students refuses a student without the student's,
father's and mother's Aadhaar numbers, one error per field, unless the request
is a bulk import (``?source=import``) or the super-admin's roll
(``?source=platform``). An edit is checked only on the numbers it changes.
"""

from __future__ import annotations

import os
import uuid

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from types import SimpleNamespace  # noqa: E402

import pytest  # noqa: E402
from app import aadhaar_rule  # noqa: E402
from app.api.routes import people  # noqa: E402
from app.schemas import StudentCreate, StudentUpdate  # noqa: E402
from skolar_common.exceptions import ValidationError  # noqa: E402

GOOD = {"aadhar": "2345 6789 0123", "fatherAadhar": "3456-7890-1234", "motherAadhar": "456789012345"}


class FakeResult:
    def __init__(self, value):
        self.value = value

    def scalar_one_or_none(self):
        return self.value


class FakeSession:
    """Answers the admission_settings read with ``settings``."""

    def __init__(self, settings):
        self.settings = settings
        self.reads = 0

    async def execute(self, _stmt, *_a, **_k):
        self.reads += 1
        return FakeResult(self.settings)

    async def flush(self):
        return None

    async def refresh(self, _obj):
        return None


# ---- the rule ---------------------------------------------------------------

def test_on_unless_the_school_turned_it_off():
    assert aadhaar_rule.required_by(None) is True
    assert aadhaar_rule.required_by({}) is True
    assert aadhaar_rule.required_by({"fee": "1000"}) is True
    assert aadhaar_rule.required_by({"require_aadhaar": True}) is True
    assert aadhaar_rule.required_by({"require_aadhaar": False}) is False


def test_a_complete_profile_passes_and_is_stored_as_digits():
    out = aadhaar_rule.check_profile({**GOOD, "fatherName": "Ravi"}, creating=True)
    assert (out["aadhar"], out["fatherAadhar"], out["motherAadhar"]) == ("234567890123", "345678901234", "456789012345")
    assert out["fatherName"] == "Ravi"


def test_the_students_page_spelling_counts_for_the_student():
    out = aadhaar_rule.check_profile({"aadhaar": "234567890123", "fatherAadhar": GOOD["fatherAadhar"],
                                      "motherAadhar": GOOD["motherAadhar"]}, creating=True)
    assert out["aadhaar"] == "234567890123"


def test_each_missing_number_is_named_on_its_own_field():
    with pytest.raises(ValidationError) as e:
        aadhaar_rule.check_profile({"aadhar": "", "fatherAadhar": "12345", "motherAadhar": None}, creating=True)
    errors = e.value.details["errors"]
    assert errors == [
        {"field": "studentAadhaar", "message": "Student's Aadhaar number is required."},
        {"field": "fatherAadhar", "message": "Father's Aadhaar number must be 12 digits and cannot start with 0 or 1."},
        {"field": "motherAadhar", "message": "Mother's Aadhaar number is required."},
    ]
    assert str(e.value.message) == "Student's Aadhaar number is required."


def test_a_number_starting_with_0_or_1_is_not_an_aadhaar():
    with pytest.raises(ValidationError):
        aadhaar_rule.check_profile({**GOOD, "aadhar": "123456789012"}, creating=True)


def test_an_edit_is_checked_only_on_the_numbers_it_changes():
    stored = {"aadhar": "", "fatherAadhar": "", "motherAadhar": ""}
    # The app sends the whole bag back with the blanks it found: not refused.
    aadhaar_rule.check_profile({"aadhaar": "", "fatherAadhar": "", "motherAadhar": "", "religion": "Hindu"},
                               creating=False, existing=stored)
    # Typing a wrong one is.
    with pytest.raises(ValidationError) as e:
        aadhaar_rule.check_profile({"fatherAadhar": "999"}, creating=False, existing=stored)
    assert [x["field"] for x in e.value.details["errors"]] == ["fatherAadhar"]
    # So is clearing one that was there.
    with pytest.raises(ValidationError):
        aadhaar_rule.check_profile({"motherAadhar": ""}, creating=False, existing={"motherAadhar": GOOD["motherAadhar"]})


# ---- the route ----------------------------------------------------------------

def _create_route(monkeypatch):
    made: list[dict] = []

    class Repo:
        def __init__(self, _db):
            pass

        async def create(self, **values):
            made.append(values)
            return SimpleNamespace(id=uuid.uuid4(), **values)

    async def next_no(_db, _school):
        return "ADM-1"

    async def bag(_db, _entity, *, submitted, **_k):
        return dict(submitted or {})

    async def enrol(*_a, **_k):
        return None

    monkeypatch.setattr(people, "StudentRepository", Repo)
    monkeypatch.setattr(people.admission_numbers, "next_admission_no", next_no)
    monkeypatch.setattr(people, "custom_bag", bag)
    monkeypatch.setattr(people, "open_enrollment", enrol)
    monkeypatch.setattr(people, "active_school_id", lambda _p: uuid.uuid4())
    monkeypatch.setattr(people.StudentOut, "model_validate", classmethod(lambda cls, obj: obj))
    monkeypatch.setattr(people, "_ser", lambda r: r)
    return made


async def test_the_api_refuses_a_form_admission_without_aadhaar(monkeypatch):
    made = _create_route(monkeypatch)
    body = StudentCreate(first_name="Asha", profile={"fatherName": "Ravi"})
    with pytest.raises(ValidationError) as e:
        await people.create_student(body, None, FakeSession(None), None)
    assert {x["field"] for x in e.value.details["errors"]} == {"studentAadhaar", "fatherAadhar", "motherAadhar"}
    assert made == []


async def test_the_api_admits_with_all_three_numbers(monkeypatch):
    made = _create_route(monkeypatch)
    body = StudentCreate(first_name="Asha", profile=dict(GOOD))
    await people.create_student(body, None, FakeSession({"require_aadhaar": True}), None)
    assert made[0]["profile"]["fatherAadhar"] == "345678901234"


async def test_off_keeps_the_numbers_optional(monkeypatch):
    made = _create_route(monkeypatch)
    body = StudentCreate(first_name="Asha", profile={"aadhar": "12"})
    await people.create_student(body, None, FakeSession({"require_aadhaar": False}), None)
    assert made[0]["profile"] == {"aadhar": "12"}  # untouched, as before the setting


@pytest.mark.parametrize("source", ["import", "platform"])
async def test_imports_and_the_platform_roll_are_not_blocked(monkeypatch, source):
    made = _create_route(monkeypatch)
    db = FakeSession({"require_aadhaar": True})
    await people.create_student(StudentCreate(first_name="Asha"), None, db, source)
    assert len(made) == 1 and db.reads == 0


async def test_an_unknown_source_is_still_a_form(monkeypatch):
    _create_route(monkeypatch)
    with pytest.raises(ValidationError):
        await people.create_student(StudentCreate(first_name="Asha"), None, FakeSession(None), "form")


async def test_an_edit_cannot_clear_a_number_while_required(monkeypatch):
    row = SimpleNamespace(id=uuid.uuid4(), admission_no="ADM-1", profile={"fatherAadhar": "345678901234"})

    class Repo:
        def __init__(self, _db):
            pass

        async def get(self, _id):
            return row

    async def bag(_db, _entity, *, submitted, **_k):
        return dict(submitted or {})

    monkeypatch.setattr(people, "StudentRepository", Repo)
    monkeypatch.setattr(people, "custom_bag", bag)
    monkeypatch.setattr(people.StudentOut, "model_validate", classmethod(lambda cls, obj: obj))
    monkeypatch.setattr(people, "_ser", lambda r: r)
    with pytest.raises(ValidationError):
        await people.update_student(str(row.id), StudentUpdate(profile={"fatherAadhar": ""}), None, FakeSession(None))
    # An edit that touches no Aadhaar key does not even read the setting.
    db = FakeSession(None)
    await people.update_student(str(row.id), StudentUpdate(profile={"religion": "Jain"}), None, db)
    assert db.reads == 0 and row.profile["religion"] == "Jain"
