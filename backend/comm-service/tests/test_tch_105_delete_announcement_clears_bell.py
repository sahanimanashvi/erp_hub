"""TCH-105: a deleted announcement is gone from the bell too.

Deleting removed the notice from the Announcements page, but each reader's bell
kept its own copy of the title and body, so the notice could still be read there.
"""

from __future__ import annotations

import asyncio
import os
import uuid

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from types import SimpleNamespace  # noqa: E402

import app.api.routes.announcements as routes  # noqa: E402
import pytest  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402


class FakeDB:
    def __init__(self):
        self.statements = []

    async def execute(self, statement):
        self.statements.append(statement)


def _repo(monkeypatch, row, deleted):
    class Repo:
        def __init__(self, db):
            pass

        async def get(self, _id):
            return row

        async def delete(self, r):
            deleted.append(r)

    monkeypatch.setattr(routes, "AnnouncementRepository", Repo)


def test_deleting_removes_that_announcements_notifications(monkeypatch):
    me = str(uuid.uuid4())
    row, deleted = SimpleNamespace(id=uuid.uuid4(), author_id=me), []
    _repo(monkeypatch, row, deleted)
    db = FakeDB()

    author = Principal(user_id=me, role=Role.TEACHER)
    asyncio.run(routes.delete_announcement(str(row.id), author, db))

    assert deleted == [row]
    assert len(db.statements) == 1
    compiled = db.statements[0].compile()
    assert str(compiled).startswith("DELETE FROM notifications")
    assert set(compiled.params.values()) == {"announcement", row.id}


def test_someone_elses_delete_leaves_the_notifications_alone(monkeypatch):
    row, deleted = SimpleNamespace(id=uuid.uuid4(), author_id=str(uuid.uuid4())), []
    _repo(monkeypatch, row, deleted)
    db = FakeDB()

    other = Principal(user_id=str(uuid.uuid4()), role=Role.TEACHER)
    with pytest.raises(ForbiddenError):
        asyncio.run(routes.delete_announcement(str(row.id), other, db))

    assert deleted == []
    assert db.statements == []
