"""HR-037: Employee Search finds a person by what the roster shows.

The principal could search a staff roster by name, employee ID, email and
designation, but not by department or phone - the two the case also promises.
Typing a number straight off a row's Contact column, or a department shown in
its Department column, answered "No staff match your filters." about an employee
who was on the screen.

These compile the statement rather than run it: the defect was two missing
clauses in one WHERE, which is visible without a database.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes.people import StaffFilter, _staff_query  # noqa: E402
from sqlalchemy.dialects import postgresql  # noqa: E402


def _where(**kw) -> str:
    """Only the WHERE clause, as Postgres will see it.

    The values are inlined, because a JSONB key is otherwise a bind parameter
    (`profile ->> :profile_1`) and the column being searched would not appear in
    the SQL at all. The SELECT list is dropped on purpose: it names every Staff
    column, so a test that read the whole statement would pass whether or not
    the column is actually searched.
    """
    stmt = _staff_query(StaffFilter(**kw))
    sql = str(
        stmt.compile(
            dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}
        )
    )
    _, _, where = sql.partition(" \nWHERE ")
    return where


#: Column by column, the fields the case says a search covers.
@pytest.mark.parametrize(
    "fragment,what",
    [
        ("staff.first_name", "name"),
        ("staff.last_name", "surname"),
        ("staff.employee_no", "employee ID"),
        ("staff.email", "email"),
        ("staff.designation", "designation"),
        ("staff.phone", "phone"),
        ("staff.profile ->> 'department'", "department"),
    ],
)
def test_the_search_looks_at_every_field_the_roster_shows(fragment, what):
    sql = _where(q="QA Accounts")
    assert fragment.lower() in sql.lower(), f"a search does not look at {what}: {sql}"


def test_a_blank_search_filters_nothing():
    """An empty box must not turn into a WHERE that matches nobody."""
    assert "WHERE" not in _where(q="").upper()
    assert "WHERE" not in _where(q="   ").upper()
    assert "WHERE" not in _where().upper()


def test_the_department_filter_is_still_exact():
    """The dropdown picks one department; only the free-text search is fuzzy."""
    sql = _where(department="QA Transport")
    assert "staff.profile ->> 'department') = " in sql.lower().replace('"', "")


def test_search_and_filters_narrow_together():
    """Both clauses present, so a filter cannot be lost when a search is typed."""
    sql = _where(q="9000000013", department="QA Accounts").lower()
    assert "staff.phone" in sql
    assert sql.count("profile ->> 'department'") >= 2
