"""STU-065: the first Save Row on a failed import row saves, instead of a 500.

The UPDATE expires `updated_at`, and serialising the row then read it outside the
async context (MissingGreenlet). A second click changed nothing, so no UPDATE, no
expiry and a 200: every row failed once and worked the second time. Going through
the repository reloads the row before it is serialised.
"""

from __future__ import annotations

import os
import uuid

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from types import SimpleNamespace  # noqa: E402

import pytest  # noqa: E402
from app.api.routes import migration  # noqa: E402


class FakeSession:
    def __init__(self, row):
        self.row = row
        self.refreshed = False

    async def flush(self):
        return None

    async def refresh(self, obj):
        assert obj is self.row
        self.refreshed = True

    async def commit(self):
        return None


class FakeRowRepo:
    """The real update() logic: flush, then refresh, on the session it was given."""

    def __init__(self, db):
        self.db = db

    async def get(self, _row_id):
        return self.db.row

    async def update(self, obj, **changes):
        for k, v in changes.items():
            if v is not None:
                setattr(obj, k, v)
        await self.db.flush()
        await self.db.refresh(obj)
        return obj


@pytest.mark.asyncio
async def test_stu_065_save_row_reloads_the_row_and_clears_its_errors(monkeypatch):
    batch_id = str(uuid.uuid4())
    row = SimpleNamespace(
        batch_id=batch_id,
        row_index=3,
        status="invalid",
        raw={"class_name": "Class 9", "section_name": "A"},
        validation_errors=["class not found: Class 9"],
    )
    db = FakeSession(row)

    async def batch(_db, _id):
        return SimpleNamespace(id=batch_id)

    def serialise(obj):
        assert db.refreshed, "the row must be reloaded before it is serialised"
        return {
            "id": str(uuid.uuid4()),
            "batch_id": batch_id,
            "row_index": 3,
            "raw": obj.raw,
            "validation_errors": obj.validation_errors,
            "dedup_status": "new",
            "matched_student_id": None,
            "status": obj.status,
            "student_id": None,
            "provisioning": None,
        }

    monkeypatch.setattr(migration, "_get_batch", batch)
    monkeypatch.setattr(migration, "MigrationRowRepository", FakeRowRepo)
    monkeypatch.setattr(migration, "_ser", serialise)
    async def no_log(*_a, **_k):
        return None

    monkeypatch.setattr(migration, "_log", no_log)

    out = await migration.fix_row(
        batch_id, "row", migration.RowFix(raw={"class_name": "Class 5"}), None, db
    )

    assert out.raw == {"class_name": "Class 5", "section_name": "A"}
    assert out.validation_errors is None
