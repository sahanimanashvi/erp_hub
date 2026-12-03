"""Principal TEST 1 BUG-005: an imported row gives the student record the Add
Student form gives.

The tester compared Search Student's Add Student form with the import sheet and
found the data did not match. Now the sheet takes one Full Name (split as the
form splits it), the rest of what the forms collect (height, weight, parents'
qualifications, permanent address, previous education, fee plan, hostel,
transport) is stored under the profile keys the forms write, and the school's
"Require Aadhaar at admission" setting applies to each row as it does to the form.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import migration  # noqa: E402
from app.schemas import RawRow  # noqa: E402


@pytest.fixture(autouse=True)
def _offline(monkeypatch):
    """Every class, section and session exists: these cases are about the row's own rules."""
    async def section(_db, _class_name, _section_name, _year_id=None):
        return "section-id", None

    async def session(_db, name):
        return ("year-id", None) if (name or "").strip() else (None, None)

    monkeypatch.setattr(migration, "_resolve_section", section)
    monkeypatch.setattr(migration, "_resolve_session", session)


def _row(**kw) -> dict:
    base = {"admission_no": "ADM-1", "first_name": "Aadhya", "gender": "Female", "date_of_birth": "2016-05-13",
            "class_name": "Class 5", "section_name": "A", "father_name": "Rakesh Das", "father_phone": "9876500001"}
    return {k: v for k, v in (base | kw).items() if v is not None}


async def _errs(row, **kw):
    return await migration._validate_row(None, row, {}, 0, False, **kw)


# --- Full Name, as on the form ----------------------------------------------
def test_a_full_name_is_split_as_the_form_splits_it():
    row = RawRow(admission_no="ADM-1", name="  Aarav  Kumar Mehta ")
    assert (row.first_name, row.last_name) == ("Aarav", "Kumar Mehta")
    assert RawRow(admission_no="ADM-1", name="Aarav").last_name is None


def test_first_and_last_name_columns_still_win():
    row = RawRow(admission_no="ADM-1", name="Someone Else", first_name="Aarav", last_name="Mehta")
    assert (row.first_name, row.last_name) == ("Aarav", "Mehta")


@pytest.mark.asyncio
async def test_a_row_with_no_name_is_refused():
    raw = RawRow(admission_no="ADM-1").model_dump()
    assert "missing name" in await _errs(raw | {k: v for k, v in _row().items() if k != "first_name"})


# --- required, as the form requires ------------------------------------------
@pytest.mark.asyncio
async def test_the_students_contact_no_is_a_mobile_number():
    """The form's Contact No. / Phone counts, as a parent's mobile does."""
    assert await _errs(_row(father_phone=None, phone="98765 00009")) == []
    errs = await _errs(_row(father_phone=None))
    assert any(e.startswith("missing mobile number") and "Contact No." in e for e in errs)


@pytest.mark.asyncio
async def test_aadhaar_is_required_while_the_school_requires_it():
    errs = await _errs(_row(), require_aadhaar=True)
    assert [e.split(" (")[0] for e in errs] == ["missing student Aadhaar", "missing father Aadhaar", "missing mother Aadhaar"]
    assert all("Admission Settings" in e for e in errs)
    full = _row(aadhaar="2384 1538 1406", father_aadhaar="4281-4778-4840", mother_aadhaar="534215381406")
    assert await _errs(full, require_aadhaar=True) == []


@pytest.mark.asyncio
async def test_aadhaar_stays_optional_when_the_school_turned_it_off():
    assert await _errs(_row(), require_aadhaar=False) == []
    # A number that is there is still checked.
    assert (await _errs(_row(aadhaar="12345"), require_aadhaar=False))[0].startswith("bad student Aadhaar")


# --- the form's choices ------------------------------------------------------
@pytest.mark.asyncio
@pytest.mark.parametrize(("col", "typed", "saved"), [
    ("hostel_required", "yes", "Yes"), ("hostel_required", "N", "No"),
    ("transport_required", "one way", "One Way"), ("transport_required", "BOTH WAY", "Both Way"),
    ("transport_required", "No", "No"),
])
async def test_hostel_and_transport_take_the_forms_choices(col, typed, saved):
    assert migration._choice(col, typed) == saved
    assert await _errs(_row(**{col: typed})) == []


@pytest.mark.asyncio
async def test_an_answer_the_form_does_not_offer_is_refused():
    assert (await _errs(_row(hostel_required="maybe")))[0].startswith("bad Hostel Required: maybe")
    assert (await _errs(_row(transport_required="Daily")))[0].startswith("bad Transport Required: Daily")


