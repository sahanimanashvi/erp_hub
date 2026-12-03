"""Principal BUG-134: a staff record saved without an employee number gets the
school's next EMP-<n>, not EMP-<milliseconds>."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes.people import next_employee_no  # noqa: E402
from app.schemas import StaffCreate  # noqa: E402


@pytest.mark.parametrize(("existing", "nxt"), [
    ([], "EMP-1"),
    (["EMP-1", "EMP-3", "emp-2"], "EMP-4"),
    (["EMP-1001", "T-77", "EMP-1762082300123"], "EMP-1002"),  # a millisecond stamp is not a number in the series
    (["", None, "EMP-x"], "EMP-1"),
])
def test_next_in_the_series(existing, nxt) -> None:
    assert next_employee_no(existing) == nxt


def test_the_number_may_be_left_blank() -> None:
    assert StaffCreate(first_name="Anjali").employee_no == ""


def test_the_school_lock_is_taken_before_the_numbers_are_read(monkeypatch) -> None:
    """Two saves at once must not both read EMP-4 as the highest: the per-school
    advisory lock comes first, and is held to commit."""
    import asyncio
    import uuid
    from types import SimpleNamespace

    from app.api.routes import people

    seen: list[str] = []

    class _Res:
        def scalars(self):
            return SimpleNamespace(all=lambda: ["EMP-4"])

    class _Db:
        async def execute(self, stmt, params=None):
            seen.append("lock" if "pg_advisory_xact_lock" in str(stmt) else "read")
            return _Res()

    made: dict = {}

    class _Repo:
        def __init__(self, _db):
            pass

        async def create(self, **kw):
            made.update(kw)
            return SimpleNamespace(**kw)

    async def bag(_db, _kind, submitted=None):
        return submitted or {}

    async def no_dup(_db, _no, **_kw):
        return None

    monkeypatch.setattr(people, "StaffRepository", _Repo)
    monkeypatch.setattr(people, "custom_bag", bag)
    monkeypatch.setattr(people, "_reject_duplicate_employee_no", no_dup)
    monkeypatch.setattr(people, "active_school_id", lambda _p: uuid.uuid4())
    monkeypatch.setattr(people, "StaffOut", SimpleNamespace(model_validate=lambda d: d))
    monkeypatch.setattr(people, "_ser", lambda row: vars(row))

    asyncio.run(people.create_staff(StaffCreate(first_name="Anjali"), SimpleNamespace(), _Db()))
    assert seen[:2] == ["lock", "read"]
    assert made["employee_no"] == "EMP-5"
