"""XP-075: an office edit to one of a parent's guardian rows reaches their Profile.

A login with a child in each of two classes holds two equally complete rows, and
the tie went to whichever row came first, so editing the other changed nothing.
"""

from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-test-secret-test-secret-00")

from app.api.routes.people import _profile_guardian  # noqa: E402

NOW = datetime(2026, 10, 30, tzinfo=timezone.utc)


def _row(name: str, *, age: int = 0, phone: str | None = "9000000021") -> SimpleNamespace:
    return SimpleNamespace(
        name=name, phone=phone, email="p@x.test", last_name="One", updated_at=NOW - timedelta(days=age),
    )


def test_of_two_complete_rows_the_latest_edited_wins_in_either_order() -> None:
    old, edited = _row("old", age=3), _row("edited")
    assert _profile_guardian([old, edited]).name == "edited"
    assert _profile_guardian([edited, old]).name == "edited"


def test_a_more_complete_row_still_beats_a_newer_thin_one() -> None:
    full, thin = _row("full", age=3), _row("thin", phone=None)
    assert _profile_guardian([thin, full]).name == "full"
