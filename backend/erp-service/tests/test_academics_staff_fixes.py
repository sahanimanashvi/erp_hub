"""Four bugs from the Class Management / Employee pass (2026-09-26).

1. A new session could not be populated: every class added to it was refused
   as a duplicate of last year's class of the same name.
2. Editing an employee's ID reported success and changed nothing.
3. "Delete employee" only deactivated — the same thing the "Mark inactive"
   entry beside it does — so the employee stayed on the roster.
4. A subject added with no session in the search bar was filed under no
   session, and vanished the moment one was picked.
"""

from __future__ import annotations

import inspect
import os
import pathlib

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app import models  # noqa: E402
from app.api.routes import academics, people  # noqa: E402
from app.schemas import StaffUpdate, SubjectCreate  # noqa: E402


# ── 1 — a new session could not be given any classes ───────────────────────
def test_a_class_name_is_unique_per_session_not_per_school():
    """`uq_class_school_name` was (school, name), so 2026-27's Class 1 read as
    a duplicate of 2025-26's and the whole new session was unpopulatable."""
    names = {c.name for c in models.SchoolClass.__table__.constraints if c.name}
    assert "uq_class_school_year_name" in names
    assert "uq_class_school_name" not in names

    key = next(
        c for c in models.SchoolClass.__table__.constraints
        if c.name == "uq_class_school_year_name"
    )
    assert [col.name for col in key.columns] == ["school_id", "academic_year_id", "name"]
    # Classes predating the Session picker carry no session; NULLS NOT DISTINCT
    # keeps them colliding on name alone, exactly as the old key made them.
    assert key.dialect_kwargs.get("postgresql_nulls_not_distinct") is True


def test_the_route_checks_the_name_within_its_own_session():
    src = inspect.getsource(academics._reject_duplicate_class_name)
    assert "models.SchoolClass.academic_year_id == scope" in src
    assert "models.SchoolClass.academic_year_id.is_(None)" in src
    # And says which scope it clashed in, so "already has a class called…" is
    # not read as the whole school when it is only this session.
    assert '"This session"' in src


def test_a_session_id_is_matched_as_an_id_not_as_text():
    """The body carries ids as strings and the row reads them back as UUIDs;
    "550E8400-…" and "550e8400-…" are the same id but not the same string."""
    assert academics._as_uuid("", "session") is None
    assert academics._as_uuid(None, "session") is None
    upper = "550E8400-E29B-41D4-A716-446655440000"
    assert academics._as_uuid(upper, "session") == academics._as_uuid(upper.lower(), "session")
    with pytest.raises(Exception, match="not a valid session"):
        academics._as_uuid("not-an-id", "session")


def test_the_migration_replaces_the_school_wide_key():
    src = pathlib.Path("alembic/versions/0048_class_session_scope.py").read_text(
        encoding="utf-8"
    )
    assert "uq_class_school_year_name" in src
    assert "ON classes (school_id, academic_year_id, name)" in src
    assert "NULLS NOT DISTINCT" in src
    assert "DROP CONSTRAINT IF EXISTS uq_class_school_name" in src


def test_a_picker_can_ask_for_one_session_s_classes():
    """Two sessions now hold a class of the same name, so a picker that asked
    for all of them showed "Class 1" twice with no way to tell them apart."""
    assert "academic_year_id" in inspect.signature(academics.list_classes).parameters
    src = inspect.getsource(academics.list_classes)
    # Another session's classes stay out; a class with no session is in every
    # session (TEST 2 BUG-044 re-test), see test_sheet_r7_044_sessionless_classes.
    assert "or_(cls.academic_year_id == academic_year_id, cls.academic_year_id.is_(None))" in src


