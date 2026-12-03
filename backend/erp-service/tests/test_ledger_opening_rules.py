"""Principal BUG-86: an account's opening balance says how much and as of when."""

from __future__ import annotations

import os
import sys
from datetime import timedelta
from decimal import Decimal
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes.ledger import check_opening  # noqa: E402
from app.school_clock import school_now  # noqa: E402

TODAY = school_now().date()


def test_an_amount_without_its_date_is_refused() -> None:
    with pytest.raises(AppError, match="date"):
        check_opening(Decimal("50000"), None)


def test_a_future_date_is_refused() -> None:
    with pytest.raises(AppError, match="future"):
        check_opening(Decimal("10"), TODAY + timedelta(days=1))


def test_an_absurd_amount_is_refused() -> None:
    with pytest.raises(AppError, match="too large"):
        check_opening(Decimal("10000000000000"), TODAY)


@pytest.mark.parametrize(("amount", "on"), [(Decimal(0), None), (Decimal("2500.50"), TODAY), (None, None)])
def test_zero_or_a_dated_amount_goes_through(amount, on) -> None:
    check_opening(amount, on)
