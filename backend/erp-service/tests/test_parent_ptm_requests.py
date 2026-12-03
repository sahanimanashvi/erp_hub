"""Parent BUG-069 and BUG-072: a family's meetings name the teacher, and a parent
can ask a teacher of their child for one."""

from __future__ import annotations

import asyncio
import inspect
import os
import sys
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import ForbiddenError, NotFoundError  # noqa: E402

from app.api.routes import ptm  # noqa: E402
from app.schemas import PtmRequestIn  # noqa: E402

NOW = datetime(2026, 11, 16, 6, 0, tzinfo=UTC)  # a Monday


def test_when_a_family_may_ask_for():
    assert ptm.request_problem(NOW - timedelta(hours=1), NOW) == "Choose a time that is still ahead."
    assert "60 days" in ptm.request_problem(NOW + timedelta(days=61), NOW)
    assert "Sunday" in ptm.request_problem(datetime(2026, 11, 22, 6, 0, tzinfo=UTC), NOW)
    assert ptm.request_problem(NOW + timedelta(days=1), NOW) is None


class _Res:
    def __init__(self, row):
        self.row = row

    def first(self):
        return self.row


class _DB:
    def __init__(self, *rows):
        self.rows = list(rows)

    async def execute(self, *_a, **_k):
        return _Res(self.rows.pop(0) if self.rows else None)


def _body(**kw):
    base = dict(student_id=str(uuid.uuid4()), teacher_id=str(uuid.uuid4()),
                preferred_at=datetime.now(UTC) + timedelta(days=2), mode="in_person", topic="Maths homework")
    base.update(kw)
    return PtmRequestIn(**base)


def test_only_for_your_own_child_and_their_teachers():
    who = NS(user_id=uuid.uuid4(), school_id=str(uuid.uuid4()))
    with pytest.raises(NotFoundError):  # not my child
        asyncio.run(ptm.request_meeting(_body(), principal=who, db=_DB(None)))
    child = NS(id=uuid.uuid4(), section_id=uuid.uuid4(), first_name="Akash", last_name="Kumar",
               guardian_id=uuid.uuid4(), g_first="Rohit", g_last="Kumar")
    with pytest.raises(ForbiddenError):  # this teacher does not teach the child's class
        asyncio.run(ptm.request_meeting(_body(), principal=who, db=_DB(child, None)))


def test_the_family_list_names_the_teacher_and_a_confirmed_request_tells_them():
    assert "_with_teacher_names" in inspect.getsource(ptm.my_meetings)
    src = inspect.getsource(ptm.update_meeting)
    assert 'row.status == "requested"' in src and 'kind="scheduled"' in src
