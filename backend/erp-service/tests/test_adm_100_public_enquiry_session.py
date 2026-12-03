"""ADM-100: a public enquiry is filed under its own school's session.

The public admission form resolves the school itself and then writes on an
RLS-bypassing session (`get_public_db`). The helpers that pick the session and
the application number were written for a tenant-scoped session, where RLS does
the filtering - so on the public path they read EVERY school's rows.

What the tester saw: an enquiry submitted to QA Test School (session
"2026-2027") was stored under "2026-27", which is a different school's session
name, and so was missing from its own current-year pipeline - visible only under
"All sessions". Seven enquiries had piled up that way.

These are unit tests: the defect was a missing WHERE clause, which is visible in
the statement without a database.
"""

from __future__ import annotations

import ast
import inspect
import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import admissions as adm  # noqa: E402

SCHOOL = "11111111-1111-1111-1111-111111111111"


class _Result:
    """Just enough of a SQLAlchemy result for the helpers under test."""

    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return iter(self._rows)

    def scalar_one_or_none(self):
        return self._rows[0] if self._rows else None


class _Db:
    """Records every statement it is handed, and answers with scripted rows."""

    def __init__(self, rows):
        self.rows = rows
        self.statements: list[str] = []

    async def execute(self, statement, *_args, **_kw):
        self.statements.append(str(statement))
        return _Result(self.rows)


class _Session:
    def __init__(self, name):
        self.name = name


# ── the session a public enquiry is filed under ──────────────────────────────


@pytest.mark.asyncio
async def test_the_session_lookup_is_limited_to_the_named_school():
    db = _Db([_Session("2026-2027")])
    assert await adm._year_name(db, None, SCHOOL) == "2026-2027"
    assert db.statements, "no query was made"
    assert all("academic_years.school_id =" in s for s in db.statements), (
        "a public enquiry read sessions without saying whose: " + " | ".join(db.statements)
    )


@pytest.mark.asyncio
async def test_a_signed_in_caller_still_leans_on_rls():
    """No school id means a tenant-scoped session, which filters itself.

    Adding the clause there too would be harmless but untrue to how the
    signed-in routes work, and it is what keeps this change to the public path.
    """
    db = _Db([_Session("2026-27")])
    assert await adm._year_name(db, None) == "2026-27"
    assert all("academic_years.school_id =" not in s for s in db.statements)


@pytest.mark.asyncio
@pytest.mark.parametrize("typed", ["2026-2027", "2026-27", None, ""])
async def test_every_way_in_asks_for_one_school_only(typed):
    db = _Db([_Session("2026-2027")])
    await adm._year_name(db, typed, SCHOOL)
    assert all("academic_years.school_id =" in s for s in db.statements)


# ── the number it is given ───────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_the_number_comes_from_this_school_s_own_series():
    db = _Db(["ADM-2026-004"])
    assert await adm._next_application_no(db, "2026-2027", SCHOOL) == "ADM-2026-005"
    assert "admission_applications.school_id =" in db.statements[0], (
        "the number was drawn from every school's applications: " + db.statements[0]
    )


@pytest.mark.asyncio
async def test_a_signed_in_caller_numbers_from_its_own_rows():
    db = _Db(["ADM-2026-004"])
    assert await adm._next_application_no(db, "2026-2027") == "ADM-2026-005"
    assert "admission_applications.school_id =" not in db.statements[0]


# ── the route that has to ask for it ────────────────────────────────────────


def test_the_public_route_says_which_school_it_means():
    """Both lookups must be given the school the form resolved.

    Read off the source: this is the line that regressed, and a helper that
    merely accepts a school id proves nothing if the caller omits it.
    """
    tree = ast.parse(inspect.getsource(adm.public_enquiry))
    calls = {
        node.func.id: node
        for node in ast.walk(tree)
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id in {"_year_name", "_next_application_no"}
    }
    assert set(calls) == {"_year_name", "_next_application_no"}, (
        f"the public enquiry route no longer calls both helpers: {sorted(calls)}"
    )
    for name, node in calls.items():
        assert len(node.args) >= 3, f"{name} was called without a school id: {ast.dump(node)}"