@pytest.mark.asyncio
async def test_the_fee_plan_is_one_of_the_schools():
    plans = ["Sibling Discount", "REGULAR", "CONCESSION"]
    assert await _errs(_row(fee_plan="sibling discount"), fee_plans=plans) == []
    errs = await _errs(_row(fee_plan="Gold"), fee_plans=plans)
    assert errs == ["fee plan not found: Gold (the school's plans: Sibling Discount, REGULAR, CONCESSION)"]


class _Db:
    """Answers the one settings read _fee_plan_names makes."""

    def __init__(self, value):
        self.value = value

    async def execute(self, *_a, **_k):
        value = self.value

        class _R:
            def scalar_one_or_none(self):
                return value
        return _R()


@pytest.mark.asyncio
async def test_fee_plans_are_the_schools_own_and_the_two_defaults():
    names = await migration._fee_plan_names(_Db({"plans": [{"name": " Sibling Discount "}, {"name": ""}, {"name": "REGULAR"}]}))
    assert names == ["Sibling Discount", "REGULAR", "CONCESSION"]
    assert await migration._fee_plan_names(_Db(None)) == ["REGULAR", "CONCESSION"]


# --- stored where the forms store it -------------------------------------------
def _sheet_row() -> dict:
    return RawRow(
        admission_no="ADM-1", name="Aarav Mehta", height="4.8", weight="38", orig_admission_date="2025-04-03",
        father_name="Rakesh Mehta", father_phone="+91 98765-00001", father_email="rakesh@example.com",
        father_qualification="Graduate", mother_name="Priya Mehta", mother_phone="9876500002",
        mother_qualification="Post Graduate", guardian_name="Uncle Ravi", guardian_phone="9876500003",
        address="12 MG Road", permanent_address="Village Rampur", fee_plan="regular",
        prev_course="Class 6", prev_passing_year="2025", prev_marks="82%", prev_institution="St. Mary's School",
        hostel_required="yes", hostel_name="Tagore House", hostel_room="12",
        transport_required="both way", transport_route="Route 3", bus_no="MH12 AB 1234",
    ).model_dump()


def test_a_row_fills_the_profile_keys_the_add_student_forms_write():
    profile: dict = {}
    assert migration._fill_profile(_sheet_row(), profile, ["REGULAR", "CONCESSION"]) > 0
    expected = {
        # Start Admission's keys
        "height": "4.8", "weight": "38", "fatherQualification": "Graduate", "motherQualification": "Post Graduate",
        "permanentAddress": "Village Rampur", "currentAddress": "12 MG Road", "feePlan": "REGULAR",
        "joiningDate": "2025-04-03", "hostelRequired": "Yes", "hostelName": "Tagore House", "hostelRoom": "12",
        "transportRequired": "Both Way", "transportRoute": "Route 3", "busNo": "MH12 AB 1234",
        "guardianName": "Uncle Ravi", "guardianPhone": "9876500003",
        # Search Student's Add Student dialog's keys
        "admissionDate": "2025-04-03", "address": "12 MG Road", "fatherContact": "9876500001",
        "motherContact": "9876500002", "parentEmail": "rakesh@example.com", "parent": "Rakesh Mehta",
        "fatherName": "Rakesh Mehta", "motherName": "Priya Mehta",
        # No Contact No. on the row: the father's, as the dialog saves it.
        "contact": "9876500001", "phone": "9876500001",
    }
    for key, value in expected.items():
        assert profile.get(key) == value, (key, profile.get(key))
    assert profile["academic"] == [{"course": "Class 6", "passingYear": "2025", "marks": "82%",
                                    "institution": "St. Mary's School"}]


def test_the_students_own_contact_comes_first():
    profile: dict = {}
    migration._fill_profile(_sheet_row() | {"phone": "9876500009"}, profile)
    assert profile["phone"] == profile["contact"] == "9876500009"


def test_what_the_school_already_recorded_is_not_overwritten():
    profile = {"height": "5.0", "academic": [{"course": "Class 5"}], "contact": "9000000000"}
    migration._fill_profile(_sheet_row(), profile)
    assert profile["height"] == "5.0" and profile["academic"] == [{"course": "Class 5"}]
    assert profile["contact"] == "9000000000"


def test_a_row_without_previous_education_adds_no_academic_row():
    profile: dict = {}
    migration._fill_profile({"admission_no": "ADM-1", "first_name": "A"}, profile)
    assert "academic" not in profile
