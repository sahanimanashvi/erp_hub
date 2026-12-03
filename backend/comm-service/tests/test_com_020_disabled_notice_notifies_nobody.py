"""COM-020 (and the day-0 half of COM-019): publishing a notice rings the bell only when
the notice is on the board today. One filed disabled (end date 2000-01-01), or one whose
start is still ahead, notified the whole school about a notice nobody could open."""

from __future__ import annotations

import asyncio
import os
import uuid
from datetime import date, timedelta

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from types import SimpleNamespace  # noqa: E402

import app.api.routes.announcements as routes  # noqa: E402
import pytest  # noqa: E402
from app.schemas import AnnouncementCreate  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

TODAY = date.today()
SCHOOL = str(uuid.uuid4())


def _publish(monkeypatch, **window) -> list:
    sent: list = []

    class Repo:
        def __init__(self, db):
            pass

        async def create(self, **kw):
            return SimpleNamespace(id=uuid.uuid4(), created_at=None, updated_at=None, **kw)

    async def audience(db, school_id, role):
        return ["reader"]

    async def notify(db, **kw):
        sent.append(kw)
        return 1

    monkeypatch.setattr(routes, "AnnouncementRepository", Repo)
    monkeypatch.setattr(routes, "_audience_user_ids", audience)
    monkeypatch.setattr(routes, "notify_users", notify)
    monkeypatch.setattr(routes, "active_school_id", lambda p: SCHOOL)
    monkeypatch.setattr(routes.AnnouncementOut, "model_validate", classmethod(lambda cls, d: d))
    monkeypatch.setattr(routes, "_ser", lambda r: r)
    body = AnnouncementCreate(title="QA NB", body="QA NB body", **window)
    asyncio.run(routes.create_announcement(body, Principal(user_id=str(uuid.uuid4()), role=Role.PRINCIPAL), None))
    return sent


def test_a_disabled_notice_notifies_nobody(monkeypatch):
    # Enabled unticked: the board files it with no start and an end of 2000-01-01.
    assert _publish(monkeypatch, starts_on=None, ends_on=date(2000, 1, 1)) == []


def test_a_notice_not_yet_started_notifies_nobody_today(monkeypatch):
    assert _publish(monkeypatch, starts_on=TODAY + timedelta(days=2), ends_on=TODAY + timedelta(days=5)) == []


@pytest.mark.parametrize("window", [
    {},
    {"starts_on": TODAY, "ends_on": TODAY + timedelta(days=7)},
    {"starts_on": TODAY - timedelta(days=1), "ends_on": None},
])
def test_a_notice_on_the_board_today_still_rings_the_bell(monkeypatch, window):
    sent = _publish(monkeypatch, **window)
    assert len(sent) == 1 and sent[0]["kind"] == "announcement"
