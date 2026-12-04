"""Membership routes: manage who belongs to a school and with what role."""

from __future__ import annotations

import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, EmailStr, Field
from skolar_common.exceptions import AppError, ConflictError, ForbiddenError, NotFoundError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Principal, Role
from skolar_common.security import readable_password
from sqlalchemy import text as sa_text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.authz import assert_school_admin
from app.api.deps import current_principal, get_tenant_db
from app.repositories import ActivityLogRepository, MembershipRepository, SchoolRepository
from app.schemas import MembershipCreate, MembershipOut, MessageOut, MyMembershipOut
from app.services.auth_client import AuthClient
from app.services.tenancy_service import MembershipService
from app.settings import get_settings

router = APIRouter(prefix="/api/tenancy", tags=["memberships"])


@router.get("/memberships/me", response_model=list[MyMembershipOut])
async def my_memberships(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[MyMembershipOut]:
    memberships = await MembershipRepository(db).list_for_user(principal.user_id)
    # A session made on one school's own address sees that school only: its
    # pages never learn which other schools the person belongs to.
    if principal.bound_school:
        memberships = [m for m in memberships if str(m.school_id) == principal.bound_school]
    schools = SchoolRepository(db)
    out: list[MyMembershipOut] = []
    for m in memberships:
        s = await schools.get(m.school_id)
        # A membership is only usable while its school is open for business.
        # Every portal filters its login on status === "active", so reporting
        # the tenant's state here is what turns Suspend from a directory label
        # into a sign-in block — the thing the confirm dialog promises.
        status_out = m.status
        if s is not None and s.status in ("suspended", "archived"):
            status_out = s.status
        out.append(MyMembershipOut(
            school_id=str(m.school_id),
            school_name=s.name if s else "",
            school_slug=s.slug if s else "",
            role=m.role, status=status_out,
            school_status=s.status if s else "unknown",
            modules=s.modules if s else None,
            institution_type=(s.institution_type or "school") if s else "school",
        ))
    return out


@router.post("/schools/{school_id}/memberships", response_model=MembershipOut,
             status_code=status.HTTP_201_CREATED)
async def add_member(
    school_id: str,
    body: MembershipCreate,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MembershipOut:
    assert_school_admin(principal, school_id)
    # A raw login id names someone this school may never have met: any login
    # on the platform could be pulled into the school, and a membership was
    # all "Log in as" asked for. Only the platform may add people by id, as on
    # the Members screen (invite_rbac_member below).
    if body.user_id and not principal.is_superadmin:
        raise ForbiddenError("Add people by email.")
    svc = MembershipService(
        MembershipRepository(db), SchoolRepository(db), AuthClient(get_settings())
    )
    m = await svc.add(school_id=school_id, data=body)
    return MembershipOut(id=str(m.id), user_id=str(m.user_id), school_id=str(m.school_id),
                         role=m.role, status=m.status)


@router.get("/schools/{school_id}/memberships", response_model=Page[MembershipOut])
async def list_members(
    school_id: str,
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[MembershipOut]:
    assert_school_admin(principal, school_id)
    members, total = await MembershipRepository(db).list_for_school_paginated(
        uuid.UUID(school_id), limit=pg.limit, offset=pg.offset
    )
    # Resolve the ids to people in ONE call. Without it every "who has access"
    # screen can only show a truncated uuid, which tells the reader nothing about
    # whose access they are about to revoke.
    users = await AuthClient(get_settings()).users_by_ids([str(m.user_id) for m in members])
    items = []
    for m in members:
        u = users.get(str(m.user_id), {})
        items.append(MembershipOut(
            id=str(m.id), user_id=str(m.user_id), school_id=str(m.school_id),
            role=m.role, status=m.status,
            email=u.get("email"), full_name=u.get("full_name"),
        ))
    return Page.create(items, total=total, params=pg)


@router.delete("/memberships/{membership_id}", response_model=MessageOut)
async def remove_member(
    membership_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MessageOut:
    repo = MembershipRepository(db)
    m = await repo.get(membership_id)
    if m is None:
        raise NotFoundError("Membership not found")
    assert_school_admin(principal, str(m.school_id))
    school_id, role, user_id = str(m.school_id), m.role, str(m.user_id)
    await repo.delete(m)
    # Revocations were the one membership change the audit trail never captured:
    # granting access was recorded, taking it away was not, so an investigation
    # could not tell who removed whom.
    await ActivityLogRepository(db).record(
        actor_user_id=principal.user_id, actor_email=principal.email,
        action="school.member_removed", target_type="membership",
        target_id=membership_id,
        detail={"school_id": school_id, "role": role, "user_id": user_id},
    )
    return MessageOut(message="Member removed")


# ---------------------------------------------------------------------------
# Members & Access (the principal's Members screen)
# ---------------------------------------------------------------------------
# The screen shipped with a list of invented people and four buttons that did
# nothing: Invite User, Bulk Invite, Resend Invite and Disable Access all changed
# React state and fired no request, so an invite was never created and a revoked
# member kept their login. These are the routes behind them.
#
# A "rich" member is the membership joined to the login it points at. Emails and
# names live in auth-service's ``users`` table in the same database, so they are
# read with one statement rather than N service calls; nothing but id, email,
# full name and active flag is taken.
#
# Statuses: ``invited`` (login provisioned, not yet an active member),
# ``active`` (can sign in to this school) and ``suspended`` (revoked). Only
# ``active`` passes ContextService.switch, which is what actually keeps a
# revoked member out of the school. ``inactive`` is a student the school marked
# inactive on the Students page (erp-service app/student_access.py): only marking
# them active there gives their sign-in back.

_INVITE_STATUSES = ("invited", "active", "suspended", "inactive")
_STUDENT_INACTIVE_MESSAGE = (
    "This student is marked inactive. Mark them active on the Students page to give their sign-in back."
)
#: The roles a school's Members screen gives (Principal BUG-041). A school
#: principal cannot hand out ``superadmin``, and a role the token switch cannot
#: read (``Role(...)``) would leave that person unable to sign in at all.
_MEMBER_ROLES = frozenset(r.value for r in Role if r is not Role.SUPERADMIN)


class RbacMemberCreate(BaseModel):
    email: EmailStr | None = None
    user_id: str | None = None
    full_name: str | None = Field(default=None, max_length=255)
    phone: str | None = Field(default=None, max_length=32)
    role: str = Field(default="staff", max_length=32)
    department: str | None = Field(default=None, max_length=128)
    designation: str | None = Field(default=None, max_length=128)
    status: str = Field(default="invited", max_length=32)
    send_invite: bool = True
    password: str | None = Field(default=None, min_length=6, max_length=128)


class RbacMemberUpdate(BaseModel):
    status: str | None = Field(default=None, max_length=32)
    role: str | None = Field(default=None, max_length=32)
    department: str | None = Field(default=None, max_length=128)
    designation: str | None = Field(default=None, max_length=128)


class RichMemberOut(BaseModel):
    id: str
    user_id: str
    school_id: str
    role: str
    status: str
    email: str | None = None
    full_name: str | None = None
    # No column of their own on ``memberships``; the screen reads them as blank
    # rather than inventing values.
    department: str | None = None
    designation: str | None = None
    invited_at: datetime | None = None
    joined_at: datetime | None = None
    # Only ever set on the response that issued it, never stored or re-read.
    temp_password: str | None = None


def _temp_password() -> str:
    """A readable temporary password, e.g. 'MapleTiger#4821'.

    It was one of ten words and four digits ('Maple@4821'), about 16 bits:
    a leaked hash or a patient guesser got it. Now about 31 bits from the OS
    random source (skolar_common.security.readable_password).
    """
    return readable_password()


async def _logins(db: AsyncSession, user_ids: list[uuid.UUID]) -> dict[str, dict]:
    if not user_ids:
        return {}
    rows = (await db.execute(
        sa_text("SELECT id, email, full_name FROM users WHERE id = ANY(:ids)"),
        {"ids": [str(u) for u in user_ids]},
    )).all()
    return {str(r.id): {"email": r.email, "full_name": r.full_name} for r in rows}


def _rich(m, login: dict | None, temp_password: str | None = None) -> RichMemberOut:
    return RichMemberOut(
        id=str(m.id), user_id=str(m.user_id), school_id=str(m.school_id),
        role=m.role, status=m.status,
        email=(login or {}).get("email"), full_name=(login or {}).get("full_name"),
        invited_at=m.created_at,
        joined_at=m.updated_at if m.status == "active" else None,
        temp_password=temp_password,
    )


@router.get("/schools/{school_id}/rbac/members", response_model=Page[RichMemberOut])
async def list_rbac_members(
    school_id: str,
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[RichMemberOut]:
    """Everyone who belongs to this school, with the login each membership points at."""
    assert_school_admin(principal, school_id)
    members, total = await MembershipRepository(db).list_for_school_paginated(
        uuid.UUID(school_id), limit=pg.limit, offset=pg.offset
    )
    logins = await _logins(db, [m.user_id for m in members])
    return Page.create([_rich(m, logins.get(str(m.user_id))) for m in members],
                       total=total, params=pg)


@router.post("/schools/{school_id}/rbac/members", response_model=RichMemberOut,
             status_code=status.HTTP_201_CREATED)
async def invite_rbac_member(
    school_id: str,
    body: RbacMemberCreate,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> RichMemberOut:
    """Invite someone into this school: provision (or reuse) their login, grant the
    role, and hand back the temporary password so the office can pass it on.

    Idempotent on the email: a second invite for an address that already belongs
    here is a conflict, not a duplicate membership.
    """
    assert_school_admin(principal, school_id)
    if not body.email and not body.user_id:
        raise AppError("An invite needs an email address.")
    if body.role not in _MEMBER_ROLES:
        raise AppError(f"Unknown role '{body.role}'.")
    member_status = body.status if body.status in _INVITE_STATUSES else "invited"
    temp_pw = body.password or _temp_password()
    auth = AuthClient(get_settings())
    created_login = False
    if body.user_id:
        # A raw login id names someone this school may never have met: any
        # account on the platform could be pulled into the school (and its
        # name and email read back). Only the platform may do that.
        if not principal.is_superadmin:
            raise ForbiddenError("Invite people by email.")
        user_id = body.user_id
    else:
        created = await auth.create_user(
            email=str(body.email), password=temp_pw, full_name=body.full_name,
            school_id=school_id,
        )
        user_id = created["id"]
        created_login = not created["existed"]
    repo = MembershipRepository(db)
    existing = await repo.get_for_user_school(
        user_id=uuid.UUID(user_id), school_id=uuid.UUID(school_id)
    )
    if existing is not None:
        raise ConflictError("That email is already a member of this school")
    m = await repo.create(
        user_id=uuid.UUID(user_id), school_id=uuid.UUID(school_id),
        role=body.role, status=member_status,
    )
    school = await SchoolRepository(db).get(school_id)
    # Only a login this invite created gets a password (and an email with it).
    # An existing login — someone else's account — joins with the password its
    # owner already uses; resetting it here handed this school that account.
    if created_login and body.send_invite:
        # Delivery is a no-op unless the deployment has an e-mail channel
        # configured — locally nothing leaves the machine.
        await auth.set_password(
            email=str(body.email), user_id=user_id, password=temp_pw, email_credentials=True,
            school_name=(school.name if school else None),
            school_slug=(school.slug if school else None), role=body.role,
            school_id=school_id,
        )
    await ActivityLogRepository(db).record(
        actor_user_id=principal.user_id, actor_email=None, action="school.member_invited",
        target_type="membership", target_id=str(m.id),
        detail={"email": str(body.email) if body.email else None, "role": body.role,
                "status": member_status, "created_login": created_login},
    )
    logins = await _logins(db, [m.user_id])
    return _rich(m, logins.get(str(m.user_id)), temp_password=temp_pw if created_login else None)


@router.patch("/memberships/{membership_id}", response_model=RichMemberOut)
async def update_membership(
    membership_id: str,
    body: RbacMemberUpdate,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> RichMemberOut:
    """Change a membership's status or role — this is what Disable Access does.

    Setting the status to anything but ``active`` revokes the membership: the
    context switch that mints a school-scoped token refuses it, so that person
    can no longer sign in to this school (their login itself, and any membership
    they hold elsewhere, are untouched).
    """
    repo = MembershipRepository(db)
    m = await repo.get(membership_id)
    if m is None:
        raise NotFoundError("Membership not found")
    assert_school_admin(principal, str(m.school_id))
    if body.status is not None:
        if body.status not in _INVITE_STATUSES:
            raise AppError(f"Unknown member status '{body.status}'.")
        if (
            body.status != "active"
            and str(m.user_id) == str(principal.user_id)
        ):
            # Without this a principal can lock themselves out of their own school.
            raise AppError("You cannot revoke your own access to this school.")
        if m.status == "inactive" and body.status == "active":
            # Reopening it here would let a student the Students page still shows as
            # inactive sign in again (XP-079).
            raise AppError(_STUDENT_INACTIVE_MESSAGE)
        m.status = body.status
    if body.role is not None and body.role != m.role:
        if body.role not in _MEMBER_ROLES:
            raise AppError(f"Unknown role '{body.role}'.")
        if str(m.user_id) == str(principal.user_id):
            # Like revoking it: a principal who demotes themselves loses this screen.
            raise AppError("You cannot change your own role in this school.")
        held = await repo.get_for_user_school(user_id=m.user_id, school_id=m.school_id, role=body.role)
        if held is not None and str(held.id) != str(m.id):
            # One membership per role per person (uq_user_school_role): a 500 before.
            raise ConflictError("This person already has that role in this school.")
        m.role = body.role
    await db.flush()
    # The UPDATE leaves updated_at expired (onupdate=now() runs in the database), and
    # _rich reads it for an active member: an unloaded attribute on an async session
    # raised, failing the save and rolling the role change back (Principal BUG-041).
    await db.refresh(m)
    await ActivityLogRepository(db).record(
        actor_user_id=principal.user_id, actor_email=None, action="school.member_updated",
        target_type="membership", target_id=str(m.id),
        detail={"status": m.status, "role": m.role},
    )
    logins = await _logins(db, [m.user_id])
    return _rich(m, logins.get(str(m.user_id)))


@router.post("/memberships/{membership_id}/reset-invite", response_model=RichMemberOut)
async def reset_invite(
    membership_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> RichMemberOut:
    """Re-issue a pending invitation: a fresh temporary password, sent again."""
    repo = MembershipRepository(db)
    m = await repo.get(membership_id)
    if m is None:
        raise NotFoundError("Membership not found")
    assert_school_admin(principal, str(m.school_id))
    logins = await _logins(db, [m.user_id])
    login = logins.get(str(m.user_id)) or {}
    email = login.get("email")
    if not email:
        raise NotFoundError("That member has no login to send an invitation to")
    temp_pw = _temp_password()
    school = await SchoolRepository(db).get(str(m.school_id))
    auth = AuthClient(get_settings())
    # auth-service refuses unless this school issued the login and no other
    # school uses it (app/login_owner.py there) — a membership alone is not
    # ownership: anyone's account can be invited into a school.
    await auth.set_password(
        email=email, user_id=str(m.user_id), password=temp_pw, email_credentials=True,
        school_name=(school.name if school else None),
        school_slug=(school.slug if school else None), role=m.role,
        school_id=None if principal.is_superadmin else str(m.school_id),
        platform=principal.is_superadmin,
    )
    if m.status == "suspended":
        m.status = "invited"
        await db.flush()
    await ActivityLogRepository(db).record(
        actor_user_id=principal.user_id, actor_email=None, action="school.invite_resent",
        target_type="membership", target_id=str(m.id), detail={"email": email},
    )
    return _rich(m, login, temp_password=temp_pw)


@router.get("/schools/{school_id}/rbac/audit")
async def school_access_log(
    school_id: str,
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[dict]:
    """Who invited, changed, re-invited or removed whom in this school, newest first.

    The Members screen's access log asked for this and got a 404, so it always read
    "no changes" however many there had been. The changes were recorded all along
    (activity_logs, ``school.member_*``); this reads them back for one school: a
    removal names its school in its detail, the rest point at a membership that
    still belongs to it.
    """
    assert_school_admin(principal, school_id)
    where = (
        "FROM activity_logs a LEFT JOIN memberships m ON m.id::text = a.target_id "
        "WHERE (a.action LIKE 'school.member%' OR a.action LIKE 'school.invite%') "
        "AND (a.detail->>'school_id' = :s OR m.school_id::text = :s)"
    )
    total = int((await db.execute(sa_text(f"SELECT count(*) {where}"), {"s": school_id})).scalar_one())
    rows = (await db.execute(sa_text(
        "SELECT a.id::text AS id, a.actor_user_id::text AS actor, a.action, a.target_type, a.target_id, a.detail, a.created_at, "
        "(SELECT am.role FROM memberships am WHERE am.user_id = a.actor_user_id AND am.school_id::text = :s LIMIT 1) AS actor_role "
        f"{where} ORDER BY a.created_at DESC LIMIT :l OFFSET :o"
    ), {"s": school_id, "l": pg.limit, "o": pg.offset})).all()
    items = [{"id": r.id, "actor_user_id": r.actor, "actor_role": r.actor_role, "action": r.action, "target_type": r.target_type,
              "target_id": r.target_id, "school_id": school_id, "platform_scope": False, "metadata": r.detail,
              "created_at": r.created_at.isoformat()} for r in rows]
    return Page.create(items, total=total, params=pg)
