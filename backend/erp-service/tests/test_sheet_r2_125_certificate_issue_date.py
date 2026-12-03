"""Principal BUG-125 (re-test): every certificate form asks for the
certificate's date, and nothing is issued without one - on the API too.

The earlier round asked for the dates some certificates state (a conduct
period, an insurance's Valid Till), but most forms had no date at all and the
server dated every certificate itself.
"""

from __future__ import annotations

import inspect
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

from app.api.routes import certificates as certs  # noqa: E402
from app.schemas import CertificateCreate  # noqa: E402

TODAY = date(2026, 11, 23)


def _body(**kw) -> CertificateCreate:
    base = {"student_name": "Riya Sharma", "cert_type": "bonafide", "status": "issued"}
    base.update(kw)
    return CertificateCreate(**base)


@pytest.mark.parametrize("status", ["issued", "verified"])
def test_an_issued_certificate_needs_its_date(status) -> None:
    with pytest.raises(AppError, match="date of issue"):
        certs.issue_date_of(_body(status=status), today=TODAY)


def test_the_chosen_date_is_the_one_issued() -> None:
    chosen = TODAY - timedelta(days=3)
    assert certs.issue_date_of(_body(issued_date=chosen.isoformat()), today=TODAY) == chosen
    assert certs.issue_date_of(_body(issued_date=TODAY.isoformat()), today=TODAY) == TODAY


def test_not_in_the_future() -> None:
    with pytest.raises(AppError, match="future"):
        certs.issue_date_of(_body(issued_date=(TODAY + timedelta(days=1)).isoformat()), today=TODAY)


def test_not_a_made_up_year() -> None:
    with pytest.raises(AppError, match="not a real date"):
        certs.issue_date_of(_body(issued_date="1900-01-01"), today=TODAY)


def test_a_request_is_dated_when_approved() -> None:
    # A family's request (pending) has no issue date yet, and needs none.
    assert certs.issue_date_of(_body(status="pending"), today=TODAY) is None
    assert certs.issue_date_of(_body(status="pending", issued_date=TODAY.isoformat()), today=TODAY) is None


def test_create_stores_the_checked_date() -> None:
    src = inspect.getsource(certs.create_certificate)
    assert "issued_on = issue_date_of(body, today=max(today, school_now().date()))" in src
    assert "issued_date=issued_on," in src
    # Checked before a number is drawn or a row is written.
    assert src.index("issue_date_of(") < src.index("CertificateRepository(db).create(")
