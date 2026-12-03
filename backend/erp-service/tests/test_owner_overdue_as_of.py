"""Owner dashboard: a bill is overdue only once its due date has passed.

Finance flow test 2026-12-02: viewing December on 2 Dec showed 3,050 overdue,
every unpaid bill due on the 10th or 15th, because "overdue" compared the due
date with the end of the period being viewed instead of today.
"""

from __future__ import annotations

import os
import sys
from datetime import timedelta
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes.ledger import overdue_as_of  # noqa: E402
from app.school_clock import school_now  # noqa: E402

TODAY = school_now().date()


def test_a_period_ending_later_counts_overdue_up_to_today() -> None:
    assert overdue_as_of(TODAY + timedelta(days=29)) == TODAY


def test_a_past_period_counts_overdue_up_to_its_end() -> None:
    end = TODAY - timedelta(days=60)
    assert overdue_as_of(end) == end
