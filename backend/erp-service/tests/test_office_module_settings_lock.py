"""An office module's ERP_MANAGE must not reach the documents that hand out access.

Employee -> Designation can now give an employee office modules whose pages need
ERP_MANAGE (Transport, Operations, Configuration...; skolar_common/module_access).
PUT /settings/{key} is gated on ERP_MANAGE and takes any key, so without a lock
that employee could rewrite designation_privileges and grant themselves every
module, or read and rewrite the payment gateway's keys. Those documents follow
the principal's role, not the permission.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import setup  # noqa: E402
from app.schemas import SchoolSettingIn  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import Permission, Principal, Role  # noqa: E402

SCHOOL = "11111111-1111-1111-1111-111111111111"


class _NoDB:
    """Fails the test if the handler reaches the database before refusing."""

    async def execute(self, *a, **k):  # pragma: no cover - reaching here is the bug
        raise AssertionError("the refusal must come before any query")


def _office_teacher() -> Principal:
    # A teacher whose designation gives them Transport: ERP_MANAGE on the token.
    return Principal(user_id="u-1", school_id=SCHOOL, role=Role.TEACHER,
                     permissions=frozenset({Permission.ERP_MANAGE, Permission.ERP_READ}))


@pytest.mark.parametrize("key", ["designation_privileges", "employee_privileges",
                                 "payment_gateway_config", "online-class-integration"])
async def test_an_office_employee_cannot_save_who_gets_what(key):
    with pytest.raises(ForbiddenError):
        await setup.put_setting(key=key, body=SchoolSettingIn(value={"designations": []}),
                                principal=_office_teacher(), db=_NoDB())


@pytest.mark.parametrize("key", ["payment_gateway_config", "online-class-integration"])
async def test_an_office_employee_cannot_read_the_gateway_keys(key):
    with pytest.raises(ForbiddenError):
        await setup.get_setting(key=key, principal=_office_teacher(), db=_NoDB())


def test_the_lock_is_on_the_role_not_the_permission():
    head = Principal(user_id="u-2", school_id=SCHOOL, role=Role.PRINCIPAL)
    assert setup._is_head(head)
    assert not setup._is_head(_office_teacher())
    assert {"designation_privileges", "employee_privileges"} <= setup._PRINCIPAL_ONLY_SETTINGS
