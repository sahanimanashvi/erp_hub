"""Principal BUG-024: a promotion goes into a class of the session it names.

Classes belong to a session, but the promote screen offered every section of
every session and the API took any of them, so a child could be "promoted into
2026-27" while placed in a 2025-26 class that next year's registers never read.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
import uuid
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes import enrollments  # noqa: E402
from app.schemas import PromotionPlan  # noqa: E402


class _Past(Exception):
    """Raised once the handler is past the placement checks."""


TO_YEAR = uuid.uuid4()
CLASS_ID = uuid.uuid4()
SECTION_ID = uuid.uuid4()


class _Db:
    def __init__(self, class_year) -> None:
        self.class_year = class_year
        self.calls = 0

    async def execute(self, *_a, **_k):
        self.calls += 1
        if self.calls == 1:  # the target session
            year = types.SimpleNamespace(id=TO_YEAR, name="2026-27")
            return types.SimpleNamespace(scalar_one_or_none=lambda: year)
        if self.calls == 2:  # the target section
            sec = types.SimpleNamespace(id=SECTION_ID, class_id=CLASS_ID, stream_id=None)
            return types.SimpleNamespace(scalar_one_or_none=lambda: sec)
        raise _Past

    async def scalar(self, *_a, **_k):
        return self.class_year


def _promote(class_year) -> None:
    plan = PromotionPlan(from_academic_year_id=str(uuid.uuid4()), to_academic_year_id=str(TO_YEAR),
                         to_section_id=str(SECTION_ID))
    asyncio.run(enrollments.promote(plan, types.SimpleNamespace(), _Db(class_year)))


def test_a_class_of_another_session_is_refused() -> None:
    with pytest.raises(AppError, match="another session"):
        _promote(uuid.uuid4())


@pytest.mark.parametrize("class_year", [TO_YEAR, None])
def test_a_class_of_the_target_session_or_of_none_goes_on(class_year) -> None:
    with pytest.raises(_Past):
        _promote(class_year)
