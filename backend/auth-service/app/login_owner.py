"""Who may change a login: the one rule behind every internal credential change.

A login is a platform-wide identity. One person can hold memberships in several
schools, and the super admin is a login too. So a school changing a login's
password, email or existence is changing it for every school that login
reaches. The rule:

* a request on behalf of the PLATFORM (a super-admin route) may change any
  login except a platform admin's, whose credentials only its owner changes;
* a request on behalf of a SCHOOL may change a login only when
    - that school issued it (``users.managed_by_school_id``), and
    - it holds no membership in any other school, and
    - it is not a platform admin.

Anything else is refused. The person can still use "Forgot password", and the
platform can still act. This sits in auth-service, which every other service
calls through /internal, so no route in tenancy or erp can get around it.
"""

from __future__ import annotations

import uuid

from skolar_common.database import tenant_session
from skolar_common.exceptions import ForbiddenError, ValidationError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import User

SHARED_LOGIN = (
    "This login is also used at another school, so it can't be changed from here. "
    "Ask the person to use 'Forgot password' on the sign-in page."
)
NOT_YOURS = (
    "This email belongs to a login your school did not create, so it can't be "
    "changed from here. Ask the person to use 'Forgot password' on the sign-in page."
)
PLATFORM_ADMIN = "A platform administrator's login can't be changed from here."


def parse_school(school_id: str | None) -> uuid.UUID | None:
    if school_id is None:
        return None
    try:
        return uuid.UUID(str(school_id))
    except ValueError as exc:
        raise ValidationError("school_id is not a valid id") from exc


async def other_school_count(
    factory: async_sessionmaker[AsyncSession], user_id: uuid.UUID, school_id: uuid.UUID
) -> int:
    """Memberships this login holds outside ``school_id``, in any status.

    Read in its own platform-level session: memberships are row-level secured
    per school, and the question is precisely about the OTHER schools.
    """
    async with tenant_session(factory, bypass_rls=True) as s:
        n = await s.scalar(
            text(
                "SELECT count(*) FROM memberships "
                "WHERE user_id = :u AND school_id <> :s"
            ),
            {"u": str(user_id), "s": str(school_id)},
        )
    return int(n or 0)


async def assert_may_change(
    factory: async_sessionmaker[AsyncSession],
    user: User,
    *,
    school_id: uuid.UUID | None,
    platform: bool,
) -> None:
    """Raise ForbiddenError unless the caller may change this login's credentials."""
    if user.is_superadmin:
        raise ForbiddenError(PLATFORM_ADMIN)
    if platform:
        return
    if school_id is None:
        # Fail closed: a caller that does not say which school it acts for
        # gets nothing (an older service build, or a mistake).
        raise ForbiddenError("A school must be named to change a login.")
    if user.managed_by_school_id != school_id:
        raise ForbiddenError(NOT_YOURS)
    if await other_school_count(factory, user.id, school_id):
        raise ForbiddenError(SHARED_LOGIN)


__all__ = [
    "NOT_YOURS",
    "PLATFORM_ADMIN",
    "SHARED_LOGIN",
    "assert_may_change",
    "other_school_count",
    "parse_school",
]
