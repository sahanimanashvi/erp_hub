"""Principal TEST 2 BUG-045 (round 6), reversed for security: an email changed
on an UNLINKED staff record no longer moves a login found by its address.

Round 6 moved whichever member login carried the record's address when the
record had no ``user_id``. But the office types that address: HR added an
employee with the principal's (or a colleague's) email, edited it to an
address HR held, and the login moved there, ready for "Forgot password". So a
login now moves only through the record's own link (``staff.user_id``), and an
unlinked record looks nothing up. Linking a login to such a record is the
principal's (Login Details issues one).
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app import staff_login_email as sle  # noqa: E402

SCHOOL = str(uuid.uuid4())
OLD = "principal@school.in"


class _Db:
    """Fails the test if anything is looked up at all."""

    def __init__(self) -> None:
        self.queries: list[str] = []

    async def execute(self, stmt, params=None):
        self.queries.append(str(stmt))
        return NS(all=lambda: [(str(uuid.uuid4()),)], first=lambda: (OLD,),
                  scalars=lambda: NS(all=lambda: ["principal"]))

    async def scalar(self, stmt, params=None):
        self.queries.append(str(stmt))
        return 1


@pytest.mark.parametrize("profile", [{"loginEmail": OLD}, {"username": OLD}, {}])
def test_sheet_r6_045_an_unlinked_record_moves_no_login(profile) -> None:
    db = _Db()
    row = NS(user_id=None, email=OLD, profile=profile)
    assert asyncio.run(sle.plan_login_email_change(db, row, "hr.controlled@school.in", SCHOOL)) is None
    assert db.queries == []


def test_sheet_r6_045_the_address_lookup_is_gone() -> None:
    assert not hasattr(sle, "_login_by_address")
