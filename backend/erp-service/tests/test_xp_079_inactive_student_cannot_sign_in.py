"""XP-079: a student marked Inactive can no longer sign in; marked Active, they can again.

Mark inactive changed the student row only, so the child's membership of the
school stayed active and they signed straight back in to the student portal.
The context switch refuses any membership that is not active, so the student's
membership now follows their status (app/student_access.py).
"""

from __future__ import annotations

import os
import uuid

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from types import SimpleNamespace  # noqa: E402

import pytest  # noqa: E402
from app import student_access  # noqa: E402
from app.api.routes import people  # noqa: E402
from app.schemas import StudentUpdate  # noqa: E402

SCHOOL = str(uuid.uuid4())


class FakeResult:
    rowcount = 1


class FakeSession:
    """Records every statement the route sends, with its parameters."""

    def __init__(self):
        self.sent: list[tuple[str, dict]] = []

    async def execute(self, stmt, params=None):
        self.sent.append((str(stmt), dict(params or {})))
        return FakeResult()

    async def flush(self):
        return None

    async def refresh(self, _obj):
        return None

    def membership_updates(self) -> list[dict]:
        return [p for sql, p in self.sent if "UPDATE memberships" in sql]


def _student(status="active", user_id=None):
    return SimpleNamespace(
        id=uuid.uuid4(), admission_no="ADM-2026-00014", profile={}, status=status,
        user_id=user_id if user_id is not None else uuid.uuid4(),
    )


def _route(monkeypatch, row):
    class Repo:
        def __init__(self, _db):
            pass

        async def get(self, _id):
            return row

    async def no_enrollment(*_a, **_k):
        return None

    monkeypatch.setattr(people, "StudentRepository", Repo)
    monkeypatch.setattr(people, "sync_enrollment", no_enrollment)
    monkeypatch.setattr(people, "active_school_id", lambda _p: SCHOOL)
    monkeypatch.setattr(people.StudentOut, "model_validate", classmethod(lambda cls, obj: obj))
    monkeypatch.setattr(people, "_ser", lambda r: r)


async def test_mark_inactive_closes_the_students_membership(monkeypatch):
    row = _student()
    _route(monkeypatch, row)
    db = FakeSession()
    await people.update_student(str(row.id), StudentUpdate(status="inactive"), None, db)
    [upd] = db.membership_updates()
    assert upd == {"want": "inactive", "was": "active", "u": str(row.user_id), "sch": SCHOOL}
    # Only this child's student membership of this school: a parent or staff role
    # on the same login, or another school, is left alone.
    sql = next(s for s, _ in db.sent if "UPDATE memberships" in s)
    assert "role = 'student'" in sql and "school_id = CAST(:sch AS uuid)" in sql


async def test_mark_active_reopens_only_what_mark_inactive_closed(monkeypatch):
    row = _student(status="inactive")
    _route(monkeypatch, row)
    db = FakeSession()
    await people.update_student(str(row.id), StudentUpdate(status="active"), None, db)
    [upd] = db.membership_updates()
    # From "inactive" only: a login the school disabled ("suspended") stays disabled.
    assert upd["want"] == "active" and upd["was"] == "inactive"


@pytest.mark.parametrize("status", ["graduated", "transferred"])
async def test_a_student_who_has_left_cannot_sign_in_either(monkeypatch, status):
    row = _student()
    _route(monkeypatch, row)
    db = FakeSession()
    await people.update_student(str(row.id), StudentUpdate(status=status), None, db)
    assert db.membership_updates()[0]["want"] == "inactive"


async def test_other_edits_do_not_touch_the_login(monkeypatch):
    row = _student()
    _route(monkeypatch, row)
    db = FakeSession()
    await people.update_student(str(row.id), StudentUpdate(roll_no="7"), None, db)
    assert db.membership_updates() == []


async def test_a_student_without_a_login_is_fine(monkeypatch):
    row = _student(user_id="")
    _route(monkeypatch, row)
    db = FakeSession()
    await people.update_student(str(row.id), StudentUpdate(status="inactive"), None, db)
    assert db.membership_updates() == []


def test_a_new_login_for_an_inactive_student_starts_closed():
    assert student_access.membership_status_for("active") == "active"
    assert student_access.membership_status_for(None) == "active"
    for status in ("inactive", "graduated", "transferred"):
        assert student_access.membership_status_for(status) == "inactive"
