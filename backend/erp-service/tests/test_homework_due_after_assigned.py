"""Principal BUG-56: a homework or assignment is due on or after the day it is set."""

from __future__ import annotations

import os
import sys
from datetime import date
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes.homework import check_task_dates  # noqa: E402


def test_due_before_assigned_is_refused() -> None:
    with pytest.raises(AppError, match="before the assigned date"):
        check_task_dates(date(2026, 11, 16), date(2026, 11, 15))


@pytest.mark.parametrize(("assigned", "due"), [
    (date(2026, 11, 16), date(2026, 11, 16)),
    (date(2026, 11, 16), date(2026, 11, 30)),
    (date(2026, 11, 16), None),
    (None, date(2026, 1, 1)),
])
def test_due_on_or_after_assigned_or_missing_goes_on(assigned, due) -> None:
    check_task_dates(assigned, due)
