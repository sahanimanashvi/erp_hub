"""XP-022: a homework the school closed reads "closed" to the parent, not "To do"."""

from __future__ import annotations

import os
from datetime import UTC, date, datetime
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-test-secret-test-secret-00")

from app.api.routes.people import _child_task_status  # noqa: E402

TODAY = date(2026, 10, 30)


def _task(*, publish_status="published", due=date(2026, 11, 3), submitted=None):
    return SimpleNamespace(publish_status=publish_status, due_date=due, submitted_at=submitted)


def test_a_closed_unsubmitted_task_is_closed_not_to_do() -> None:
    assert _child_task_status(_task(publish_status="closed"), TODAY) == "closed"
    past_due = _task(publish_status="closed", due=date(2026, 10, 1))
    assert _child_task_status(past_due, TODAY) == "closed"


def test_a_hand_in_before_the_close_still_reads_submitted() -> None:
    handed = datetime(2026, 10, 29, tzinfo=UTC)
    task = _task(publish_status="closed", submitted=handed)
    assert _child_task_status(task, TODAY) == "completed"


def test_open_tasks_are_unchanged() -> None:
    assert _child_task_status(_task(), TODAY) == "active"
    assert _child_task_status(_task(due=date(2026, 10, 1)), TODAY) == "overdue"
