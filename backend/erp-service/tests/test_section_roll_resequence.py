"""STU-016 — admitting a student renumbers the section without a collision.

Roll numbers follow the alphabetic system, so a new name in the middle of a
class shifts everyone after it: the new numbers are a PERMUTATION of the ones
already in use. A roll number is unique within a section for a session, and the
index is checked as each row is written, so writing a permutation one row at a
time fails on the first number somebody else still holds — which is exactly
what the browser used to do, one PATCH per student, and every one came back
409 with the section left half-renumbered.

Pinned here: the renumber gives every number up before it writes the new ones,
the order is alphabetical, and both the student row and the section's
enrollment are moved.
"""

from __future__ import annotations

import os
import sys
import uuid
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import pytest  # noqa: E402
from app.api.routes import people  # noqa: E402

SECTION = uuid.uuid4()


class _Student:
    def __init__(self, first, last, roll):
        self.id, self.first_name, self.last_name, self.roll_no = uuid.uuid4(), first, last, roll


class _Scalars:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return self._rows


class _StubSession:
    """Keeps every statement in the order it was asked to run it."""

    def __init__(self, students):
        self.students, self.statements = students, []

    async def execute(self, stmt, params=None):
        sql = str(stmt.compile(compile_kwargs={"literal_binds": True}))
        self.statements.append(sql)
        if sql.lstrip().upper().startswith("SELECT"):
            return _Scalars(self.students)
        return None

    async def flush(self):
        self.statements.append("-- flush")


@pytest.fixture(autouse=True)
def _no_scope_check(monkeypatch):
    async def ok(*a, **k):
        return None

    monkeypatch.setattr(people, "assert_section_in_scope", ok)


# Deliberately out of alphabetical order, and holding the numbers each other
# will be given: the shape that used to deadlock the renumber.
ROSTER = [
    _Student("Zoya", "Khan", "1"),
    _Student("Aarav", "Mehta", "2"),
    _Student("Meera", "Iyer", "3"),
]


async def test_stu_016_every_number_is_given_up_before_the_new_ones_are_written():
    db = _StubSession(list(ROSTER))
    out = await people.resequence_section_rolls(SECTION, None, db)
    assert out == {"updated": 3}

    updates = [(i, q) for i, q in enumerate(db.statements) if q.lstrip().upper().startswith("UPDATE")]
    nulling = [i for i, q in updates if "SET roll_no=NULL" in q]
    writing = [i for i, q in updates if "SET roll_no='" in q]
    assert len(nulling) == 2, "the held numbers are never released, on both tables"
    assert writing, "nothing is renumbered"
    assert max(nulling) < min(writing), "a new number is written while another student still holds it"


async def test_stu_016_the_new_order_is_alphabetical():
    db = _StubSession(list(ROSTER))
    await people.resequence_section_rolls(SECTION, None, db)
    # Aarav 1, Meera 2, Zoya 3 — read back from the student-row updates in the
    # order they were issued.
    by_id = {s.id.hex: s.first_name for s in ROSTER}
    given: list[tuple[str, str]] = []
    for sql in db.statements:
        if not sql.lstrip().upper().startswith("UPDATE STUDENTS") or "SET roll_no='" not in sql:
            continue
        roll = sql.split("SET roll_no='")[1].split("'")[0]
        given.append((next((n for sid, n in by_id.items() if sid in sql), "?"), roll))
    assert given == [("Aarav", "1"), ("Meera", "2"), ("Zoya", "3")]


async def test_stu_016_the_enrollment_moves_with_the_student_row():
    """The roster reads the student row; promotion and history read the
    enrollment. Renumbering one and not the other splits them."""
    db = _StubSession(list(ROSTER))
    await people.resequence_section_rolls(SECTION, None, db)
    updates = [q for q in db.statements if q.lstrip().upper().startswith("UPDATE")]
    assert sum(q.startswith("UPDATE student_enrollments") for q in updates) == 4  # 1 release + 3 places
    assert sum(q.startswith("UPDATE students") for q in updates) == 4


async def test_stu_016_an_empty_section_is_not_touched():
    db = _StubSession([])
    assert await people.resequence_section_rolls(SECTION, None, db) == {"updated": 0}
    assert not [q for q in db.statements if q.lstrip().upper().startswith("UPDATE")]