# ── 2 — an employee's ID could not be changed ──────────────────────────────
def test_the_edit_form_s_employee_id_reaches_the_record():
    """The roster's edit form sends employee_no; StaffUpdate did not declare
    it, so pydantic dropped it and the save reported success regardless."""
    assert "employee_no" in StaffUpdate.model_fields
    sent = StaffUpdate(employee_no="EMP-7").model_dump(exclude_unset=True)
    assert sent == {"employee_no": "EMP-7"}


def test_every_field_the_form_sends_is_accepted():
    # Mirrors toCreatePayload() in the principal portal's AddTeacherForm.
    form = {
        "employee_no", "first_name", "last_name", "email",
        "phone", "designation", "status", "profile",
    }
    assert form <= set(StaffUpdate.model_fields)


def test_a_taken_employee_id_is_named_not_a_500():
    """`uq_staff_school_empno` was uncaught, so a clash 500'd and the roster
    said "Could not save" — which reads exactly like the edit being ignored."""
    src = inspect.getsource(people._reject_duplicate_employee_no)
    assert "ConflictError" in src
    assert "already belongs to" in src
    for fn in (people.create_staff, people.update_staff):
        assert "_reject_duplicate_employee_no" in inspect.getsource(fn)
    # The employee being edited must not count as their own duplicate.
    assert "exclude_id=staff_id" in inspect.getsource(people.update_staff)


# ── 3 — "Delete employee" did not delete ───────────────────────────────────
def test_deleting_an_employee_erases_them():
    """It used to set status='inactive' and stop — identical to the "Mark
    inactive" entry beside it in the same menu, so the row never left."""
    src = inspect.getsource(people.delete_staff)
    assert "_purge_staff" in src
    assert "UPDATE staff SET status = 'inactive'" not in src


def test_the_purge_is_reached_at_all():
    """_purge_staff was written for this and never called from anywhere."""
    # Functions only: Python 3.13 cannot always give a class's source (Pydantic
    # models raise "source code not available"), and only a function calls it.
    callers = [
        name for name, fn in vars(people).items()
        if inspect.isfunction(fn) and fn.__module__ == people.__name__
        and "_purge_staff(" in inspect.getsource(fn)
    ]
    assert "delete_staff" in callers


def test_marking_inactive_is_still_how_a_record_is_kept():
    """Deactivating is right for someone who left mid-year — it stays a PATCH
    of `status`, which StaffUpdate still carries."""
    assert "status" in StaffUpdate.model_fields
    assert "Mark inactive" in inspect.getsource(people.delete_staff)


# ── 4 — a subject was filed under no session ───────────────────────────────
def test_a_subject_carries_the_session_it_was_added_to():
    body = SubjectCreate(name="Maths", code="002", academic_year_id="a-year")
    assert body.model_dump()["academic_year_id"] == "a-year"


def test_a_duplicate_subject_code_is_named_not_a_500():
    """uq_subject_scope_code was uncaught: the request 500'd and Manage
    Subject showed the generic "Could not save", indistinguishable from the
    subject simply not being added."""
    src = inspect.getsource(academics._reject_duplicate_subject_code)
    assert "ConflictError" in src
    assert "already uses the code" in src
    assert "_reject_duplicate_subject_code" in inspect.getsource(academics.create_subject)


@pytest.mark.parametrize("scope", ["academic_year_id", "class_id"])
def test_an_empty_scope_is_compared_as_null(scope):
    """NULLS NOT DISTINCT is what the index does, so the check has to use
    IS NULL where the scope is empty rather than comparing against "None"."""
    src = inspect.getsource(academics._reject_duplicate_subject_code)
    assert "column.is_(None)" in src
    assert f"models.Subject.{scope}" in src


def test_the_same_code_in_another_session_is_allowed():
    """Codes are reused across sessions and classes — "002" is Nursery Urdu
    and Class 1 Urdu — so the check is scoped, never school-wide."""
    src = inspect.getsource(academics._reject_duplicate_subject_code)
    assert "models.Subject.academic_year_id" in src
    assert "models.Subject.class_id" in src
