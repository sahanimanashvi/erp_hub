"""STU-017 — a child who left the section does not stop it being renumbered.

Moving a student to another session opens a new enrollment and leaves the old one
in this section, still holding its roll number against `uq_enrollment_roll`. The
renumber let go of the numbers of the students on the roster only, so the first new
number that landed on the leaver's was refused: 409, the new student with no roll
number, the class not renumbered.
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
    def __init__(self, first, roll):
        self.id, self.first_name, self.last_name, self.roll_no = uuid.uuid4(), first, None, roll


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return self._rows


class _Session:
    def __init__(self, students):
        self.students, self.statements = students, []

    async def execute(self, stmt, params=None):
        sql = str(stmt.compile(compile_kwargs={"literal_binds": True}))
        self.statements.append(sql)
        return _Rows(self.students) if sql.lstrip().upper().startswith("SELECT") else None

    async def flush(self):
        return None


@pytest.fixture(autouse=True)
def _no_scope_check(monkeypatch):
    async def ok(*a, **k):
        return None

    monkeypatch.setattr(people, "assert_section_in_scope", ok)


async def test_stu_017_the_release_reaches_enrollments_of_students_no_longer_on_the_roster():
    db = _Session([_Student("Aarav", "2"), _Student("Zoya", "1")])
    await people.resequence_section_rolls(SECTION, None, db)

    release = next(
        q for q in db.statements
        if q.startswith("UPDATE student_enrollments") and "SET roll_no=NULL" in q
    )
    assert "student_enrollments.section_id" in release
    assert "student_id" not in release, "only the roster's numbers are released, so a leaver's still blocks"


def test_stu_017_a_failed_renumber_does_not_leave_the_dialog_open_to_admit_twice():
    page = (
        _HERE.parents[3] / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)"
        / "students" / "page.tsx"
    ).read_text(encoding="utf-8")
    assert "try { await resequenceSectionRolls(" in page
    assert "the roll numbers were not re-ordered" in page
