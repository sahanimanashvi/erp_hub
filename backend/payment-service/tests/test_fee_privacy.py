"""Families cannot read other families' concessions, refunds or dues.

Security audit 2026-12: GET /api/payments/student-concessions returned all 582
concession awards in the school to a student's login, and GET /refunds every
refund — both took FEE_READ, which every parent and student holds. The per-
student list and the college batch dues had the same hole.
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

from skolar_common.exceptions import NotFoundError  # noqa: E402
from skolar_common.rbac import ROLE_PERMISSIONS, Permission, Principal, Role  # noqa: E402

from app.api.routes import college_fees, fee_config  # noqa: E402


def _deps(router, path: str, method: str = "GET") -> set:
    for r in router.routes:
        if getattr(r, "path", None) == path and method in getattr(r, "methods", set()):
            return {d.call for d in r.dependant.dependencies}
    raise AssertionError(f"no route {method} {path}")


def test_families_hold_fee_read_but_not_fee_manage():
    for role in (Role.PARENT, Role.STUDENT):
        assert Permission.FEE_READ in ROLE_PERMISSIONS[role]
        assert Permission.FEE_MANAGE not in ROLE_PERMISSIONS[role]


def test_school_wide_concession_register_needs_fee_manage():
    deps = _deps(fee_config.router, "/api/payments/student-concessions")
    assert fee_config._manage in deps and fee_config._read not in deps


def test_refund_register_needs_fee_manage():
    deps = _deps(fee_config.router, "/api/payments/refunds")
    assert fee_config._manage in deps and fee_config._read not in deps


def test_college_batch_dues_need_fee_manage():
    deps = _deps(college_fees.router, "/api/payments/college-fees/dues")
    assert college_fees._manage in deps and college_fees._read not in deps


class _Rows:
    def scalars(self):
        return iter(())


class _DB:
    def __init__(self):
        self.queries = 0

    async def execute(self, *_a, **_k):
        self.queries += 1
        return _Rows()


def _run(student_id, principal, db):
    # Positional: the parameter was called ``_`` before the fix.
    return asyncio.run(fee_config.list_student_concessions(student_id, None, principal, db))


@pytest.mark.parametrize("role", [Role.PARENT, Role.STUDENT])
def test_a_family_reads_only_its_own_childs_concessions(monkeypatch, role):
    mine, theirs = str(uuid.uuid4()), str(uuid.uuid4())

    async def own(_principal, _db):
        return [mine]

    monkeypatch.setattr(fee_config, "billable_student_ids", own)
    who = Principal(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4()), role=role)

    db = _DB()
    with pytest.raises(NotFoundError):
        _run(theirs, who, db)
    assert db.queries == 0  # refused before a single award was read

    assert _run(mine, who, _DB()) == []


def test_the_fee_office_reads_any_students_concessions(monkeypatch):
    async def none(_principal, _db):  # pragma: no cover - must not be consulted
        raise AssertionError("ownership is not checked for the fee office")

    monkeypatch.setattr(fee_config, "billable_student_ids", none)
    office = Principal(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4()), role=Role.ACCOUNTANT)
    assert _run(str(uuid.uuid4()), office, _DB()) == []
