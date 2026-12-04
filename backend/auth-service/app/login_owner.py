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

A school issues its principal's and its staff's logins too, so "this school
issued it" alone let a screen for ONE kind of login reach every other kind. The
office's Student and Parent Logins typed the principal's email, was handed the
principal's login ("existed"), linked it to a pupil and then reset its
password. So a caller may also say which roles the login is allowed to hold
(``assert_roles_within``): a family's screens allow student and parent only, an
employee's email edit allows staff roles only (HR editing the principal's staff
record moved the principal's login to an address HR held), and anything
holding another role, in any school, or a platform admin, is refused.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable

from skolar_common.database import tenant_session
from skolar_common.exceptions import AppError, ForbiddenError, ValidationError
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

# The roles a pupil's or a family's login may hold: all Student Logins and
# Parent Logins ever issue.
FAMILY_ROLES: tuple[str, ...] = ("student", "parent")
NOT_FAMILY = (
    "This email already signs in to a school as staff, so it can't also be used "
    "as a student or parent login. Use a different email address."
)
NOT_FAMILY_RESET = (
    "This login is also used by school staff, so its password can't be reset "
    "from Student or Parent Logins. Ask the person to use 'Forgot password' on "
    "the sign-in page."
)
OTHER_ROLE = (
    "This login is also used for another role (such as principal or parent), so "
    "its sign-in email can't be changed from here."
)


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


async def roles_outside(
    factory: async_sessionmaker[AsyncSession], user_id: uuid.UUID, allowed: Iterable[str]
) -> int:
    """Memberships this login holds, in ANY school and any status, whose role is
    not one of ``allowed``.

    Platform-level session, as ``other_school_count``: a suspended principal
    membership, or one at another school, still makes the login a principal's.
    """
    async with tenant_session(factory, bypass_rls=True) as s:
        n = await s.scalar(
            text(
                "SELECT count(*) FROM memberships "
                "WHERE user_id = :u AND role <> ALL(CAST(:roles AS text[]))"
            ),
            {"u": str(user_id), "roles": list(allowed)},
        )
    return int(n or 0)


async def assert_roles_within(
    factory: async_sessionmaker[AsyncSession],
    user: User,
    allowed: Iterable[str],
    *,
    error: type[AppError],
    message: str,
) -> None:
    """Raise ``error(message)`` unless this login holds only ``allowed`` roles.

    A platform admin is never within any school's roles.
    """
    if user.is_superadmin or await roles_outside(factory, user.id, allowed):
        raise error(message)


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
    "FAMILY_ROLES",
    "NOT_FAMILY",
    "NOT_FAMILY_RESET",
    "NOT_YOURS",
    "OTHER_ROLE",
    "PLATFORM_ADMIN",
    "SHARED_LOGIN",
    "assert_may_change",
    "assert_roles_within",
    "other_school_count",
    "parse_school",
    "roles_outside",
]
