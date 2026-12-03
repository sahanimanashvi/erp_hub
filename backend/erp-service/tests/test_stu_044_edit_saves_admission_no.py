"""STU-044: Edit Student saves a changed admission number, and names a clash.

`StudentUpdate` had no `admission_no`, so the changed number was dropped and the
save still answered "Student updated". The case could not even plant its
collision.
"""

from __future__ import annotations

import os
import uuid

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from types import SimpleNamespace  # noqa: E402

import pytest  # noqa: E402
from app.api.routes import people  # noqa: E402
from app.schemas import StudentUpdate  # noqa: E402
from skolar_common.exceptions import ConflictError, ValidationError  # noqa: E402


class FakeResult:
    def __init__(self, row):
        self.row = row

    def first(self):
        return self.row


class FakeSession:
    def __init__(self, clash=None):
        self.clash = clash
        self.queries = 0

    async def execute(self, _stmt):
        self.queries += 1
        return FakeResult(self.clash)

    async def flush(self):
        return None

    async def refresh(self, _obj):
        return None


def _student(admission_no="ADM-2026-00018"):
    return SimpleNamespace(id=uuid.uuid4(), admission_no=admission_no, profile={})


def _route(monkeypatch, row):
    class Repo:
        def __init__(self, _db):
            pass

        async def get(self, _id):
            return row

    monkeypatch.setattr(people, "StudentRepository", Repo)
    monkeypatch.setattr(people.StudentOut, "model_validate", classmethod(lambda cls, obj: obj))
    monkeypatch.setattr(people, "_ser", lambda r: r)


def test_the_update_schema_carries_the_admission_number():
    body = StudentUpdate(admission_no="ADM-2026-00020")
    assert body.admission_no == "ADM-2026-00020"
    assert "admission_no" in body.model_fields_set


async def test_a_new_admission_number_is_saved(monkeypatch):
    row = _student()
    _route(monkeypatch, row)
    db = FakeSession()
    await people.update_student(str(row.id), StudentUpdate(admission_no=" ADM-2026-00020 "), None, db)
    assert row.admission_no == "ADM-2026-00020"
    assert db.queries == 1  # the clash check ran


async def test_a_number_another_student_holds_is_refused_by_name(monkeypatch):
    row = _student()
    _route(monkeypatch, row)
    db = FakeSession(clash=("QA Paste", "Two"))
    with pytest.raises(ConflictError, match='"ADM-2026-00017" already belongs to QA Paste Two'):
        await people.update_student(str(row.id), StudentUpdate(admission_no="ADM-2026-00017"), None, db)
    assert row.admission_no == "ADM-2026-00018"


async def test_a_blank_number_is_refused(monkeypatch):
    row = _student()
    _route(monkeypatch, row)
    with pytest.raises(ValidationError):
        await people.update_student(str(row.id), StudentUpdate(admission_no="   "), None, FakeSession())


async def test_an_edit_without_the_number_leaves_it_alone(monkeypatch):
    row = _student()
    _route(monkeypatch, row)
    db = FakeSession()
    await people.update_student(str(row.id), StudentUpdate(first_name="QA"), None, db)
    assert row.admission_no == "ADM-2026-00018"
    assert db.queries == 0
