"""Only fee managers record counter payments or send fee reminders.

Finance flow test 2026-12-02: a parent (and a student) posted
``{"amount": 500, "method": "cash"}`` to /invoices/{id}/pay for their own bill
and got a real receipt with no money received, and a parent sent reminders for
another family's invoice. Both endpoints took FEE_PAY, which families hold.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.rbac import ROLE_PERMISSIONS, Permission  # noqa: E402

from app.api.routes import payments  # noqa: E402


def _calls(path: str, method: str) -> set:
    for r in payments.router.routes:
        if getattr(r, "path", None) == "/api/payments" + path and method in getattr(r, "methods", set()):
            return {d.call for d in r.dependant.dependencies}
    raise AssertionError(f"no route {method} {path}")


def test_counter_payment_needs_fee_manage():
    deps = _calls("/invoices/{invoice_id}/pay", "POST")
    assert payments._manage in deps
    assert payments._pay not in deps


def test_reminders_need_fee_manage():
    deps = _calls("/reminders", "POST")
    assert payments._manage in deps
    assert payments._pay not in deps


def test_families_still_pay_online_but_cannot_manage():
    for role in ("parent", "student"):
        perms = ROLE_PERMISSIONS[role]
        assert Permission.FEE_MANAGE not in perms
        assert Permission.FEE_PAY in perms  # create-order + verify stay open to them
    for path in ("/invoices/{invoice_id}/create-order", "/invoices/{invoice_id}/verify"):
        assert payments._pay in _calls(path, "POST")
