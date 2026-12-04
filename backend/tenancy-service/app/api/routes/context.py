"""Context switch: exchange an identity token for a school-scoped access token.

The caller presents their identity access token and the school they want to act
in. We verify an active membership, then mint a new access token carrying
``sch`` + ``role`` + ``perms`` claims. The refresh token (held by auth-service)
is unchanged — switching schools never requires re-login.

Also here: "Log in as" (``/impersonate``), the principal opening a staff
member's portal — see ``ContextService.impersonate`` for its rules.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends
from skolar_common.exceptions import AppError, ForbiddenError, NotFoundError, UnauthorizedError
from skolar_common.module_access import load_grants, office_permissions
from skolar_common.rbac import Permission, Principal, Role
from skolar_common.sites import tie_of
from sqlalchemy import text as sa_text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import current_principal, get_tenant_db, platform_session, school_session
from app.repositories import ActivityLogRepository, MembershipRepository, SchoolRepository
from app.schemas import (
    ContextSwitchRequest,
    ImpersonatedUserOut,
    ImpersonateRequest,
    ImpersonationOut,
    MyMembershipOut,
    ScopedTokenOut,
)
from app.services.tenancy_service import (
    IMPERSONABLE_ROLES,
    IMPERSONATION_MINUTES,
    STUDENT_ROLES,
    ContextService,
)
from app.settings import get_settings

router = APIRouter(prefix="/api/tenancy/context", tags=["context"])


def _office_loader(school_id: str | None, user_id: str, email: str | None):
    """What this employee's Designation grant adds to their token (module_access).

    Called by the service only after the membership has been confirmed, and only
    for an employee role, so the school session it opens is one they belong to.
    """
    async def load(_role: Role) -> frozenset[Permission]:
        if not school_id:
            return frozenset()
        async with school_session(str(school_id), user_id) as db:
            grants = await load_grants(db, school_id=str(school_id), user_id=user_id, email=email)
        return office_permissions(grants)
    return load


@router.post("/switch", response_model=ScopedTokenOut)
async def switch_context(
    body: ContextSwitchRequest,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ScopedTokenOut:
    # The login is read again here rather than believed from the token. A token
    # says what was true when it was issued, and this switch minted new tokens
    # from old ones: a login switched off since, or a super admin who has lost
    # the role (the super-admin branch below checks nothing else), went on
    # getting tokens for as long as they kept switching.
    login = await _login_of(db, principal.user_id)
    if login is None or not login.get("is_active"):
        raise UnauthorizedError("This account has been deactivated. Please sign in again.")
    if principal.is_superadmin and not login.get("is_superadmin"):
        raise UnauthorizedError(
            "This account is no longer a platform administrator. Please sign in again."
        )
    svc = ContextService(MembershipRepository(db), get_settings())
    token, role, expires_in = await svc.switch(
        user_id=principal.user_id, school_id=body.school_id,
        is_superadmin=principal.is_superadmin, role=body.role,
        email=principal.email, schools=SchoolRepository(db),
        impersonator=principal.impersonator,
        office=_office_loader(body.school_id, principal.user_id, principal.email),
        tie=tie_of(principal),
        # The new token ends when the presented one does (ContextService.switch).
        not_after=principal.expires_at,
    )
    # The super admin entering a school, or anyone switching inside a borrowed
    # session, acts in that school with nobody there having let them in: each
    # entry goes on the platform's activity log (Super Admin > Activity), so a
    # school can be told who from the platform was in its records and when.
    if principal.is_superadmin or principal.impersonator:
        await ActivityLogRepository(db).record(
            actor_user_id=principal.impersonator or principal.user_id,
            actor_email=principal.email,
            action="platform.school_entered",
            target_type="school", target_id=str(body.school_id),
            detail={"school_id": str(body.school_id), "role": role,
                    "as_user_id": str(principal.user_id) if principal.impersonator else None},
        )
    return ScopedTokenOut(access_token=token, expires_in=expires_in,
                          school_id=body.school_id, role=role)


async def _login_of(db: AsyncSession, user_id: str) -> dict | None:
    """The login row for a user id, or None (also for a value that is not a uuid)."""
    try:
        uid = str(uuid.UUID(str(user_id)))
    except ValueError:
        return None
    row = (await db.execute(
        sa_text(
            "SELECT id::text AS id, email, full_name, is_active, is_verified, is_superadmin, "
            "auth_provider, managed_by_school_id::text AS managed_by_school_id "
            "FROM users WHERE id = CAST(:id AS uuid)"
        ),
        {"id": uid},
    )).mappings().first()
    return dict(row) if row else None


def _other_schools(user_id: str, school_id: str | None):
    """How many memberships the login holds outside this school, in any status:
    the question auth-service's login_owner.other_school_count answers. Read in
    a platform session, since memberships are row-level secured per school and
    the question is precisely about the OTHER schools."""
    async def count() -> int:
        async with platform_session() as s:
            n = await s.scalar(
                sa_text(
                    "SELECT count(*) FROM memberships "
                    "WHERE user_id = CAST(:u AS uuid) AND school_id <> CAST(:s AS uuid)"
                ),
                {"u": str(user_id), "s": str(school_id)},
            )
        return int(n or 0)
    return count


async def _login_for_student(
    db: AsyncSession, student_id: str, school_id: str | None,
) -> tuple[str, str | None]:
    """The login behind a student record of this school, as _login_for_staff does
    for staff: its linked login, else the login with its login email or email."""
    try:
        sid = str(uuid.UUID(str(student_id)))
    except ValueError as exc:
        raise NotFoundError("No such student") from exc
    row = (await db.execute(
        sa_text(
            "SELECT user_id::text AS user_id, profile->>'loginEmail' AS login_email, "
            "profile->>'email' AS email, status, "
            "trim(first_name || ' ' || coalesce(last_name, '')) AS name "
            "FROM students WHERE id = CAST(:id AS uuid) AND school_id = CAST(:sch AS uuid)"
        ),
        {"id": sid, "sch": str(school_id)},
    )).mappings().first()
    if row is None:
        raise NotFoundError("No such student at your school")
    if row["status"] != "active":
        raise ForbiddenError(f"{row['name']} is not an active student.")
    if row["user_id"]:
        return row["user_id"], None
    for email in (row["login_email"], row["email"]):
        if not email:
            continue
        found = (await db.execute(
            sa_text("SELECT id::text FROM users WHERE lower(email) = lower(:e) LIMIT 1"),
            {"e": email},
        )).scalar()
        if found:
            return found, sid
    raise NotFoundError(
        f"{row['name']} has no login yet. Use Create login in the row's ⋮ menu, "
        "then log in as them."
    )


async def _login_for_staff(
    db: AsyncSession, staff_id: str, school_id: str | None,
) -> tuple[str, str | None]:
    """The login behind a staff record of this school: (user_id, linked_now_from).

    A staff record is linked to its login (staff.user_id) only when the teacher
    first signs in, so most records a principal sees are not linked yet even when
    the login exists. Same rule as the teacher portal's own first sign-in
    (erp-service self_link): an unlinked record is matched to the login with its
    login email, or failing that its own email. Returns the staff row's email
    used, so the caller links the record once the opening is allowed.
    """
    try:
        sid = str(uuid.UUID(str(staff_id)))
    except ValueError as exc:
        raise NotFoundError("No such staff member") from exc
    row = (await db.execute(
        sa_text(
            "SELECT user_id::text AS user_id, email, profile->>'loginEmail' AS login_email, "
            "status, "
            "trim(first_name || ' ' || coalesce(last_name, '')) AS name "
            "FROM staff WHERE id = CAST(:id AS uuid) AND school_id = CAST(:sch AS uuid)"
        ),
        {"id": sid, "sch": str(school_id)},
    )).mappings().first()
    if row is None:
        raise NotFoundError("No such staff member at your school")
    if row["status"] != "active":
        raise ForbiddenError(f"{row['name']} is inactive. Mark them active first.")
    if row["user_id"]:
        return row["user_id"], None
    for email in (row["login_email"], row["email"]):
        if not email:
            continue
        found = (await db.execute(
            sa_text("SELECT id::text FROM users WHERE lower(email) = lower(:e) LIMIT 1"),
            {"e": email},
        )).scalar()
        if found:
            return found, sid
    raise NotFoundError(
        f"{row['name']} has no login yet. Create one with Generate new password under "
        "Login details (the key icon), then log in as them."
    )


@router.post("/impersonate", response_model=ImpersonationOut)
async def impersonate(
    body: ImpersonateRequest,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ImpersonationOut:
    """"Log in as": a 30-minute staff-portal session for one of this school's staff.

    Principal of the token's school only. The opening is written to the school's
    access log (Members → access log reads ``school.member_*``) in the same
    transaction that returns the token, so there is no session without its record.
    """
    link_staff: str | None = None
    link_student: str | None = None
    allowed = IMPERSONABLE_ROLES
    if (body.staff_id or body.student_id) and not principal.school_id:
        raise ForbiddenError("Open your school first")
    if body.staff_id:
        target_id, link_staff = await _login_for_staff(db, body.staff_id, principal.school_id)
    elif body.student_id:
        allowed = STUDENT_ROLES
        target_id, link_student = await _login_for_student(db, body.student_id, principal.school_id)
    elif body.user_id:
        target_id = body.user_id
    else:
        raise AppError("Say whose portal to open.")
    target = await _login_of(db, target_id)
    schools = SchoolRepository(db)
    svc = ContextService(MembershipRepository(db), get_settings())
    token, membership, expires_in = await svc.impersonate(
        actor_user_id=principal.user_id, actor_role=principal.role, actor_email=principal.email,
        school_id=principal.school_id, target_user_id=target_id, target_user=target,
        schools=schools, allowed_roles=allowed,
        office=_office_loader(
            principal.school_id, str(target_id), target.get("email") if target else None,
        ),
        tie=tie_of(principal),
        other_schools=_other_schools(str(target_id), principal.school_id),
    )
    assert target is not None  # impersonate() refuses a missing login
    if link_student:
        await db.execute(
            sa_text(
                "UPDATE students SET user_id = CAST(:u AS uuid) "
                "WHERE id = CAST(:id AS uuid) AND user_id IS NULL"
            ),
            {"u": target_id, "id": link_student},
        )
    if link_staff:
        # Allowed, so the record and its login are the same person: keep the
        # link, as the teacher's own first sign-in would. Only an unlinked
        # record is claimed, never one already pointing at another login.
        await db.execute(
            sa_text(
                "UPDATE staff SET user_id = CAST(:u AS uuid) "
                "WHERE id = CAST(:id AS uuid) AND user_id IS NULL"
            ),
            {"u": target_id, "id": link_staff},
        )
    school = await schools.get(principal.school_id)
    await ActivityLogRepository(db).record(
        actor_user_id=principal.user_id, actor_email=principal.email,
        action="school.member_impersonated",
        target_type="membership", target_id=str(membership.id),
        detail={"email": target.get("email"), "role": membership.role,
                "school_id": str(principal.school_id), "minutes": IMPERSONATION_MINUTES},
    )
    return ImpersonationOut(
        access_token=token,
        expires_in=expires_in,
        user=ImpersonatedUserOut(
            id=str(target["id"]), email=target.get("email"), full_name=target.get("full_name"),
            is_active=bool(target.get("is_active")), is_verified=bool(target.get("is_verified")),
            is_superadmin=False, auth_provider=target.get("auth_provider") or "local",
        ),
        school=MyMembershipOut(
            school_id=str(membership.school_id),
            school_name=school.name if school else "",
            school_slug=school.slug if school else "",
            role=membership.role, status=membership.status,
            school_status=school.status if school else "active",
            modules=getattr(school, "modules", None) if school else None,
            institution_type=(
                (getattr(school, "institution_type", None) or "school") if school else "school"
            ),
        ),
        impersonator_email=principal.email,
    )
