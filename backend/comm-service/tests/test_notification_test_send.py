"""Notification Templates' "Send Test" reaches the caller and nobody else.

The button used to flash a toast and send nothing. The endpoint behind it must
deliver to exactly one person — whoever pressed it — so testing a fee reminder's
wording cannot message a family.
"""

from __future__ import annotations

import asyncio
import os
import uuid

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import app.api.routes.notifications as routes  # noqa: E402
from skolar_common.rbac import Principal  # noqa: E402


class FakeDB:
    commits = 0

    async def commit(self):
        FakeDB.commits += 1


def test_the_test_goes_to_the_caller_only(monkeypatch):
    seen = {}

    async def _notify(db, **kw):
        seen.update(kw)
        return 1

    monkeypatch.setattr(routes, "notify_users", _notify)
    me = str(uuid.uuid4())
    school = str(uuid.uuid4())
    out = asyncio.run(routes.send_test(
        routes.TestNotificationIn(title="Fee Due Reminder", body="Dear Parent, {amount} is due."),
        Principal(user_id=me, school_id=school), FakeDB(),
    ))
    assert out.ok is True
    assert list(seen["user_ids"]) == [me]
    assert seen["school_id"] == school
    assert seen["title"] == "Test: Fee Due Reminder"
    # In-app only: a test must not spend the school's SMS credit.
    assert seen["email_sms"] is False


def test_nothing_delivered_reads_as_not_ok(monkeypatch):
    async def _notify(db, **kw):
        return 0

    monkeypatch.setattr(routes, "notify_users", _notify)
    out = asyncio.run(routes.send_test(
        routes.TestNotificationIn(title="x"), Principal(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4())), FakeDB(),
    ))
    assert out.ok is False
