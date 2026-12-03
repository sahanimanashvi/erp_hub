"""Regressions from the admission-flow test pass (BUG-REPORT 2026-09-24).

Each test pins one defect found on a tablet against the shared backend. They are
unit tests over the schemas and the handlers' source, because none of these
failures were in the SQL: they were missing field rules and a missing step, both
checkable without a database.
"""

from __future__ import annotations

import ast
import inspect
import os
import textwrap
from datetime import date, timedelta

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import academics as adm_academics  # noqa: E402
from app.api.routes import admissions as adm  # noqa: E402
from app.api.routes import people  # noqa: E402
from app.schemas import (  # noqa: E402
    AdmissionCreate,
    AdmissionUpdate,
    PublicEnquiryCreate,
    StudentCreate,
    StudentUpdate,
)
from pydantic import ValidationError as PydanticValidationError  # noqa: E402


# ── ADM-05 / ADM-06 — an enquiry saved a phone nobody could ring ────────────
#
# "12345" and "notanemail" were stored as typed, so the enquiry existed and no
# one could ever follow it up.
@pytest.mark.parametrize("model", [AdmissionCreate, PublicEnquiryCreate])
@pytest.mark.parametrize("bad", ["12345", "1234567890", "98765 43210x", "abcdefghij"])
def test_enquiry_refuses_a_phone_that_is_not_a_mobile(model, bad):
    kw = {"school_slug": "demo"} if model is PublicEnquiryCreate else {}
    with pytest.raises(PydanticValidationError) as e:
        model(applicant_name="QA", phone=bad, **kw)
    # Said in words: both clients show the server's message verbatim, so a
    # regex here would be what the front desk was asked to fix.
    assert "10-digit" in str(e.value)


@pytest.mark.parametrize("model", [AdmissionCreate, PublicEnquiryCreate])
@pytest.mark.parametrize("bad", ["notanemail", "a@b", "@example.com", "who@ example.com"])
def test_enquiry_refuses_an_email_that_is_not_one(model, bad):
    kw = {"school_slug": "demo"} if model is PublicEnquiryCreate else {}
    with pytest.raises(PydanticValidationError) as e:
        model(applicant_name="QA", email=bad, **kw)
    assert "valid email" in str(e.value)


def test_a_real_phone_and_email_are_kept():
    a = AdmissionCreate(applicant_name="QA", phone="9876543210", email="a@example.com")
    assert a.phone == "9876543210"
    assert a.email == "a@example.com"


def test_an_empty_box_means_not_given_rather_than_invalid():
    """The forms send "" for every field left alone; that must not be a 422."""
    a = AdmissionCreate(applicant_name="QA", phone="", email="", notes="", parent_name="")
    assert (a.phone, a.email, a.notes, a.parent_name) == (None, None, None, None)


# ── ADM-11 — a long note became a 500 ───────────────────────────────────────
#
# admission_applications.notes is String(512) and the schema had no limit, so
# Postgres refused the insert and the client was told only "An unexpected error
# occurred" — a server error for a user typing too much.
@pytest.mark.parametrize(
    "field,limit",
    [("notes", 512), ("class_applied", 64), ("parent_name", 256), ("applicant_name", 256)],
)
def test_admission_text_is_bounded_by_its_column(field, limit):
    ok = {"applicant_name": "QA", field: "x" * limit}
    AdmissionCreate(**ok)  # the column's own length still fits

    with pytest.raises(PydanticValidationError) as e:
        AdmissionCreate(**{**ok, field: "x" * (limit + 1)})
    assert "at most" in str(e.value)


def test_updating_an_enquiry_is_bounded_too():
    with pytest.raises(PydanticValidationError):
        AdmissionUpdate(notes="x" * 513)
    with pytest.raises(PydanticValidationError):
        AdmissionUpdate(phone="12345")


# ── ADM-12 — a date of birth in the future ──────────────────────────────────
def test_a_date_of_birth_cannot_be_in_the_future():
    tomorrow = date.today() + timedelta(days=1)
    for model in (StudentCreate, StudentUpdate):
        kw = {"admission_no": "A1", "first_name": "QA"} if model is StudentCreate else {}
        with pytest.raises(PydanticValidationError) as e:
            model(date_of_birth=tomorrow, **kw)
        assert "future" in str(e.value)


def test_today_and_the_past_are_still_birthdays():
    StudentCreate(admission_no="A1", first_name="QA", date_of_birth=date.today())
    StudentCreate(admission_no="A1", first_name="QA", date_of_birth=date(2015, 4, 1))


# ── ADM-02 — the pipeline could mark someone enrolled with no student ───────
#
# "Move to Enrolled" was a PATCH like every other stage button, so the row read
# "Enrolled" and "On the roll" while no Student existed — and because Convert
# and Admit vanish at that stage, the applicant could never be admitted.
def test_patching_the_stage_to_enrolled_is_refused():
    src = inspect.getsource(adm.update_admission)
    assert 'values.get("stage") == "enrolled"' in src
    assert "row.enrolled_student_id" in src
    assert "ValidationError" in src
    # The message has to name the way that does work, or it is just a wall.
    assert "enroll" in src


def test_linking_a_student_still_enrolls():
    """Converting through Start Admission sends the student id; that path stays."""
    src = inspect.getsource(adm.update_admission)
    assert 'values.setdefault("stage", "enrolled")' in src


