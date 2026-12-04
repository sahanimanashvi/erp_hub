"""Admission cash is taken and cancelled by the fee office, one desk at a time.

admission_payments.py let anyone with STUDENT_WRITE collect and cancel
admission receipts. The Health, Discipline and Operations office modules grant
STUDENT_WRITE, so a school nurse could take a family's cash and cancel the
receipt. Collecting and cancelling now need FEE_MANAGE (which the Admission
module grants). And collect checked for an existing paid fee of the same kind
without a lock, so two desks could both take it: the enquiry's row is now
locked before that check.
"""

from __future__ import annotations

import asyncio
import inspect
import os
import sys
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import ForbiddenError, ValidationError  # noqa: E402
from skolar_common.module_access import MODULE_PERMISSIONS  # noqa: E402
from skolar_common.rbac import Permission, Principal, Role  # noqa: E402

from app.api.routes import admission_payments as ap  # noqa: E402

SCHOOL = "11111111-1111-1111-1111-111111111111"
APP_ID = "22222222-2222-2222-2222-222222222222"


def _guard(fn):
    return inspect.signature(fn).parameters["principal"].default.dependency


def _with(module: str, role: Role = Role.STAFF) -> Principal:
    return Principal(user_id="u-1", school_id=SCHOOL, role=role,
                     permissions=frozenset(MODULE_PERMISSIONS[module]))


@pytest.mark.parametrize("module", ["health", "discipline", "operations"])
def test_a_nurse_or_discipline_clerk_cannot_take_or_cancel_admission_money(module):
    clerk = _with(module)
    assert clerk.has(Permission.STUDENT_WRITE) and not clerk.has(Permission.FEE_MANAGE)
    for fn in (ap.collect, ap.cancel):
        with pytest.raises(ForbiddenError):
            asyncio.run(_guard(fn)(principal=clerk))


def test_the_admissions_desk_and_the_principal_still_can():
    for who in (_with("admission", Role.TEACHER), _with("fees", Role.ACCOUNTANT),
                Principal(user_id="p", school_id=SCHOOL, role=Role.PRINCIPAL)):
        for fn in (ap.collect, ap.cancel):
            assert asyncio.run(_guard(fn)(principal=who)) is who


class _DB:
    """Records each statement; the enquiry exists and its registration fee is paid."""

    def __init__(self):
        self.sql: list[str] = []

    async def execute(self, stmt, params=None):
        sql = str(stmt)
        self.sql.append(sql)
        if "FROM admission_applications" in sql:
            row = NS(id=APP_ID, application_no="A-1", applicant_name="Riya", parent_name="Asha",
                     class_applied="Class 1", stage="application", fee_status="registration_paid", extra={})
            return NS(first=lambda: row)
        if "FROM admission_payments" in sql:
            return NS(first=lambda: NS(receipt_no="AR-0001"))
        raise AssertionError(f"unexpected statement: {sql}")  # pragma: no cover


def test_the_enquiry_is_locked_before_the_duplicate_check():
    db = _DB()
    body = ap.PaymentIn(application_id=APP_ID, kind="registration", amount=Decimal("500"))
    head = Principal(user_id="p", school_id=SCHOOL, role=Role.PRINCIPAL)
    with pytest.raises(ValidationError):
        asyncio.run(ap.collect(body, principal=head, db=db))
    assert "admission_applications" in db.sql[0] and "FOR UPDATE" in db.sql[0]
    assert "admission_payments" in db.sql[1]
