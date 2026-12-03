"""Tying a new session to the address it was made on (skolar_common.sites).

Sign-in, a token refresh and an OAuth sign-in all end here once the password (or
provider) has checked out. On a school's own address the session is tied to that
school, and only someone who belongs to it may sign in there. The administrators'
address takes platform administrators only, and they sign in nowhere else.

Membership of ANY status ties the session: someone whose access is suspended, or
whose school is, still belongs here, and the school switch then refuses them with
the reason (tenancy context/switch), rather than this saying "not part of".
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from skolar_common import sites
from skolar_common.database import enter_platform_scope
from skolar_common.sites import Site, WrongSiteError
from sqlalchemy import text


@dataclass(frozen=True, slots=True)
class SchoolAtAddress:
    id: str
    name: str
    member: bool


#: (slug, user id) -> the school with that address and whether the user belongs.
Lookup = Callable[[str, str], Awaitable[SchoolAtAddress | None]]


def db_lookup(session) -> Lookup:
    """The real lookup. Cross-school by design: there is no school context yet."""

    async def lookup(slug: str, user_id: str) -> SchoolAtAddress | None:
        await enter_platform_scope(session)
        row = (await session.execute(
            text("SELECT id, name FROM schools WHERE lower(slug) = lower(:slug) LIMIT 1"),
            {"slug": slug},
        )).first()
        if row is None:
            return None
        member = (await session.execute(
            text("SELECT 1 FROM memberships WHERE school_id = :sid "
                 "AND user_id = CAST(:uid AS uuid) LIMIT 1"),
            {"sid": row[0], "uid": user_id},
        )).first() is not None
        return SchoolAtAddress(id=str(row[0]), name=row[1], member=member)

    return lookup


async def binding_for(user, site: Site, lookup: Lookup) -> dict | None:
    """The claims that tie a new session to ``site``, or None when none do.

    Raises WrongSiteError when this account may not sign in on this address.
    """
    admins_here = f"Platform administrators sign in at {sites.admin_origin()}."
    if site.kind == "other":
        return None
    if site.kind == "admin":
        if not user.is_superadmin:
            raise WrongSiteError(
                "This address is for the platform's administrators. "
                "Sign in at your school's own address."
            )
        return None
    if site.kind == "platform":
        if user.is_superadmin:
            raise WrongSiteError(admins_here)
        return None
    if user.is_superadmin:
        raise WrongSiteError(admins_here)
    school = await lookup(site.slug or "", str(user.id))
    if school is None:
        raise WrongSiteError("No school uses this address. Check the address your school gave you.")
    if not school.member:
        raise WrongSiteError(
            f"This account is not part of {school.name}. Sign in at your own school's address."
        )
    return {"bnd": school.id, "site": site.slug}


__all__ = ["Lookup", "SchoolAtAddress", "binding_for", "db_lookup"]
