"""Bulk Import: one row per student per session, with the admission form's details.

A school moving onto Skolar has years of records. The import took one row per
student and put everyone into the current session only, with a dozen columns;
anything else on the sheet (Aadhaar, parents, address, last year's class) was
dropped. Now a row may name its session, the same student may appear once per
session to bring their class history, and the admission form's details are
stored where the profile reads them.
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
    """Every class/section and every named session exists; these cases are about the rules."""

    async def section(_db, _class_name, _section_name, _year_id=None):
        return "section-id", None

    async def session(_db, name):
        return ("year-" + migration._session_year(name), None) if (name or "").strip() else (None, None)

    monkeypatch.setattr(migration, "_resolve_section", section)
    monkeypatch.setattr(migration, "_resolve_session", session)


def _row(**kw) -> dict:
    base = {"admission_no": "ADM-1", "first_name": "Aadhya", "class_name": "Class 5", "section_name": "A", "roll_no": "1",
            "gender": "Female", "date_of_birth": "2016-05-13", "father_name": "Rakesh Das", "father_phone": "9876500001"}
    return base | kw


@pytest.mark.parametrize("name", ["2024-25", "2024-2025", "2024/25", " 2024 - 25 "])
def test_a_session_is_known_by_its_starting_year_however_it_is_written(name):
    assert migration._session_year(name) == "2024"


def test_the_template_columns_are_accepted_by_the_row_schema():
    row = RawRow(admission_no="ADM-1", first_name="Aadhya", session="2024-25", session_status="Promoted",
                 aadhaar="238415381406", father_name="Rakesh Das", mother_phone="9876500002", pincode="411005")
    assert row.session == "2024-25" and row.father_name == "Rakesh Das" and row.pincode == "411005"


@pytest.mark.asyncio
async def test_the_same_roll_in_two_sessions_is_not_a_clash():
    seen: dict = {}
    assert await migration._validate_row(None, _row(session="2024-25"), seen, 0) == []
    assert await migration._validate_row(None, _row(admission_no="ADM-2", session="2025-26"), seen, 1) == []


@pytest.mark.asyncio
async def test_the_same_roll_in_one_session_still_is():
    seen: dict = {}
    await migration._validate_row(None, _row(session="2024-25"), seen, 0)
    errs = await migration._validate_row(None, _row(admission_no="ADM-2", session="2024-2025"), seen, 1)
    assert errs == ["duplicate roll 1 in Class 5-A (row 1)"]


@pytest.mark.asyncio
async def test_one_student_on_one_row_per_session_is_their_class_history():
    seen: dict = {}
    for i, (session, klass) in enumerate([("2022-23", "Class 3"), ("2023-24", "Class 4"), ("2024-25", "Class 5")]):
        assert await migration._validate_row(None, _row(session=session, class_name=klass), seen, i) == []


@pytest.mark.asyncio
async def test_one_student_twice_in_the_same_session_is_refused():
    seen: dict = {}
    await migration._validate_row(None, _row(session="2024-25"), seen, 0)
    errs = await migration._validate_row(None, _row(session="2024-25", roll_no="2", section_name="B"), seen, 1)
    assert errs == ["ADM-1 is already in this session at row 1"]


@pytest.mark.asyncio
@pytest.mark.parametrize(("col", "value", "message"), [
    ("aadhaar", "123456789012", "bad student Aadhaar"),
    ("father_aadhaar", "98765", "bad father Aadhaar"),
    ("mother_aadhaar", "0123 4567 8901", "bad mother Aadhaar"),
    ("apaar", "12345", "bad APAAR"),
    ("session_status", "graduated-ish", "bad session_status"),
    ("orig_admission_date", "31/04/2021", "bad admission date"),
])
async def test_a_detail_in_the_wrong_shape_is_named(col, value, message):
    errs = await migration._validate_row(None, _row(**{col: value}), {}, 0)
    assert len(errs) == 1 and errs[0].startswith(message), errs


@pytest.mark.asyncio
async def test_details_in_the_right_shape_pass_with_spaces_and_hyphens():
    row = _row(aadhaar="2384 1538 1406", father_aadhaar="4281-4778-4840", apaar="7847 5127 4896",
               session_status="Passed out", orig_admission_date="2021-04-06")
    assert await migration._validate_row(None, row, {}, 0) == []


@pytest.mark.parametrize(("word", "status"), [
    ("Promoted", "promoted"), ("Passed out", "completed"), ("Left", "withdrawn"),
    ("TC issued", "transferred"), ("", None),
])
def test_session_status_words_map_to_enrollment_statuses(word, status):
    assert migration._session_status({"session_status": word}) == status


def test_profile_keys_are_the_ones_the_admission_form_writes():
    """The profile, the Identifiers tab and the APAAR page read these exact keys."""
    keys = {k for ks in migration._PROFILE_KEYS.values() for k in ks}
    for k in ("aadhar", "aadhaar", "fatherAadhar", "motherAadhar", "pen", "apaar", "smartCard", "regNo",
              "remarks", "bloodGroup", "fatherName", "motherName", "address", "city", "pincode"):
        assert k in keys, k


def _lookup(monkeypatch, classes, sections):
    """The two reads _resolve_section makes, answered from lists."""
    monkeypatch.undo()

    async def named(_db, name):
        return [(cid, year) for cid, year, cname in classes if " ".join(cname.split()).lower() == " ".join(name.split()).lower()]

    async def section_in(_db, cid, name):
        return next((sid for sid, c, sname in sections if c == cid and sname.lower() == name.strip().lower()), None)

    monkeypatch.setattr(migration, "_classes_named", named)
    monkeypatch.setattr(migration, "_section_in", section_in)


@pytest.mark.asyncio
async def test_a_section_is_found_under_either_of_two_classes_with_one_name(monkeypatch):
    """DPS School had two "Class 7"s; 7-A was refused because only the first was searched."""
    _lookup(monkeypatch, [("c7-b-only", "next-year", "Class 7"), ("c7-has-a", "this-year", "Class 7")],
            [("sec-7b", "c7-b-only", "B"), ("sec-7a", "c7-has-a", "A")])
    assert await migration._resolve_section(None, "Class 7", "A") == ("sec-7a", None)
    assert await migration._resolve_section(None, "Class 7", "A", "next-year") == ("sec-7a", None)
    assert await migration._resolve_section(None, "Class 7", "C") == (None, "section not found: Class 7-C")


@pytest.mark.asyncio
async def test_the_rows_own_session_class_is_preferred(monkeypatch):
    """Classes belong to a session: a 2025-26 row goes to 2025-26's Class 1, not this year's."""
    _lookup(monkeypatch, [("c1-now", "y2026", "Class 1"), ("c1-then", "y2025", "Class 1")],
            [("c1-now-A", "c1-now", "A"), ("c1-then-A", "c1-then", "A")])
    assert await migration._resolve_section(None, "Class 1", "A", "y2025") == ("c1-then-A", None)
    assert await migration._resolve_section(None, "Class 1", "A", "y2026") == ("c1-now-A", None)


@pytest.mark.asyncio
async def test_names_match_whatever_the_case_and_spacing(monkeypatch):
    """"class 7" and "CLASS  7" are the school's Class 7, not a new class."""
    _lookup(monkeypatch, [("c7", "y", "Class 7")], [("c7-a", "c7", "A")])
    assert await migration._resolve_section(None, "class 7", "a") == ("c7-a", None)
    assert await migration._resolve_section(None, " CLASS  7 ", "A") == ("c7-a", None)
