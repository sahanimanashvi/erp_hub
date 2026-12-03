"""LIB-032: Reminder on an Overdue row reaches the student and their parents.

The button used to show "Reminder sent to <name>" and send nothing, so it was
removed; this is the reminder it now sends, to the notification bell.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
import uuid
from datetime import date, timedelta
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes import library as routes  # noqa: E402

SCHOOL = uuid.uuid4()
STUDENT_USER = str(uuid.uuid4())
PARENT = str(uuid.uuid4())


def _res(scalar=None, first=None):
    return types.SimpleNamespace(scalar_one_or_none=lambda: scalar, first=lambda: first)


class _Db:
    def __init__(self, loan, student_user=STUDENT_USER) -> None:
        book = types.SimpleNamespace(title="QA Test Book 1")
        self.results = [_res(scalar=loan), _res(scalar=book),
                        _res(first=types.SimpleNamespace(user_id=student_user)), _res(first=None)]
        self.committed = False

    async def execute(self, *_a, **_k):
        return self.results.pop(0)

    async def commit(self):
        self.committed = True


def _loan(due: date, status: str = "issued"):
    return types.SimpleNamespace(id=uuid.uuid4(), book_id=uuid.uuid4(), student_id=uuid.uuid4(),
                                 student_name="QA Student One", due_date=due, status=status)


@pytest.fixture
def sent(monkeypatch):
    out: list[dict] = []

    async def fake_notify(db, **k):
        out.append(k)
        return len(set(k["user_ids"]))

    async def fake_guardians(db, sid):
        return [PARENT]

    async def fake_audit(*_a, **_k):
        return None

    monkeypatch.setattr(routes, "notify_users", fake_notify)
    monkeypatch.setattr(routes, "guardians_of_student", fake_guardians)
    monkeypatch.setattr(routes, "record_audit", fake_audit)
    monkeypatch.setattr(routes, "active_school_id", lambda p: SCHOOL)
    return out


def _remind(db):
    principal = types.SimpleNamespace(user_id=uuid.uuid4())
    return asyncio.run(routes.remind_overdue(str(uuid.uuid4()), principal, db))


def test_lib_032_overdue_loan_notifies_student_and_parent(sent) -> None:
    db = _Db(_loan(date.today() - timedelta(days=3)))
    out = _remind(db)
    assert out == {"sent": 2, "student": 1, "parents": 1}
    assert sent[0]["user_ids"] == [STUDENT_USER, PARENT]
    assert sent[0]["title"] == "Library book overdue"
    assert "'QA Test Book 1'" in sent[0]["body"] and "3 days overdue" in sent[0]["body"]
    assert db.committed


@pytest.mark.parametrize("loan", [_loan(date.today()), _loan(date.today() - timedelta(days=2), "returned")])
def test_lib_032_only_an_overdue_loan_is_reminded(sent, loan) -> None:
    with pytest.raises(AppError, match="overdue"):
        _remind(_Db(loan))
    assert sent == []
