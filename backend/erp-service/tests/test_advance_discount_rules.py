"""Sheet round 9, BUG-38: the advance payment discount cannot be offered until a past date."""

from __future__ import annotations

import os
import sys
from datetime import date, timedelta
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app import setting_rules  # noqa: E402

TODAY = date.today()


def _offer(last: str | None) -> dict:
    return {"enabled": True, "percent": 10, "last_date": last, "heads": [], "require_all": True}


def test_a_past_last_date_is_refused() -> None:
    with pytest.raises(AppError, match="already passed"):
        setting_rules.check("advance_discount", _offer((TODAY - timedelta(days=1)).isoformat()))


@pytest.mark.parametrize("last", [None, "", TODAY.isoformat(), (TODAY + timedelta(days=30)).isoformat()])
def test_today_a_future_date_or_none_is_accepted(last) -> None:
    setting_rules.check("advance_discount", _offer(last))


def test_a_lapsed_date_saved_earlier_does_not_block_other_changes() -> None:
    old = (TODAY - timedelta(days=40)).isoformat()
    setting_rules.check("advance_discount", {**_offer(old), "enabled": False}, before=_offer(old))


def test_a_date_that_is_not_a_date_is_refused() -> None:
    with pytest.raises(AppError, match="not a date"):
        setting_rules.check("advance_discount", _offer("2026-13-45"))
