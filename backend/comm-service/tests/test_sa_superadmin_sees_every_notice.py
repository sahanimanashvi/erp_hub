"""The super admin inside a school sees every one of its notices.

The Topbar picker scopes the super admin's token to a school but keeps
``role=superadmin``, and the list filtered by audience like any reader: only
school-wide notices, ones addressed to "superadmin" and their own. A
principal's notice to Students, Parents or Staff was missing from the
console's list and counts, and so could not be edited or deleted there,
although both routes allow the super admin to. Every other caller's board is
filtered exactly as before.
"""

from __future__ import annotations

import asyncio
import os
import uuid

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import app.api.routes.announcements as routes  # noqa: E402
from skolar_common.pagination import PaginationParams  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402
from sqlalchemy.dialects import postgresql  # noqa: E402

SCHOOL = str(uuid.uuid4())


class _Result:
    def scalars(self):
        return self

    def all(self):
        return []

    def __iter__(self):
        return iter([])


class _Db:
    """Records the SQL the route runs; returns no rows."""

    def __init__(self):
        self.sql: list[str] = []

    async def execute(self, stmt):
        self.sql.append(str(stmt.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True})))
        return _Result()


def _where(principal: Principal) -> str:
    db = _Db()
    asyncio.run(routes.list_announcements(PaginationParams(limit=100, offset=0), principal, db))
    # The count query: the same filter without ORDER BY / LIMIT.
    return db.sql[-1].split("WHERE", 1)[1]


def test_the_super_admin_in_a_school_sees_all_of_its_notices():
    where = _where(Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=Role.SUPERADMIN))
    assert f"announcements.school_id = '{SCHOOL}'" in where
    # No audience filter and no display window: a notice to Students, or one
    # that ended last week, is listed (the console marks the latter).
    assert "audience" not in where and "starts_on" not in where and "ends_on" not in where


def test_a_principal_reads_by_audience_and_display_window_as_before():
    me = str(uuid.uuid4())
    where = _where(Principal(user_id=me, school_id=SCHOOL, role=Role.PRINCIPAL))
    assert "announcements.audience_type = 'school'" in where
    assert "'principal'" in where and "'staff'" in where  # an employee reads Staff notices
    assert "'student'" not in where
    assert "starts_on" in where and "ends_on" in where
    assert f"announcements.author_id = '{me}'" in where


def test_a_student_reads_by_audience_and_display_window_as_before():
    where = _where(Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=Role.STUDENT))
    assert "'student'" in where and "'staff'" not in where
    assert "starts_on" in where
