"""Principal BUG-128: an Attendance Certificate's present days fit in its working days."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.schemas import CertificateAttendance  # noqa: E402


def test_more_present_than_working_days_is_refused() -> None:
    with pytest.raises(ValidationError, match="cannot be more than total working days"):
        CertificateAttendance(present=5, total=1)


@pytest.mark.parametrize(("present", "total"), [(180, 200), (200, 200), (None, 10), (10, None)])
def test_counts_that_fit_are_kept(present, total) -> None:
    a = CertificateAttendance(present=present, total=total)
    assert (a.present, a.total) == (present, total)
