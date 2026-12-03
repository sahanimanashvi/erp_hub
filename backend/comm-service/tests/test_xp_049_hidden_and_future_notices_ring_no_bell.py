"""XP-049: a notice nobody can see today rings nobody's bell.

A disabled notice (end date in the past) and one starting next week were kept
off every board, but publishing either still sent the whole audience a bell.
"""

from __future__ import annotations

import asyncio
import os
import uuid
from datetime import UTC, date, datetime, timedelta

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import app.api.routes.announcements as routes  # noqa: E402
import pytest  # noqa: E402
from app.models import Announcement  # noqa: E402
from app.schemas import AnnouncementCreate  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

TODAY = date.today()


def _publish(monkeypatch, *, starts_on=None, ends_on=None) -> list[list[str]]:
    school = str(uuid.uuid4())
    bells: list[list[str]] = []

    class Repo:
        def __init__(self, db):
            pass

        async def create(self, **fields):
            return Announcement(id=uuid.uuid4(), created_at=datetime.now(UTC), **fields)

    async def members(db, school_id, role=None):
        return ["reader-1", "reader-2"]

    async def notify(db, *, user_ids, **_):
        bells.append(list(user_ids))

    monkeypatch.setattr(routes, "AnnouncementRepository", Repo)
    monkeypatch.setattr(routes, "members_of_school", members)
    monkeypatch.setattr(routes, "notify_users", notify)
    monkeypatch.setattr(routes, "active_school_id", lambda p: school)

    body = AnnouncementCreate(title="QA-XP notice", body="QA-XP notice", audience_type="school",
                              starts_on=starts_on, ends_on=ends_on)
    principal = Principal(user_id=str(uuid.uuid4()), role=Role.PRINCIPAL)
    asyncio.run(routes.create_announcement(body, principal, object()))
    return bells


def test_a_notice_showing_today_rings_the_bell(monkeypatch):
    assert _publish(monkeypatch) == [["reader-1", "reader-2"]]


@pytest.mark.parametrize(
    "window",
    [
        {"ends_on": date(2000, 1, 1)},                        # "Enabled" unticked
        {"starts_on": TODAY + timedelta(days=7)},              # starts next week
        {"ends_on": TODAY - timedelta(days=1)},                # already over
    ],
    ids=["disabled", "next-week", "expired"],
)
def test_a_notice_hidden_today_rings_no_bell(monkeypatch, window):
    assert _publish(monkeypatch, **window) == []
