"""Principal BUG-33: a staff transfer cannot be back-dated.

The transfer is applied to the employee as it is saved, and the API took any
effective date, so a move could be recorded as having happened months ago.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
import uuid
from datetime import timedelta
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes import staff_moves  # noqa: E402
from app.school_clock import school_now  # noqa: E402

TODAY = school_now().date()


class _Db:
    """Answers the employee lookup only."""

    async def execute(self, *_a, **_k):
        s = types.SimpleNamespace(id=uuid.uuid4(), status="active", profile={"department": "Science"},
                                  designation="Teacher", first_name="A", last_name="B")
        return types.SimpleNamespace(scalar_one_or_none=lambda: s)


def _transfer(day, **to) -> None:
    body = staff_moves.TransferIn(staff_id=str(uuid.uuid4()), effective_from=day, **to)
    asyncio.run(staff_moves.create_transfer(body, types.SimpleNamespace(), _Db()))


def test_a_back_dated_transfer_is_refused() -> None:
    with pytest.raises(AppError, match="in the past"):
        _transfer(TODAY - timedelta(days=1), to_department="Maths")


@pytest.mark.parametrize("day", [TODAY, TODAY + timedelta(days=10)])
def test_today_or_later_reaches_the_next_check(day) -> None:
    # Nothing changes -> the next rule answers, so the date passed.
    with pytest.raises(AppError, match="Nothing changes"):
        _transfer(day)
