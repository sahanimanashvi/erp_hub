"""Conduct & Health records: no future date, an edit route, and attachments.

Principal BUG-021, BUG-022, BUG-023. The date picker alone allowed nothing later
than today, but the API took any date; an entry could not be edited at all; and a
healthcare entry had nowhere to keep its papers.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
import uuid
from datetime import timedelta

import pytest

_HERE = __import__("pathlib").Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes import student_records as routes  # noqa: E402
from app.school_clock import school_now  # noqa: E402
from app.schemas import StudentRecordAttachment, StudentRecordCreate, StudentRecordUpdate  # noqa: E402

TODAY = school_now().date()


class _Stop(Exception):
    """Raised once the handler is past the checks and reaches the database."""


class _Db:
    """Answers the document lookup with `found` ids, then stops at any write."""

    def __init__(self, row=None, found: list[str] | None = None) -> None:
        self.row = row
        self.found = found or []

    async def get(self, _model, _id):
        return self.row

    async def execute(self, *_a, **_k):
        rows = [types.SimpleNamespace(id=i) for i in self.found]
        return types.SimpleNamespace(all=lambda: rows)

    def add(self, _obj):
        raise _Stop

    async def flush(self):
        raise _Stop


def _create(day, attachments=None, found=None):
    body = StudentRecordCreate(
        student_id=str(uuid.uuid4()), kind="healthcare", title="Vaccination", occurred_on=day,
        attachments=attachments or [],
    )
    principal = types.SimpleNamespace(user_id=uuid.uuid4(), school_id=uuid.uuid4())
    asyncio.run(routes.create_record(body, principal, _Db(found=found)))


def test_tomorrow_is_refused_on_create() -> None:
    with pytest.raises(AppError, match="future"):
        _create(TODAY + timedelta(days=1))


@pytest.mark.parametrize("day", [TODAY, TODAY - timedelta(days=30)])
def test_today_or_earlier_goes_on(day) -> None:
    with pytest.raises(_Stop):
        _create(day)


def test_an_attachment_that_is_not_the_students_is_refused() -> None:
    doc = StudentRecordAttachment(document_id=str(uuid.uuid4()), file_name="card.pdf")
    with pytest.raises(AppError, match="not one of this student"):
        _create(TODAY, attachments=[doc], found=[])


def test_a_malformed_attachment_id_is_refused_before_the_database() -> None:
    doc = StudentRecordAttachment(document_id="not-a-uuid", file_name="card.pdf")
    with pytest.raises(AppError, match="not found"):
        _create(TODAY, attachments=[doc])


def _update(body: StudentRecordUpdate, row=None):
    row = row or types.SimpleNamespace(student_id=uuid.uuid4())
    asyncio.run(routes.update_record(str(uuid.uuid4()), body, types.SimpleNamespace(), _Db(row=row)))


def test_edit_refuses_a_future_date() -> None:
    with pytest.raises(AppError, match="future"):
        _update(StudentRecordUpdate(occurred_on=TODAY + timedelta(days=2)))


def test_edit_refuses_a_blank_title() -> None:
    with pytest.raises(AppError, match="title"):
        _update(StudentRecordUpdate(title="   "))


def test_edit_of_a_missing_record_is_not_found() -> None:
    db = _Db(row=None)
    with pytest.raises(AppError, match="not found"):
        asyncio.run(routes.update_record(str(uuid.uuid4()), StudentRecordUpdate(title="x"), types.SimpleNamespace(), db))
