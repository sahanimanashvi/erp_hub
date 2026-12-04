"""Resolving a logged-in user to their own Staff record.

Self-service screens (apply for leave, "my staff record") need the Staff row
behind the token. Three ways it can be found, most reliable first:

1. ``staff.user_id`` — the explicit link set when the office created the login.
2. A matching email — records imported or seeded without the link still belong
   to that person, so the match is persisted and step 1 works from then on.
   Only for a caller signed in as an employee (``_STAFF_ROLES``): a parent or a
   pupil whose address is on a staff record (a family email typed there, a
   shared address) was linked to it, and /payroll/payslips/mine and /staff/me
   then served that employee's payslips and record.
3. Nothing at all, for a principal: the head of the school IS an employee, so a
   Staff record is provisioned for them rather than locking them out of every
   self-service screen. Only for principals — a teacher with no record has one
   pending in the office, and inventing an employee_no would collide with it.
"""

from __future__ import annotations

import uuid

from skolar_common.rbac import Principal, Role
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id
from app.models import Staff

# Employee number given to a self-provisioned principal. Fixed rather than
# sequential so re-running against the same school can't mint a second one.
PRINCIPAL_EMPLOYEE_NO = "EMP-PRINCIPAL"

# The roles that sign in as an employee, and so may be matched to a staff
# record by email. Never parent or student.
_STAFF_ROLES = frozenset({Role.PRINCIPAL, Role.TEACHER, Role.STAFF, Role.HR, Role.ACCOUNTANT})


async def _user_identity(db: AsyncSession, user_id: str) -> tuple[str | None, str | None]:
    """(email, full_name) for a user id — the users table is outside the ERP models."""
    row = (await db.execute(
        text("SELECT email, full_name FROM users WHERE id = :uid"), {"uid": str(user_id)}
    )).first()
    return (row[0], row[1]) if row else (None, None)


async def resolve_my_staff(
    db: AsyncSession, principal: Principal, *, provision: bool = False
) -> Staff | None:
    """The caller's own Staff record, or None when they aren't an employee.

    ``provision=True`` allows step 3 (creating the record for a principal). Pass
    it from routes that establish who the caller is; leave it off for read paths
    that merely report.
    """
    if principal.user_id is None:
        return None

    staff = (await db.execute(
        select(Staff).where(Staff.user_id == uuid.UUID(str(principal.user_id))).limit(1)
    )).scalar_one_or_none()
    if staff is not None:
        return staff
    if principal.role not in _STAFF_ROLES:
        return None

    email, full_name = await _user_identity(db, principal.user_id)
    if email:
        staff = (await db.execute(
            select(Staff).where(func.lower(Staff.email) == email.lower()).limit(1)
        )).scalar_one_or_none()
        if staff is not None:
            # Only claim an unlinked record. A staff member can have more than one
            # way in (their own address plus a shared demo login); stealing the
            # link would break whichever account is not signing in right now.
            if staff.user_id is None:
                staff.user_id = uuid.UUID(str(principal.user_id))
                await db.flush()
                # The flush expires updated_at (set by the database), and reading
                # an expired column lazily from async code raises MissingGreenlet.
                await db.refresh(staff)
            return staff

    if not provision or principal.role is not Role.PRINCIPAL:
        return None

    # Split "Green Valley Principal" into first/last; a single word is the whole
    # first name. Falls back to the role when the account has no name at all.
    parts = (full_name or "Principal").split()
    first, last = (parts[0], " ".join(parts[1:]) or None) if parts else ("Principal", None)
    staff = Staff(
        school_id=uuid.UUID(str(active_school_id(principal))),
        user_id=uuid.UUID(str(principal.user_id)),
        employee_no=PRINCIPAL_EMPLOYEE_NO,
        first_name=first,
        last_name=last,
        email=email,
        designation="Principal",
        status="active",
    )
    db.add(staff)
    await db.flush()
    await db.refresh(staff)
    return staff
