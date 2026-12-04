"""Approving or reopening the budget and deciding capex are the principal's.

They were gated on ERP_MANAGE, which every office module a designation can tick
adds (skolar_common/module_access.py), so a transport or operations clerk could
approve the year's budget, reopen an approved one and approve capital spending.
They now follow the principal's role, as the payment gateway's settings do.
"""

from __future__ import annotations

import asyncio
import inspect
import os
import sys
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.module_access import MODULE_PERMISSIONS  # noqa: E402
from skolar_common.rbac import Permission, Principal, Role  # noqa: E402

from app.api.routes import budget  # noqa: E402

SCHOOL = "11111111-1111-1111-1111-111111111111"
DECISIONS = (budget.approve_budget, budget.reopen_budget, budget.decide_capex)


def _guard(fn):
    return inspect.signature(fn).parameters["principal"].default.dependency


@pytest.mark.parametrize("modules", [("transport",), ("operations",), ("fees", "payments", "configuration")])
@pytest.mark.parametrize("role", [Role.TEACHER, Role.STAFF, Role.ACCOUNTANT, Role.HR])
def test_an_office_employee_cannot_sign_off_the_budget(modules, role):
    perms = set().union(*(MODULE_PERMISSIONS[m] for m in modules))
    clerk = Principal(user_id="u-1", school_id=SCHOOL, role=role, permissions=frozenset(perms))
    assert clerk.has(Permission.ERP_MANAGE)
    for fn in DECISIONS:
        with pytest.raises(ForbiddenError):
            asyncio.run(_guard(fn)(principal=clerk))


def test_the_principal_signs_it_off():
    head = Principal(user_id="u-2", school_id=SCHOOL, role=Role.PRINCIPAL)
    for fn in DECISIONS:
        assert asyncio.run(_guard(fn)(principal=head)) is head


def test_drawing_it_up_stays_with_the_fee_office():
    accountant = Principal(user_id="u-3", school_id=SCHOOL, role=Role.ACCOUNTANT)
    for fn in (budget.propose_capex, budget.progress_capex):
        assert asyncio.run(_guard(fn)(principal=accountant)) is accountant
