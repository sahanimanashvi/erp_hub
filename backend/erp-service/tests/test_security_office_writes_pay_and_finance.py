"""An office module's ERP_MANAGE does not write the school's pay or finance records.

The generic record store kept hr-* (salary heads, structures, payments),
pay-scales and fin-* (vouchers, accounts, transfers) from readers without
HR_READ / FEE_MANAGE, but create, update and delete asked only for ERP_MANAGE,
which every office module gives (a transport clerk holds it). So the clerk could
write salary records and finance accounts (which sync into the ledger), and the
PATCH answered with the whole stored record. Setup's put_setting likewise let
ERP_MANAGE overwrite payroll_rules and leave_allotments, which need HR_READ to
read. Writes now need the office the records belong to.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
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

from app.api.routes import records, setup  # noqa: E402
from app.schemas import ModuleRecordIn, SchoolSettingIn  # noqa: E402

SCHOOL = "11111111-1111-1111-1111-111111111111"


class _NoDB:
    """Fails the test if the handler reaches the database before refusing."""

    async def execute(self, *a, **k):  # pragma: no cover - reaching here is the bug
        raise AssertionError("the refusal must come before any query")

    async def scalar(self, *a, **k):  # pragma: no cover
        raise AssertionError("the refusal must come before any query")


def _with(*modules: str) -> Principal:
    """A teacher whose designation ticks these office modules."""
    perms = {Permission.ERP_READ}
    for m in modules:
        perms |= MODULE_PERMISSIONS[m]
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=Role.TEACHER,
                     permissions=frozenset(perms))


CLERK = _with("transport")
SENSITIVE = ["hr-salary-structure", "hr-salary-payment", "HR-Salary-Head", "pay-scales",
             "fin-account", "fin-expense", "fin-transfer"]


@pytest.mark.parametrize("module", SENSITIVE)
def test_a_transport_clerk_cannot_create_pay_or_finance_records(module):
    with pytest.raises(ForbiddenError):
        asyncio.run(records.create_record(module, ModuleRecordIn(data={"name": "x", "amount": 1}),
                                          principal=CLERK, db=_NoDB()))


@pytest.mark.parametrize("module", SENSITIVE)
def test_a_transport_clerk_cannot_edit_or_delete_them(module):
    rid = str(uuid.uuid4())
    with pytest.raises(ForbiddenError):
        asyncio.run(records.update_record(module, rid, ModuleRecordIn(data={"basic": 99999}),
                                          principal=CLERK, db=_NoDB()))
    with pytest.raises(ForbiddenError):
        asyncio.run(records.delete_record(module, rid, principal=CLERK, db=_NoDB()))
    with pytest.raises(ForbiddenError):
        asyncio.run(records.bulk_delete_records(module, records._BulkIds(ids=[uuid.uuid4()]),
                                                principal=CLERK, db=_NoDB()))


def test_each_office_still_writes_its_own_records():
    head = Principal(user_id="p", school_id=SCHOOL, role=Role.PRINCIPAL)
    for module in SENSITIVE + ["visitors"]:
        assert records._writes_as_admin(head, module) is True
    hr_office, fee_office = _with("employee"), _with("fees")
    for module in ("hr-salary-structure", "pay-scales", "visitors"):
        assert records._writes_as_admin(hr_office, module) is True
    for module in ("fin-account", "fin-income", "visitors"):
        assert records._writes_as_admin(fee_office, module) is True
    # ...but not each other's.
    with pytest.raises(ForbiddenError):
        records._writes_as_admin(hr_office, "fin-account")
    with pytest.raises(ForbiddenError):
        records._writes_as_admin(fee_office, "hr-salary-payment")
    # The clerk keeps the ordinary record store.
    assert records._writes_as_admin(CLERK, "visitors") is True


@pytest.mark.parametrize("key", ["payroll_rules", "leave_allotments"])
def test_a_transport_clerk_cannot_rewrite_the_hr_settings(key):
    with pytest.raises(ForbiddenError):
        asyncio.run(setup.put_setting(key=key, body=SchoolSettingIn(value={"x": 1}),
                                      principal=CLERK, db=_NoDB()))


class _Repo:
    saved: list = []

    def __init__(self, _db):
        pass

    async def list_paginated(self, **_k):
        return [], 0

    async def create(self, **kw):
        _Repo.saved.append(kw)
        return kw


@pytest.mark.parametrize("key", ["payroll_rules", "leave_allotments"])
def test_the_hr_office_still_saves_them(monkeypatch, key):
    async def audit(*_a, **_k):
        return None

    monkeypatch.setattr(setup, "SchoolSettingRepository", _Repo)
    monkeypatch.setattr(setup, "_audit", audit)
    monkeypatch.setattr(setup.setting_rules, "check", lambda *_a, **_k: None)
    monkeypatch.setattr(setup.SchoolSettingOut, "model_validate", classmethod(lambda cls, d: d))
    monkeypatch.setattr(setup, "_ser", lambda r: r)
    _Repo.saved = []
    asyncio.run(setup.put_setting(key=key, body=SchoolSettingIn(value={"x": 1}),
                                  principal=_with("employee"), db=None))
    assert [s["key"] for s in _Repo.saved] == [key]
