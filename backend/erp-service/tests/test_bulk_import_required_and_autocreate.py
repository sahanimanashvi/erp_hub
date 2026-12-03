"""Bulk Import: the fields a student cannot be admitted without, and a sheet
that names a session, class or section the school has not set up.

Gender and a mobile number were marked optional in the template, so a sheet
could bring in a child nobody could call. They are required now, with the date
of birth, the class and section, and one parent's name - what the Add Student
form insists on. Phones are read the way people type them (+91, spaces, a
leading 0) and stored as ten digits.

A session, class or section the sheet names that is not set up used to fail the
row ("section not found"). For the principal (who can add them under
Academics) it is added at commit and the student placed in it; one that
already exists, however its name is cased or spaced, is used and not made
again. Anyone else still gets the error, now saying who can fix it.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import migration  # noqa: E402


@pytest.fixture
def not_set_up(monkeypatch):
    """A school with no sessions, classes or sections at all."""
    async def no_section(_db, class_name, section_name, _year_id=None):
        return (None, f"class not found: {class_name}") if class_name else (None, None)

    async def no_session(_db, name):
        return (None, f"session not found: {name}") if (name or "").strip() else (None, None)

    monkeypatch.setattr(migration, "_resolve_section", no_section)
    monkeypatch.setattr(migration, "_resolve_session", no_session)


def _row(**kw) -> dict:
    base = {"admission_no": "ADM-1", "first_name": "Aadhya", "gender": "Female", "date_of_birth": "2016-05-13",
            "class_name": "Class 5", "section_name": "A", "roll_no": "1",
            "father_name": "Rakesh Das", "father_phone": "9876500001"}
    return {k: v for k, v in (base | kw).items() if v is not None}


async def _errs(row, can_create=True):
    return await migration._validate_row(None, row, {}, 0, can_create)


@pytest.mark.asyncio
@pytest.mark.parametrize("col,err", [
    ("gender", "missing gender"), ("date_of_birth", "missing date_of_birth"),
    ("class_name", "missing class"), ("section_name", "missing section"),
])
async def test_the_admission_fields_are_required(not_set_up, col, err):
    assert err in await _errs(_row(**{col: None}))
    assert err in await _errs(_row(**{col: "  "}))


@pytest.mark.asyncio
async def test_a_parent_and_a_mobile_number_are_required(not_set_up):
    errs = await _errs(_row(father_name=None, father_phone=None))
    assert any(e.startswith("missing parent") for e in errs)
    assert any(e.startswith("missing mobile number") for e in errs)
    # Any one parent will do.
    assert await _errs(_row(father_name=None, father_phone=None, mother_name="Priya", mother_phone="9876500002")) == []
    assert await _errs(_row(father_name=None, father_phone=None, guardian_name="Uncle", guardian_phone="9876500003")) == []


@pytest.mark.parametrize("typed", ["9876500001", "98765 00001", "+91 98765-00001", "+919876500001",
                                   "919876500001", "09876500001", "(98765) 00001"])
def test_a_mobile_number_is_read_however_it_is_typed(typed):
    assert migration._mobile(typed) == "9876500001"


@pytest.mark.parametrize("junk", ["12345", "1234567890", "5876500001", "98765000011", "abc", ""])
def test_a_number_that_is_not_a_mobile_is_refused(junk):
    assert migration._mobile(junk) is None


@pytest.mark.asyncio
async def test_a_bad_mobile_is_refused_at_validate(not_set_up):
    assert "bad mother phone: 12345 (a 10-digit mobile number starting with 6, 7, 8 or 9)" in await _errs(_row(mother_phone="12345"))


@pytest.mark.asyncio
async def test_what_is_not_set_up_is_no_error_for_the_principal(not_set_up):
    assert await _errs(_row(session="2019-20", class_name="Class 9", section_name="C")) == []


@pytest.mark.asyncio
async def test_anyone_else_is_told_who_can_set_it_up(not_set_up):
    errs = await _errs(_row(session="2019-20"), can_create=False)
    assert "session not found: 2019-20 (add it under Academic Years, or ask the principal to upload)" in errs
    assert "class not found: Class 5 (add it under Academics, or ask the principal to upload)" in errs


@pytest.mark.asyncio
async def test_a_name_that_could_not_be_set_up_is_still_refused(not_set_up):
    errs = await _errs(_row(session="2019-21", class_name="Class #5"))
    assert any(e.startswith("bad session: 2019-21") for e in errs)
    assert any(e.startswith("bad class: Class #5") for e in errs)


def test_a_new_class_gets_the_level_academics_would_give_it():
    assert migration._class_level("Class 7") == 7
    assert migration._class_level("XI Science") == 0
    assert migration._class_level("LKG") == 0


# --------------------------------------------------------------------------- #
# _ensure_section: find, and only then make
# --------------------------------------------------------------------------- #
class _Made:
    def __init__(self, id_, name):
        self.id, self.name = id_, name


@pytest.fixture
def setup(monkeypatch):
    """Classes and sections in lists; creating one appends to them."""
    state = {"classes": [], "sections": []}

    async def named(_db, name):
        return [(c["id"], c["year"]) for c in state["classes"] if migration._norm(c["name"]) == migration._norm(name)]

    async def section_in(_db, cid, name):
        return next((s["id"] for s in state["sections"] if s["class"] == cid and migration._norm(s["name"]) == migration._norm(name)), None)

    class Classes:
        def __init__(self, _db):
            pass

        async def create(self, **kw):
            c = {"id": f"cls-{len(state['classes'])}", "name": kw["name"], "year": kw["academic_year_id"], **kw}
            state["classes"].append(c)
            return _Made(c["id"], c["name"])

    class Sections:
        def __init__(self, _db):
            pass

        async def create(self, **kw):
            s = {"id": f"sec-{len(state['sections'])}", "class": kw["class_id"], "name": kw["name"], **kw}
            state["sections"].append(s)
            return _Made(s["id"], s["name"])

    monkeypatch.setattr(migration, "_classes_named", named)
    monkeypatch.setattr(migration, "_section_in", section_in)
    monkeypatch.setattr(migration, "ClassRepository", Classes)
    monkeypatch.setattr(migration, "SectionRepository", Sections)
    return state


@pytest.mark.asyncio
async def test_a_missing_class_and_section_are_made_once(setup):
    created: dict = {}
    first = await migration._ensure_section(None, "school", "Class 9", "c", "y2026", "y2026", created)
    again = await migration._ensure_section(None, "school", "class  9", "C", "y2026", "y2026", created)
    assert first == again == "sec-0"
    assert len(setup["classes"]) == 1 and len(setup["sections"]) == 1
    assert setup["classes"][0]["level"] == 9 and setup["classes"][0]["academic_year_id"] == "y2026"
    assert setup["sections"][0]["name"] == "C" and setup["sections"][0]["capacity"] == 40
    assert created == {"classes": ["cls-0"], "sections": ["sec-0"], "names": ["class Class 9", "section Class 9-C"]}


@pytest.mark.asyncio
async def test_an_existing_section_is_used_and_nothing_is_made(setup):
    setup["classes"].append({"id": "c5", "name": "Class 5", "year": "y2026"})
    setup["sections"].append({"id": "c5-a", "class": "c5", "name": "A"})
    created: dict = {}
    assert await migration._ensure_section(None, "school", "CLASS 5", "a", "y2026", "y2026", created) == "c5-a"
    assert created == {} and len(setup["classes"]) == 1 and len(setup["sections"]) == 1


@pytest.mark.asyncio
async def test_a_new_section_goes_into_the_existing_class(setup):
    setup["classes"].append({"id": "c5", "name": "Class 5", "year": "y2026"})
    setup["sections"].append({"id": "c5-a", "class": "c5", "name": "A"})
    created: dict = {}
    sid = await migration._ensure_section(None, "school", "Class 5", "B", None, "y2026", created)
    assert len(setup["classes"]) == 1 and setup["sections"][-1] == {**setup["sections"][-1], "id": sid, "class": "c5", "name": "B"}
    assert created["names"] == ["section Class 5-B"]


@pytest.mark.asyncio
async def test_another_sessions_class_is_left_alone(setup):
    """Classes belong to a session: 2019-20's Class 5-B is not added to this year's Class 5."""
    setup["classes"].append({"id": "c5-now", "name": "Class 5", "year": "y2026"})
    created: dict = {}
    await migration._ensure_section(None, "school", "Class 5", "B", "y2019", "y2026", created)
    assert [c["year"] for c in setup["classes"]] == ["y2026", "y2019"]
    assert setup["sections"][0]["class"] == setup["classes"][1]["id"]
