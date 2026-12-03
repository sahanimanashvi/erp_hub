"""Principal BUG-313: a number carries the calendar year or the session, not both."""

from __future__ import annotations

import os
import sys
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.schemas import NumberingRuleUpdate  # noqa: E402


def test_the_session_replaces_the_year():
    r = NumberingRuleUpdate(include_year=True, include_session=True)
    assert (r.include_year, r.include_session) == (False, True)
    r = NumberingRuleUpdate(include_year=True, include_session=False)
    assert (r.include_year, r.include_session) == (True, False)
