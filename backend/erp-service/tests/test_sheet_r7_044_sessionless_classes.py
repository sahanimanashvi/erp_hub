"""GET /classes?academic_year_id= also lists the classes that carry no session.

Add Class Details, the super-admin's Add Class and imports make classes with no
session. The Session > Class filters (Manage Exam and many more) ask for the
picked session's classes, so those classes never showed and Add New Exam stayed
disabled (Principal TEST 2 BUG-044 re-test, 25 Nov).
"""

from __future__ import annotations

import asyncio
import os
import uuid
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from sqlalchemy.dialects import postgresql  # noqa: E402

from skolar_common.pagination import PaginationParams  # noqa: E402

from app.api.routes import academics  # noqa: E402


class _Result:
    def __init__(self, rows=(), n=0):
        self._rows, self._n = list(rows), n

    def scalars(self):
        return iter(self._rows)

    def scalar(self):
        return self._n

    def scalar_one(self):
        return self._n


class _DB:
    def __init__(self):
        self.statements = []

    async def execute(self, q, *a, **k):
        self.statements.append(q)
        return _Result()

    async def scalar(self, q, *a, **k):
        self.statements.append(q)
        return 0


def _sql(q) -> str:
    return str(q.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}))


def _list(year):
    db = _DB()
    asyncio.run(academics.list_classes(academic_year_id=year, pg=PaginationParams(limit=500, offset=0), _=SimpleNamespace(), db=db))
    return " ".join(_sql(s) for s in db.statements)


def test_a_session_also_lists_classes_with_no_session():
    year = uuid.uuid4()
    sql = _list(year)
    assert f"classes.academic_year_id = '{year}'" in sql
    assert "classes.academic_year_id IS NULL" in sql
    assert " OR " in sql


def test_no_session_still_lists_every_class():
    sql = _list(None)
    assert "academic_year_id =" not in sql and "academic_year_id IS NULL" not in sql
