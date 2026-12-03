"""HR-036 — the staff tiles must count the roster they sit above.

Employee Search shows a Role column: what the Add Employee form recorded in
`profile.role`, falling back to the employee's designation. The KPI tiles were
counted from `designation` alone, so an employee whose role reads "Teacher"
over some other designation landed on the non-teaching side: tiles 8/8 against
a roster of 9 teaching and 7 not.

What the summary query must do is pinned here, on the statement itself: count
the Role label rather than the designation, keep teachers and administrators
apart, and count the ACTIVE staff for the role split.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes import people  # noqa: E402


class _Result:
    def __init__(self, row):
        self._row = row

    def one(self):
        return self._row


class _StubSession:
    """Hands back fixed counts and keeps the statement it was asked."""

    def __init__(self, row=(16, 9, 0, 16)):
        self.row, self.sql = row, ""

    async def execute(self, stmt, params=None):
        self.sql = str(stmt.compile(compile_kwargs={"literal_binds": True}))
        return _Result(self.row)


async def _summary(db):
    return await people.staff_summary(None, db)


async def test_hr_036_counts_the_role_the_roster_shows_not_the_designation():
    db = _StubSession()
    await _summary(db)
    sql = db.sql.lower()
    # profile ->> 'role', with the designation where there is none — the Role
    # column's own rule. Counting `designation` alone is the defect.
    assert "coalesce" in sql
    assert "profile" in sql and "'role'" in sql
    assert "staff.designation" in sql


async def test_hr_036_teachers_and_administrators_are_counted_apart():
    db = _StubSession()
    await _summary(db)
    sql = db.sql.lower()
    assert "teacher|faculty|hod" in sql
    # A principal heads the school; HR-036's KPI row counts them under
    # Administrators, so the teaching pattern must not sweep them up.
    assert "teacher|faculty|hod|principal" not in sql
    assert "admin" in sql


async def test_hr_036_the_role_split_counts_active_staff_only():
    db = _StubSession()
    await _summary(db)
    assert db.sql.lower().count("status = 'active'") >= 2


async def test_hr_036_summary_answers_every_tile():
    """Total, Teachers, Administrators and Active — the KPI row's four figures;
    Non-Teaching and Inactive are the differences the page takes from them."""
    out = await _summary(_StubSession((16, 9, 0, 16)))
    assert out == {"total": 16, "teaching": 9, "admins": 0, "active": 16}
    assert out["active"] - out["teaching"] == 7