# ── ADM-04 — the admitted student was a stub ────────────────────────────────
#
# Enrol wrote `parent` and `contact`, which the Start Admission and Edit Student
# forms do not read, so Edit Student showed an empty Father Name over a record
# that held the parent's name.
def test_enrolling_writes_the_keys_the_forms_read():
    src = inspect.getsource(adm.enroll_admission)
    for key in ("fatherName", "fatherContact", "phone", "contact", "className"):
        assert f'"{key}"' in src, f"enrol must write profile.{key}"


def test_enrolling_creates_a_guardian_record():
    """A name in profile JSON is invisible to Parents, and cannot be given a login."""
    src = inspect.getsource(adm.enroll_admission)
    assert "Guardian(" in src
    assert "StudentGuardian(" in src
    assert "is_primary=True" in src


def test_a_missing_guardian_never_blocks_the_admission():
    """Asked of the tree, not of the text: the Guardian write sits inside a try."""
    tree = ast.parse(textwrap.dedent(inspect.getsource(adm.enroll_admission)))

    def guards(node) -> bool:
        return any(
            isinstance(n, ast.Name) and n.id in {"Guardian", "StudentGuardian"}
            for n in ast.walk(node)
        )

    tries = [n for n in ast.walk(tree) if isinstance(n, ast.Try) and guards(n)]
    assert tries, "the guardian write must be inside a try"
    assert any(h.type is not None or h.body for t in tries for h in t.handlers)


# ── ADM-13 — reading one student did not report its guardian ────────────────
#
# The list joined the guardian; the by-id read did not. So a screen that opened
# a child directly showed no parent while the roster it came from showed one.
def test_reading_one_student_joins_its_guardian():
    src = inspect.getsource(people.get_student)
    assert "_primary_guardians" in src
    assert "_with_guardian" in src


# ── ADM-17 — "Class 9" and "class 9" were two classes ───────────────────────
#
# uq_class_school_name is exact, so a pair differing only in case both saved:
# the pickers listed both, students were split between them, and a teacher
# assigned to one could not see the other's roll.
def test_a_duplicate_class_name_is_refused_without_case():
    # The comparison lives in the shared helper both create and update call.
    src = inspect.getsource(adm_academics._reject_duplicate_class_name)
    assert "func.lower" in src
    assert "func.trim" in src
    assert "ConflictError" in src
    assert "_reject_duplicate_class_name" in inspect.getsource(adm_academics.create_class)


def test_only_new_classes_are_held_to_it():
    """A school that already has a pair keeps both — merging moves students,
    timetables and marks, which is the school's decision, not a side effect.

    So an edit is only checked when it actually touches the name (or the
    session the name has to be unique within). Correcting one twin's code or
    description still saves, and neither row is ever forced to merge.
    """
    src = inspect.getsource(adm_academics.update_class)
    assert 'if "name" in sent or "academic_year_id" in sent:' in src
    # …and the class being edited never counts as its own duplicate.
    assert "exclude_id=class_id" in src



# --- ADM-115: a session means the same year however it is spelled -----------

def test_adm_115_year_key_reads_both_spellings():
    from app.api.routes.admissions import _year_key

    # The sample import file writes the long form; schools write the short one.
    assert _year_key("2026-2027") == ("2026", "27")
    assert _year_key("2026-27") == ("2026", "27")
    assert _year_key("2026/2027") == ("2026", "27")
    assert _year_key(" 2026 - 27 ") == ("2026", "27")
    assert _year_key("2026") == ("2026", "27")
    # A different year is a different key — nothing is quietly remapped.
    assert _year_key("2027-28") == ("2027", "28")
    assert _year_key("2025-26") == ("2025", "26")
    assert _year_key("2026-2027") != _year_key("2027-2028")
    # Not a year at all.
    for junk in ("", None, "next year", "26-27", "ADM-2026"):
        assert _year_key(junk) is None, junk


def test_adm_115_an_uploaded_row_is_filed_under_the_schools_own_spelling():
    """'2026-2027' from the sample file belongs in the school's '2026-27'."""
    import asyncio
    import uuid as _uuid
    from types import SimpleNamespace as NS

    from app.api.routes import admissions as adm

    school_year = NS(id=_uuid.uuid4(), name="2026-27", is_current=True)

    class _Res:
        def __init__(self, v):
            self.v = v

        def scalar_one_or_none(self):
            return self.v if not isinstance(self.v, list) else (self.v[0] if self.v else None)

        def scalars(self):
            return iter(self.v if isinstance(self.v, list) else [self.v])

    class DB:
        """No exact-name row exists; the scan over every session finds it."""
        def __init__(self):
            self.calls = 0

        async def execute(self, stmt, params=None):
            self.calls += 1
            # 1st: the exact-name lookup (miss). 2nd: every session.
            return _Res(None) if self.calls == 1 else _Res([school_year])

    assert asyncio.run(adm._year_name(DB(), "2026-2027")) == "2026-27"

    # An exact spelling still short-circuits on the first lookup.
    class ExactDB:
        async def execute(self, stmt, params=None):
            return _Res(school_year)

    assert asyncio.run(adm._year_name(ExactDB(), "2026-27")) == "2026-27"


def test_adm_115_a_year_the_school_has_no_session_for_is_kept_as_given():
    """A genuinely new year must still import rather than being bent to fit."""
    import asyncio

    from app.api.routes import admissions as adm

    class _Res:
        def scalar_one_or_none(self):
            return None

        def scalars(self):
            return iter([])

    class EmptyDB:
        async def execute(self, stmt, params=None):
            return _Res()

    assert asyncio.run(adm._year_name(EmptyDB(), "2031-32")) == "2031-32"
