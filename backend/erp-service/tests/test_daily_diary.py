"""Sheet round 11, BUG-159..161: the Daily Diary flow.

Who may write it (the principal any class, a teacher only the classes they
teach, nobody else), one diary per section per day (BUG-160) in both the diary
route and the generic record store, and that a teacher changes only their own.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import date
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError, ConflictError, ForbiddenError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

from app.api.routes import diary  # noqa: E402
from app.models import ModuleRecord  # noqa: E402
from app.record_rules import check_unique  # noqa: E402

SCHOOL = str(uuid.uuid4())
SEC_A, SEC_B = str(uuid.uuid4()), str(uuid.uuid4())


def who(role: Role, user: str | None = None) -> Principal:
    return Principal(user_id=user or str(uuid.uuid4()), school_id=SCHOOL, role=role)


# ---------------------------------------------------------------- who writes

def test_the_principal_writes_for_any_class():
    assert diary.writer_kind(who(Role.PRINCIPAL)) == "admin"


def test_a_teacher_writes_as_a_teacher():
    assert diary.writer_kind(who(Role.TEACHER)) == "teacher"


@pytest.mark.parametrize("role", [Role.STUDENT, Role.PARENT, Role.STAFF, Role.ACCOUNTANT])
def test_nobody_else_writes(role):
    with pytest.raises(ForbiddenError):
        diary.writer_kind(who(role))


def test_a_teacher_cannot_write_for_a_class_they_do_not_teach(monkeypatch):
    async def mine(principal, db):
        return {SEC_A}
    monkeypatch.setattr(diary, "my_section_ids", mine)
    body = diary.DiaryIn(section_id=SEC_B, date=date(2026, 11, 28), diary="Bring the atlas")
    with pytest.raises(ForbiddenError):
        asyncio.run(diary.create_diary(body=body, principal=who(Role.TEACHER), db=None))


def test_a_teacher_changes_only_their_own_entries():
    me = str(uuid.uuid4())
    theirs = ModuleRecord(school_id=SCHOOL, module=diary.MODULE, data={}, created_by=uuid.uuid4())
    mine = ModuleRecord(school_id=SCHOOL, module=diary.MODULE, data={}, created_by=uuid.UUID(me))
    with pytest.raises(ForbiddenError):
        diary._assert_may_change(who(Role.TEACHER, me), "teacher", theirs)
    diary._assert_may_change(who(Role.TEACHER, me), "teacher", mine)
    diary._assert_may_change(who(Role.PRINCIPAL), "admin", theirs)


# ------------------------------------------------------ one per section per day

def test_same_section_same_day_is_the_same_entry():
    a = {"sectionId": SEC_A, "date": "2026-11-28"}
    assert diary.same_entry(a, {"sectionId": SEC_A, "date": "2026-11-28"})
    assert not diary.same_entry(a, {"sectionId": SEC_A, "date": "2026-11-27"})
    assert not diary.same_entry(a, {"sectionId": SEC_B, "date": "2026-11-28"})


def test_entries_saved_without_an_id_compare_by_class_and_section():
    a = {"className": "Class 6", "sectionName": "A", "date": "2026-11-28"}
    assert diary.same_entry(a, {"className": " class  6", "sectionName": "a", "date": "2026-11-28"})
    assert not diary.same_entry(a, {"className": "Class 6", "sectionName": "B", "date": "2026-11-28"})


def test_the_refusal_names_the_entry_to_open():
    row = ModuleRecord(school_id=SCHOOL, module=diary.MODULE,
                       data={"className": "Class 6", "sectionName": "A", "date": "2026-11-28"})
    row.id = uuid.uuid4()
    err = diary.duplicate_error(row)
    assert isinstance(err, ConflictError)
    assert err.details == {"existing_id": str(row.id)}
    assert "Class 6 - Section A" in err.message and "2026-11-28" in err.message


def test_the_record_store_refuses_a_second_diary_for_that_day():
    on_file = [{"sectionId": SEC_A, "date": "2026-11-28", "diary": "x"}]
    with pytest.raises(AppError):
        check_unique("comm-daily-diary", {"sectionId": SEC_A, "date": "2026-11-28", "diary": "y"}, on_file, changed=None)
    # Another day, or another section, is a new diary.
    check_unique("comm-daily-diary", {"sectionId": SEC_A, "date": "2026-11-29"}, on_file, changed=None)
    check_unique("comm-daily-diary", {"sectionId": SEC_B, "date": "2026-11-28"}, on_file, changed=None)
    # Editing the text of an entry does not trip over itself.
    check_unique("comm-daily-diary", {"sectionId": SEC_A, "date": "2026-11-28"}, on_file, changed={"diary"})
