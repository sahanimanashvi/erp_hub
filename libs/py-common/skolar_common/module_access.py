"""Office modules: what a staff member's Designation grant lets them do on the server.

Employee -> Designation lets the principal tick modules for a designation, or for
one employee. The staff portal reads those ticks to decide its own menu, but it
only has pages for the teaching modules (Timetable, Attendance, Homework, Exams,
...). The office modules - Fees, Admission, Transport, Employee and the rest -
exist only in the principal portal, and the server decided access by role alone,
so ticking one for a teacher changed nothing anywhere.

This module closes that gap on the server:

* ``resolve_grants`` is the same rule the portals use (packages/shared-api
  privileges.ts ``resolveAccess``): a per-employee override first, else the
  employee's designation, else nothing. Keep the two in step.
* ``OFFICE_MODULES`` are the modules with no staff-portal page. Granting one adds
  ``MODULE_PERMISSIONS[module]`` to the staff member's school token, and the
  principal portal opens for them with just those modules in its menu.
* The teaching modules add nothing: their pages already exist in the staff
  portal, and the default Teacher grant ticks them, so tying principal-level
  permissions to them would hand every teacher the whole school's records.

Only an explicit grant adds anything. A school that never saved its designation
list, or an employee no designation matches, gets their role's permissions and
no more - the staff portal treats that case as "unrestricted" for its own menu,
which must never turn into school-wide office access.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from skolar_common.rbac import Permission, Role

__all__ = [
    "OFFICE_MODULES",
    "MODULE_PERMISSIONS",
    "OFFICE_ROLES",
    "ResolvedGrants",
    "normalize_designation",
    "designation_matches",
    "resolve_grants",
    "office_modules",
    "office_permissions",
    "load_grants",
]

# The roles whose token can carry office permissions: the school's employees.
# Never a principal (who has them all already), a student, a parent or a tutor.
OFFICE_ROLES: frozenset[Role] = frozenset({Role.TEACHER, Role.STAFF, Role.ACCOUNTANT, Role.HR})

P = Permission

# What each office module needs on the server, read from the routes its
# principal-portal pages call (fee screens need FEE_MANAGE even to list, finance
# records are fin-* and so FEE_MANAGE, every record-store and settings write is
# ERP_MANAGE). ERP_MANAGE is the one permission most of the school's set-up
# writes sit behind, so a module that needs it also opens the other ERP_MANAGE
# writes; the documents that decide who gets what (Designation) and the payment
# gateway's keys stay the principal's role's, not ERP_MANAGE's (erp setup.py).
#
# Members & Access is not here: every route behind it checks for the principal
# role itself, and opening it would let an employee hand out logins and roles.
MODULE_PERMISSIONS: dict[str, frozenset[Permission]] = {
    "employee": frozenset({P.STAFF_READ, P.STAFF_WRITE, P.HR_READ, P.ERP_MANAGE}),
    "admission": frozenset({P.STUDENT_READ, P.STUDENT_WRITE, P.FEE_READ, P.FEE_MANAGE,
                            P.ERP_MANAGE}),
    "fees": frozenset({P.FEE_READ, P.FEE_MANAGE, P.FEE_PAY, P.STUDENT_READ, P.ERP_MANAGE}),
    "payments": frozenset({P.FEE_READ, P.FEE_MANAGE, P.FEE_PAY, P.ERP_MANAGE}),
    "transport": frozenset({P.ERP_MANAGE, P.STUDENT_READ, P.STAFF_READ}),
    "discipline": frozenset({P.STUDENT_READ, P.STUDENT_WRITE}),
    "health": frozenset({P.STUDENT_READ, P.STUDENT_WRITE}),
    "operations": frozenset({P.ERP_MANAGE, P.STUDENT_READ, P.STUDENT_WRITE, P.STAFF_READ,
                             P.LIBRARY_READ, P.LIBRARY_MANAGE}),
    "configuration": frozenset({P.ERP_MANAGE}),
}
OFFICE_MODULES: frozenset[str] = frozenset(MODULE_PERMISSIONS)

# The settings documents the Designation page saves (erp school_settings).
_DESIGNATIONS_KEY = "designation_privileges"
_OVERRIDES_KEY = "employee_privileges"


@dataclass(frozen=True)
class ResolvedGrants:
    """The grant in force for one employee.

    ``grants`` is the list of ticked ids ("fees", "transport::Transport Setup"),
    or None when an Admin designation means everything. ``source`` says where it
    came from; "none" means nothing was configured for this person.
    """

    grants: tuple[str, ...] | None
    source: str  # "override" | "designation" | "admin-designation" | "none"


_DASHED_SUFFIX = re.compile(r"\s[—–-]\s")


def normalize_designation(label: str | None) -> str:
    """Same folding as privileges.ts: drop a " - Department" suffix, lower-case."""
    head = _DASHED_SUFFIX.split(label or "", maxsplit=1)[0]
    return " ".join(head.lower().split())


def designation_matches(grant_name: str, labels: list[str | None]) -> bool:
    target = normalize_designation(grant_name)
    return bool(target) and any(normalize_designation(lbl) == target for lbl in labels)


def resolve_grants(
    *,
    staff_id: str | None,
    designation: str | None,
    role: str | None,
    designations: list[dict] | None,
    overrides: list[dict] | None,
) -> ResolvedGrants:
    """The grant for one employee, most specific first (mirrors resolveAccess)."""
    if staff_id:
        for o in overrides or []:
            if isinstance(o, dict) and str(o.get("id")) == str(staff_id):
                return ResolvedGrants(tuple(str(g) for g in o.get("granted") or []), "override")
    # The designation label first, the role label only when no entry names the
    # designation (sheet round 11, DES-1): matched together, a Librarian whose
    # role is "Teacher" got whichever of the two came first in the list.
    for label in (designation, role):
        for d in designations or []:
            if not isinstance(d, dict):
                continue
            if designation_matches(str(d.get("name") or ""), [label]):
                if d.get("type") == "Admin":
                    return ResolvedGrants(None, "admin-designation")
                return ResolvedGrants(tuple(str(g) for g in d.get("granted") or []), "designation")
    return ResolvedGrants((), "none")


def office_modules(resolved: ResolvedGrants) -> frozenset[str]:
    """The office modules this grant opens. An id counts for its module whether
    it is the bare key ("members") or one of its children ("fees::Fees")."""
    if resolved.grants is None:
        return OFFICE_MODULES
    return frozenset(g.split("::", 1)[0] for g in resolved.grants) & OFFICE_MODULES


def office_permissions(resolved: ResolvedGrants) -> frozenset[Permission]:
    out: set[Permission] = set()
    for module in office_modules(resolved):
        out |= MODULE_PERMISSIONS[module]
    return frozenset(out)


def _value_list(value: object, key: str) -> list[dict]:
    items = value.get(key) if isinstance(value, dict) else None
    return [x for x in items if isinstance(x, dict)] if isinstance(items, list) else []


async def load_grants(
    db: AsyncSession, *, school_id: str, user_id: str, email: str | None = None,
) -> ResolvedGrants:
    """The grant in force for this login at this school.

    ``db`` must be able to read the school's ``staff`` and ``school_settings``
    rows (an RLS session scoped to ``school_id``). The staff record is found the
    way erp-service's self_link does: by its linked login, else by email.
    """
    try:
        uid = str(uuid.UUID(str(user_id)))
        sid = str(uuid.UUID(str(school_id)))
    except ValueError:
        return ResolvedGrants((), "none")
    row = (await db.execute(
        text(
            "SELECT id::text AS id, designation, profile->>'role' AS role FROM staff "
            "WHERE school_id = CAST(:sch AS uuid) AND user_id = CAST(:uid AS uuid) LIMIT 1"
        ),
        {"sch": sid, "uid": uid},
    )).mappings().first()
    if row is None and email:
        row = (await db.execute(
            text(
                "SELECT id::text AS id, designation, profile->>'role' AS role FROM staff "
                "WHERE school_id = CAST(:sch AS uuid) AND lower(email) = lower(:e) LIMIT 1"
            ),
            {"sch": sid, "e": email},
        )).mappings().first()
    if row is None:
        return ResolvedGrants((), "none")
    docs = {
        r["key"]: r["value"]
        for r in (await db.execute(
            text(
                "SELECT key, value FROM school_settings "
                "WHERE school_id = CAST(:sch AS uuid) AND key IN (:d, :o)"
            ),
            {"sch": sid, "d": _DESIGNATIONS_KEY, "o": _OVERRIDES_KEY},
        )).mappings()
    }
    return resolve_grants(
        staff_id=row["id"],
        designation=row["designation"],
        role=row["role"],
        designations=_value_list(docs.get(_DESIGNATIONS_KEY), "designations"),
        overrides=_value_list(docs.get(_OVERRIDES_KEY), "employees"),
    )
