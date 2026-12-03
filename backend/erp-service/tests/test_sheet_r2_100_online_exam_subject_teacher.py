"""Principal BUG-100 (re-test): scheduling an online exam or quiz for a subject
puts that section's subject teacher on it.

The form fills the teacher in when a subject is picked; the server does the
same for a request that names none, so the rule holds for every client.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
import uuid
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.rbac import Role  # noqa: E402

from app.api.routes import online_exams as oe  # noqa: E402
from app.schemas import OnlineExamCreate  # noqa: E402

SECTION, SUBJECT = str(uuid.uuid4()), str(uuid.uuid4())
PRIMARY, CO, TIMETABLED, AUTHOR = (str(uuid.uuid4()) for _ in range(4))


class _Db:
    """Answers the assignment lookup, then the timetable lookup."""

    def __init__(self, assignments=(), timetable=None) -> None:
        self.assignments = [types.SimpleNamespace(staff_id=s, role=r) for s, r in assignments]
        self.timetable = timetable
        self.calls = 0

    async def execute(self, _stmt, _params=None):
        self.calls += 1
        if self.calls == 1:
            return types.SimpleNamespace(all=lambda: self.assignments)
        top = types.SimpleNamespace(teacher_id=self.timetable, n=3) if self.timetable else None
        return types.SimpleNamespace(first=lambda: top)


def _run(db, section=SECTION, subject=SUBJECT):
    return asyncio.run(oe.subject_teacher_of(db, section, subject))


def test_the_primary_assignment_wins() -> None:
    assert _run(_Db([(CO, "co-teacher"), (PRIMARY, "primary")], TIMETABLED)) == PRIMARY


def test_any_assignment_before_the_timetable() -> None:
    assert _run(_Db([(CO, "co-teacher")], TIMETABLED)) == CO


def test_the_timetable_when_no_assignment() -> None:
    assert _run(_Db([], TIMETABLED)) == TIMETABLED


def test_nobody_when_neither_says() -> None:
    assert _run(_Db([], None)) is None


def test_no_subject_asks_nothing() -> None:
    db = _Db([(PRIMARY, "primary")])
    assert _run(db, subject=None) is None
    assert _run(db, subject="not-a-uuid") is None
    assert db.calls == 0


def _principal(role: Role):
    return types.SimpleNamespace(role=role, user_id=uuid.uuid4())


def _default(body, role, monkeypatch, assignments=((PRIMARY, "primary"),)):
    async def mine(_p, _db):
        return AUTHOR
    monkeypatch.setattr(oe, "my_staff_id", mine)
    return asyncio.run(oe._default_teacher(body, _principal(role), _Db(assignments)))


def test_the_office_gets_the_subject_teacher(monkeypatch) -> None:
    body = OnlineExamCreate(section_id=SECTION, title="Unit test", subject_id=SUBJECT)
    assert _default(body, Role.PRINCIPAL, monkeypatch) == PRIMARY


def test_a_named_teacher_is_kept(monkeypatch) -> None:
    body = OnlineExamCreate(section_id=SECTION, title="Unit test", subject_id=SUBJECT, teacher_id=CO)
    assert _default(body, Role.PRINCIPAL, monkeypatch) == CO


def test_a_teacher_writing_their_own_quiz_stays_its_teacher(monkeypatch) -> None:
    body = OnlineExamCreate(section_id=SECTION, title="Quiz", subject_id=SUBJECT)
    assert _default(body, Role.TEACHER, monkeypatch) == AUTHOR


def test_no_subject_teacher_falls_back_to_the_author(monkeypatch) -> None:
    body = OnlineExamCreate(section_id=SECTION, title="Unit test", subject_id=SUBJECT)
    assert _default(body, Role.PRINCIPAL, monkeypatch, assignments=()) == AUTHOR


def test_create_uses_the_default() -> None:
    src = Path(oe.__file__).read_text(encoding="utf-8")
    assert "teacher_id=await _default_teacher(body, principal, db)," in src
