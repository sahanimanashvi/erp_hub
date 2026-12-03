"""STU-069: rolling a batch back does not leave its parents behind.

Rollback deleted every student the batch created, which cascades to the
student_guardian LINK but not to the guardian row - so the parents the import
had created stayed in the school. The Parents screen listed them with no child
at all and counted them in Total Parents, and the office had no way to tell
which of them were real.

Rollback now notes the guardians of the batch's students before the students
go, and afterwards deletes the ones nobody is left to belong to. A guardian the
import linked to a sibling who was already in the school keeps that child, so
the school keeps the guardian - the same rule `_purge_student` uses when one
student is deleted by hand.

The handler is driven here with a fake session, because what matters is the
ORDER: the guardians have to be collected while their links still exist, and
deleted after the students are gone.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from datetime import UTC, datetime

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import migration  # noqa: E402


@dataclass
class FakeResult:
    rows: list[str] = field(default_factory=list)

    def scalars(self):
        return self

    def all(self):
        return self.rows


@dataclass
class FakeSession:
    """Records the SQL it is handed, and answers the one SELECT with parents."""

    parents: list[str]
    sql: list[str] = field(default_factory=list)
    params: list[dict | None] = field(default_factory=list)

    async def execute(self, stmt, params=None):
        self.sql.append(str(stmt))
        self.params.append(params)
        return FakeResult(self.parents if "guardian_id" in str(stmt) else [])

    async def flush(self):
        return None


@dataclass
class FakeBatch:
    id: str = "batch-1"
    status: str = "committed"


@dataclass
class FakeRow:
    status: str = "committed"
    student_id: str | None = "stu-1"
    provisioning: dict | None = None


@pytest.fixture
def driven(monkeypatch):
    """rollback_batch, with everything but the SQL replaced."""
    batch = FakeBatch()
    rows = [FakeRow(), FakeRow(status="failed", student_id=None)]
    updates: list[dict] = []

    class FakeBatchRepo:
        def __init__(self, _db):
            pass

        async def update(self, _batch, **kw):
            updates.append(kw)

    async def fake_get_batch(_db, _batch_id):
        return batch

    async def fake_rows(_db, _batch_id):
        return rows

    monkeypatch.setattr(migration, "_get_batch", fake_get_batch)
    monkeypatch.setattr(migration, "_rows", fake_rows)
    monkeypatch.setattr(migration, "MigrationBatchRepository", FakeBatchRepo)
    monkeypatch.setattr(migration, "active_school_id", lambda _p: "school-1")
    monkeypatch.setattr(migration, "_batch_out", lambda b: b)
    async def no_log(*_a, **_k):
        return None

    monkeypatch.setattr(migration, "_log", no_log)

    async def run(parents: list[str]) -> FakeSession:
        db = FakeSession(parents=parents)
        await migration.rollback_batch("batch-1", principal=object(), db=db)
        return db

    run.batch = batch  # type: ignore[attr-defined]
    run.rows = rows  # type: ignore[attr-defined]
    run.updates = updates  # type: ignore[attr-defined]
    return run


def _index(sql: list[str], needle: str) -> int:
    for i, statement in enumerate(sql):
        if needle.lower() in statement.lower():
            return i
    raise AssertionError(f"no statement containing {needle!r}: {sql}")


@pytest.mark.asyncio
async def test_the_guardians_are_deleted_once_their_children_are_gone(driven) -> None:
    """The defect exactly: the parents were left in the school."""
    db = await driven(["g1", "g2"])
    deletes = [s for s in db.sql if "delete from guardians" in s.lower()]
    assert len(deletes) == 2, f"expected one delete per parent, got {len(deletes)}: {db.sql}"
    assert {p["gid"] for p in db.params if p and "gid" in p} == {"g1", "g2"}


@pytest.mark.asyncio
async def test_a_parent_who_still_has_a_child_is_kept(driven) -> None:
    """Why the delete is conditional: siblings share a guardian.

    The statement carries its own guard, so a guardian the batch linked to a
    child who was already in the school survives the rollback.
    """
    db = await driven(["g1"])
    delete_sql = next(s for s in db.sql if "delete from guardians" in s.lower())
    assert "not exists" in delete_sql.lower()
    assert "student_guardians" in delete_sql.lower()


@pytest.mark.asyncio
async def test_the_parents_are_noted_before_their_links_disappear(driven) -> None:
    """The order is the whole trick: links first, students next, parents last."""
    db = await driven(["g1"])
    collect = _index(db.sql, "SELECT DISTINCT sg.guardian_id")
    students = _index(db.sql, "DELETE FROM students")
    parents = _index(db.sql, "DELETE FROM guardians")
    assert collect < students < parents, f"wrong order: {db.sql}"


@pytest.mark.asyncio
async def test_a_batch_with_no_parents_deletes_nothing_extra(driven) -> None:
    """An import of students with no guardian column must still roll back."""
    db = await driven([])
    assert not [s for s in db.sql if "delete from guardians" in s.lower()]
    assert _index(db.sql, "DELETE FROM students") >= 0


@pytest.mark.asyncio
async def test_the_batch_and_its_rows_are_still_marked_rolled_back(driven) -> None:
    """The rest of the case, which already passed."""
    await driven(["g1"])
    assert driven.rows[0].status == "rolled_back" and driven.rows[0].student_id is None
    assert driven.rows[1].status == "failed", "a row that never committed is left alone"
    assert driven.updates and driven.updates[-1]["status"] == "rolled_back"
    assert driven.updates[-1]["success_count"] == 0
    assert isinstance(driven.updates[-1]["completed_at"], datetime)
    assert driven.updates[-1]["completed_at"].tzinfo is UTC or driven.updates[-1]["completed_at"].tzinfo is not None
