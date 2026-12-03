"""tablet-service dependencies.

Two kinds of caller:

- **A person** (the principal, or the platform operator): the normal Skolar access
  token, school-scoped by RLS like every other service. Managing tablets needs
  SCHOOL_WRITE, which only the principal and the super admin hold.
- **A tablet**: its own random token from enrolment, sent as ``Authorization:
  Bearer <token>``. Only its sha256 is stored. Finding the tablet is the one read
  that has to cross schools (the token is all the tablet has), so it runs with
  RLS bypassed and returns nothing but the row's id and school; everything the
  tablet then reads or writes happens in a session scoped to that school.
"""

from __future__ import annotations

import hashlib
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from skolar_common.auth import build_auth
from skolar_common.database import tenant_session
from skolar_common.exceptions import ForbiddenError, UnauthorizedError
from skolar_common.rbac import Permission, Principal, Role
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import Tablet
from app.settings import get_settings

_settings = get_settings()

_auth = build_auth(secret=_settings.jwt_secret_key, algorithm=_settings.jwt_algorithm)
current_principal = _auth.current_principal
# The principal (and the super admin acting in a school) manage the school's tablets.
manage_tablets = _auth.require(Permission.SCHOOL_WRITE)

_session_factory: async_sessionmaker[AsyncSession] | None = None
_bearer = HTTPBearer(auto_error=False)


def configure(*, session_factory: async_sessionmaker[AsyncSession]) -> None:
    global _session_factory
    _session_factory = session_factory


def factory() -> async_sessionmaker[AsyncSession]:
    assert _session_factory is not None, "deps.configure() was not called"
    return _session_factory


def sha256(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


async def get_tenant_db(
    principal: Principal = Depends(manage_tablets),
) -> AsyncIterator[AsyncSession]:
    if principal.school_id is None:
        raise ForbiddenError("Select a school before managing its tablets")
    async with tenant_session(
        factory(), school_id=principal.school_id, user_id=principal.user_id
    ) as session:
        yield session


async def current_parent(principal: Principal = Depends(current_principal)) -> Principal:
    if principal.role != Role.PARENT or principal.school_id is None or principal.user_id is None:
        raise ForbiddenError("Only a parent can do this")
    return principal


async def get_parent_db(
    principal: Principal = Depends(current_parent),
) -> AsyncIterator[AsyncSession]:
    async with tenant_session(
        factory(), school_id=principal.school_id, user_id=principal.user_id
    ) as session:
        yield session


# A parent's own children in this school: the same join erp-service uses for every
# /guardians/me/children/{id}/... route. Callers run it in the parent's school session.
MY_CHILDREN_SQL = (
    "SELECT st.id, st.first_name, st.last_name FROM students st "
    "JOIN student_guardians sg ON sg.student_id = st.id "
    "JOIN guardians g ON g.id = sg.guardian_id "
    "WHERE g.user_id = :u"
)


@dataclass(frozen=True, slots=True)
class TabletCaller:
    id: uuid.UUID
    school_id: uuid.UUID
    session: AsyncSession


async def current_tablet(
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> AsyncIterator[TabletCaller]:
    if creds is None or not creds.credentials:
        raise UnauthorizedError("Missing tablet token")
    async with tenant_session(factory(), bypass_rls=True) as s:
        row = (
            await s.execute(
                select(Tablet.id, Tablet.school_id).where(
                    Tablet.token_hash == sha256(creds.credentials), Tablet.revoked_at.is_(None)
                )
            )
        ).first()
    if row is None:
        raise UnauthorizedError("This tablet is not connected to a school")
    async with tenant_session(factory(), school_id=str(row.school_id)) as session:
        yield TabletCaller(id=row.id, school_id=row.school_id, session=session)
