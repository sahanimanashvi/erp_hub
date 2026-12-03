"""M11 (docs/erp-review/GAPS.md): a send reaches exactly the people picked.

The communication screens offered "Particular", "Designation", "Batch" and
"Transport route" audiences that all went to everyone. The endpoint now takes
``students`` / ``staff`` with record ids and resolves only those.
"""

from __future__ import annotations

import asyncio
import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import pytest  # noqa: E402
from pydantic import ValidationError as PydanticError  # noqa: E402
from skolar_common.exceptions import ValidationError  # noqa: E402

from app.api.routes import outbound  # noqa: E402
from app.schemas import OutboundSend  # noqa: E402

S1 = "11111111-1111-1111-1111-111111111111"


class _Res:
    def __init__(self, rows):
        self.rows = rows

    def scalars(self):
        return iter(self.rows)


class DB:
    def __init__(self, rows):
        self.rows, self.sql = rows, []

    async def execute(self, stmt, params=None):
        self.sql.append((str(stmt), params))
        return _Res(self.rows)


def test_students_and_staff_audiences_need_ids():
    with pytest.raises(PydanticError):
        OutboundSend(channel="app", audience_type="students", body="x")
    with pytest.raises(PydanticError):
        OutboundSend(channel="app", audience_type="staff", ids=[], body="x")
    assert OutboundSend(channel="app", audience_type="staff", ids=[S1], body="x").ids == [S1]


def test_students_audience_resolves_the_students_and_their_guardians_only():
    db = DB(["u-student", "u-parent", "u-student"])
    got = asyncio.run(outbound._recipients(db, "school", OutboundSend(channel="app", audience_type="students", ids=[S1], body="x")))
    assert got == ["u-student", "u-parent"]
    sql, params = db.sql[0]
    assert "FROM students WHERE id = ANY" in sql and "student_guardians" in sql
    assert params == {"ids": [S1]}


def test_staff_audience_resolves_those_employees():
    db = DB(["u-1"])
    got = asyncio.run(outbound._recipients(db, "school", OutboundSend(channel="sms", audience_type="staff", ids=[S1], body="x")))
    assert got == ["u-1"] and "FROM staff WHERE id = ANY" in db.sql[0][0]


def test_a_bad_id_is_refused():
    with pytest.raises(ValidationError):
        asyncio.run(outbound._recipients(DB([]), "school", OutboundSend(channel="app", audience_type="staff", ids=["nope"], body="x")))
