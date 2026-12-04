"""Security regression: a teacher can't read colleagues' payroll and identity data.

GET /staff and GET /staff/{id} need only STAFF_READ, which every teacher and
Role.STAFF hold (the staff directory). Both returned the whole ``profile``,
where HR keeps ``payroll`` (bank account, IFSC, PAN, UAN, ESIC, salary
components), aadhaar, address, parents' names and documents.

Now a caller without HR_READ or STAFF_WRITE gets the directory keys only; HR,
the principal and an employee whose office module grants HR_READ see it all.
"""

from __future__ import annotations

import asyncio
import os
import uuid
from types import SimpleNamespace as NS

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import people  # noqa: E402
from app.models import Staff  # noqa: E402
from skolar_common.pagination import PaginationParams  # noqa: E402
from skolar_common.rbac import Permission, Principal, Role  # noqa: E402

SCHOOL = str(uuid.uuid4())

PROFILE = {
    "department": "Science", "role": "Teacher", "staffCategory": "Teaching",
    "subjects": ["Physics"], "classes": ["10-A"], "photoUrl": "https://cdn.example/p.png",
    "payroll": {"bank": {"account_no": "123456789012", "ifsc": "SBIN0001234"},
                "statutory": {"pan": "ABCPE1234F", "uan": "100200300400"},
                "components": {"basic": 42000}},
    "aadhaar": "1234 5678 9012", "address": "12 MG Road", "fatherName": "R. Rao",
    "documents": [{"name": "offer.pdf"}],
}
PRIVATE = {"payroll", "aadhaar", "address", "fatherName", "documents"}


def _colleague() -> Staff:
    return Staff(
        id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), user_id=None, employee_no="EMP-9",
        first_name="Asha", last_name="Rao", email="asha@school.in", phone="9876543210",
        designation="Teacher", status="active", profile=dict(PROFILE),
    )


class _Db:
    def __init__(self, row) -> None:
        self.row = row

    async def get(self, _model, _id):
        return self.row

    async def scalar(self, *_a, **_k):
        return 1

    async def execute(self, *_a, **_k):
        return NS(scalars=lambda: iter([self.row]))


def _who(role: Role, *perms: Permission) -> Principal:
    return Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, role=role,
                     permissions=frozenset(perms))


def _list(principal):
    row = _colleague()
    page = asyncio.run(people.list_staff(
        PaginationParams(limit=50, offset=0), None, None, None, None, None, "name", principal, _Db(row),
    ))
    return page.items[0].profile


def _one(principal):
    row = _colleague()
    return asyncio.run(people.get_staff(str(row.id), principal, _Db(row))).profile


@pytest.mark.parametrize("read", [_list, _one])
@pytest.mark.parametrize("role", [Role.TEACHER, Role.STAFF])
def test_a_teacher_or_staff_member_sees_the_directory_only(read, role) -> None:
    profile = read(_who(role))
    assert not PRIVATE & set(profile), profile
    assert profile["department"] == "Science" and profile["subjects"] == ["Physics"]


@pytest.mark.parametrize("read", [_list, _one])
@pytest.mark.parametrize("who", [
    _who(Role.HR), _who(Role.PRINCIPAL),
    # an employee whose office module (Employee) puts HR_READ in the token
    _who(Role.TEACHER, Permission.STAFF_READ, Permission.STAFF_WRITE, Permission.HR_READ),
])
def test_hr_and_the_principal_still_see_everything(read, who) -> None:
    assert read(who) == PROFILE
