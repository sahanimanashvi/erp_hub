"""School routes. Creating/listing/lifecycle are platform (superadmin) operations;
a school admin may edit their own school. Super-admin can also provision a school's
administrator login and everything is written to the platform activity log.
"""

from __future__ import annotations

import os
import uuid

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, EmailStr, Field
from skolar_common import sites
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError, ValidationError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Principal, Role
from skolar_common.security import readable_password
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, NoInspectionAvailable
from sqlalchemy.ext.asyncio import AsyncSession

from app import school_profile
from app.api.authz import assert_school_admin, assert_school_member
from app.api.deps import current_principal, get_public_db, get_tenant_db, require_roles
from app.models import School
from app.repositories import ActivityLogRepository, MembershipRepository, SchoolRepository
from app.schemas import (
    MembershipOut,
    SchoolAdminCreate,
    SchoolAdminProvisioned,
    SchoolCreate,
    SchoolOut,
    SchoolProfileSeed,
    SchoolUpdate,
)
from app.services.auth_client import AuthClient
from app.services.tenancy_service import SchoolService
from app.settings import get_settings

router = APIRouter(prefix="/api/tenancy/schools", tags=["schools"])

_superadmin = require_roles(Role.SUPERADMIN)


def _loaded(s: School, attr: str):
    """An attribute only if it is already in memory. ``created_at`` is a server
    default, so right after an INSERT it is unloaded, and reading it from an
    async session would try a lazy load and fail."""
    try:
        state = sa_inspect(s)
    except NoInspectionAvailable:  # a test double
        return getattr(s, attr, None)
    return None if attr in state.unloaded else getattr(s, attr, None)


def _out(s: School, *, owner_email: str | None = None, owner_name: str | None = None,
         members: int | None = None) -> SchoolOut:
    return SchoolOut(
        id=str(s.id), name=s.name, slug=s.slug, status=s.status, plan=s.plan,
        phone=s.phone, city=s.city, address=s.address, institution_type=s.institution_type or "school",
        board=_loaded(s, "board"), created_at=_loaded(s, "created_at"),
        owner_email=owner_email, owner_name=owner_name, members=members,
        modules=getattr(s, "modules", None),
    )


async def _enrich(db, schools: list[School]) -> list[SchoolOut]:
    """Attach each tenant's owning principal and member count.

    Both are derived from memberships in two queries plus one batch lookup, not
    per row — the directory previously read them from a per-browser
    localStorage blob, so a tenant created in another browser showed "—" for
    facts the platform already held.
    """
    if not schools:
        return []
    ids = [s.id for s in schools]
    mrepo = MembershipRepository(db)
    owners = await mrepo.owners_by_school(ids)
    counts = await mrepo.counts_by_school(ids)
    users = await AuthClient(get_settings()).users_by_ids([str(u) for u in owners.values()])
    out: list[SchoolOut] = []
    for s in schools:
        owner_id = owners.get(str(s.id))
        u = users.get(str(owner_id), {}) if owner_id else {}
        out.append(_out(
            s,
            owner_email=u.get("email"),
            owner_name=u.get("full_name"),
            members=counts.get(str(s.id), 0),
        ))
    return out


async def _log(db, principal: Principal, action, target_id, detail=None,
               target_type: str = "school") -> None:
    """Record one administrative action against the person who performed it.

    ``actor_email`` was hardcoded to None, so every row in the platform audit
    trail read "system" and the Security page reported 0 distinct actors — on a
    console whose whole job is cross-tenant power. The email rides on the access
    token, so there is nothing to look up.
    """
    await ActivityLogRepository(db).record(
        actor_user_id=principal.user_id, actor_email=principal.email, action=action,
        target_type=target_type, target_id=target_id, detail=detail,
    )


@router.post("", response_model=SchoolOut, status_code=status.HTTP_201_CREATED)
async def create_school(
    body: SchoolCreate,
    principal: Principal = Depends(_superadmin),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SchoolOut:
    svc = SchoolService(SchoolRepository(db), MembershipRepository(db))
    school, _ = await svc.create(body)
    await _log(db, principal, "school.created", str(school.id),
               {"name": school.name, "plan": school.plan, "status": school.status})
    return _out(school)


@router.get("", response_model=Page[SchoolOut], dependencies=[Depends(_superadmin)])
async def list_schools(
    pg: PaginationParams = Depends(),
    include_archived: bool = True,
    status_filter: str | None = None,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[SchoolOut]:
    """The tenant directory.

    ``include_archived=false`` is what a caller means by "schools on the
    platform": archived tenants are soft-deleted, and counting them is what made
    the dashboard and the directory disagree about how many schools exist.
    """
    schools, total = await SchoolRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset,
        include_archived=include_archived, status=status_filter,
    )
    return Page.create(await _enrich(db, schools), total=total, params=pg)


class PublicSchoolOut(BaseModel):
    """Minimal, non-sensitive school metadata for the pre-login screen — resolved
    from the subdomain slug so a school subdomain can brand + scope its login."""

    name: str
    slug: str
    status: str


@router.get("/by-slug/{slug}", response_model=PublicSchoolOut)
async def get_school_by_slug(
    slug: str,
    db: AsyncSession = Depends(get_public_db, scope="function"),
) -> PublicSchoolOut:
    """Public: resolve a school by its subdomain slug (e.g. ``green-valley``).
    Used by every portal's login screen to show which school you're signing in to.
    """
    school = await SchoolRepository(db).get_by_slug(slug.lower())
    if school is None:
        raise NotFoundError("No school found for that subdomain")
    return PublicSchoolOut(name=school.name, slug=school.slug, status=school.status)


class AdminEmailCheck(BaseModel):
    email: EmailStr


class AdminEmailStatus(BaseModel):
    email: str
    exists: bool
    full_name: str | None = None
    schools: list[str] = Field(default_factory=list)


@router.get("/admins/check-email", response_model=AdminEmailStatus,
            dependencies=[Depends(_superadmin)])
async def check_admin_email(
    email: EmailStr,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> AdminEmailStatus:
    """Does a login already exist for this address, and where does it hold roles?

    Onboarding a tenant against an address that already belongs to a principal,
    teacher or parent is the dangerous case: the operator cannot see it, so the
    Add-School form asks first and warns before anything is written.
    """
    auth = AuthClient(get_settings())
    try:
        user_id = await auth.get_user_id_by_email(str(email))
    except NotFoundError:
        return AdminEmailStatus(email=str(email), exists=False)
    profile = (await auth.users_by_ids([user_id])).get(user_id, {})
    mrepo = MembershipRepository(db)
    srepo = SchoolRepository(db)
    names: list[str] = []
    for m in await mrepo.list_for_user(uuid.UUID(user_id)):
        school = await srepo.get(m.school_id)
        if school is not None:
            names.append(f"{school.name} ({m.role})")
    return AdminEmailStatus(
        email=str(email), exists=True,
        full_name=profile.get("full_name"), schools=sorted(names),
    )


@router.get("/{school_id}", response_model=SchoolOut)
async def get_school(
    school_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SchoolOut:
    assert_school_member(principal, school_id)
    school = await SchoolService(SchoolRepository(db), MembershipRepository(db)).get(school_id)
    return (await _enrich(db, [school]))[0]


class SchoolLogoOut(BaseModel):
    logo_url: str | None = None
    logo_name: str | None = None


@router.get("/{school_id}/logo", response_model=SchoolLogoOut, dependencies=[Depends(_superadmin)])
async def get_school_logo(
    school_id: str,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SchoolLogoOut:
    """The school's logo, as its Setup > General stores it, for the super admin's
    profile of the school. The super admin holds no school context, so the ERP's
    own /school-branding cannot answer for them; this reads the same document."""
    try:
        sid = str(uuid.UUID(school_id))
    except ValueError as exc:
        raise NotFoundError("School not found") from exc
    value = (await db.execute(
        text("SELECT value FROM school_settings "
             "WHERE school_id = CAST(:s AS uuid) AND key = 'general'"),
        {"s": sid},
    )).scalar_one_or_none()
    value = value if isinstance(value, dict) else {}
    url = value.get("logoUrl")
    url = url.strip() if isinstance(url, str) and url.strip() else None
    name = value.get("logoName")
    return SchoolLogoOut(logo_url=url, logo_name=name if url and isinstance(name, str) else None)


@router.patch("/{school_id}", response_model=SchoolOut)
async def update_school(
    school_id: str,
    body: SchoolUpdate,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SchoolOut:
    assert_school_admin(principal, school_id)      # school admin or superadmin
    repo = SchoolRepository(db)
    school = await repo.get(school_id)
    if school is None:
        raise NotFoundError("School not found")
    changed: dict = {}
    # Whether the tenant is a school or a college is the platform's call, not the
    # principal's: it changes the whole ERP the institution's people see.
    if body.institution_type is not None and body.institution_type != school.institution_type:
        if not principal.is_superadmin:
            raise ForbiddenError("Only the platform's super admin can change whether this is a school or a college")
        school.institution_type = body.institution_type
        changed["institution_type"] = body.institution_type
    # The plan is what the school pays for, and the status decides whether anyone
    # can sign in — both are the platform's to set. A principal who could change
    # them could upgrade themselves for free, or suspend their own school and
    # lock everyone out, the principal included.
    for field in ("status", "plan"):
        value = getattr(body, field, None)
        if value is not None and value != getattr(school, field) and not principal.is_superadmin:
            raise ForbiddenError(f"Only the platform's super admin can change the school's {field}")
    for field in ("name", "status", "plan", "phone", "city", "address"):
        value = getattr(body, field, None)
        if value is not None and getattr(school, field) != value:
            setattr(school, field, value)
            changed[field] = value
    # The board is the school's own call as much as the platform's (the
    # principal sets it from Syllabus bank too); "" unsets it.
    if body.board is not None and (body.board or None) != school.board:
        school.board = body.board or None
        changed["board"] = school.board
    await db.flush()
    if changed:
        await _log(db, principal, "school.updated", school_id, changed)
    return _out(school)


@router.delete("/{school_id}", response_model=SchoolOut)
async def delete_school(
    school_id: str,
    principal: Principal = Depends(_superadmin),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SchoolOut:
    """Soft-delete: archive the school (reversible; tenant data is preserved)."""
    repo = SchoolRepository(db)
    school = await repo.get(school_id)
    if school is None:
        raise NotFoundError("School not found")
    school.status = "archived"
    await db.flush()
    await _log(db, principal, "school.archived", school_id, {"name": school.name})
    return _out(school)


def slug_taken_message(school) -> str:
    """Why a slug cannot be used. A deleted school is archived, not erased, and
    keeps its slug; saying only "already taken" sent the operator looking for a
    school the directory does not list, when the answer is to restore it."""
    if getattr(school, "status", None) == "archived":
        return (f"Slug '{school.slug}' belongs to {school.name}, which was deleted (archived). "
                "Restore it from the archived schools, or choose another slug.")
    return f"Slug '{school.slug}' is already taken"


class SchoolProvision(BaseModel):
    """Create a tenant AND its owner login as one act."""

    school: SchoolCreate
    admin: SchoolAdminCreate
    # Force-set the password even when the login already exists. Off by default:
    # onboarding a tenant must never silently reset a password that belongs to a
    # person already using another portal.
    reset_existing_password: bool = False
    # Country, state, pincode and the profile's board: they start the school's
    # own profile (Setup > General) with the school's name, city, address and
    # phone. Absent from an older control plane, which still onboards as before.
    profile: SchoolProfileSeed | None = None


class SchoolProvisionOut(BaseModel):
    school: SchoolOut
    admin_email: str
    admin_existed: bool
    password_set: bool
    temp_password: str | None = None
    emailed: bool = False
    # Whether the school's profile document was started from the form.
    profile_seeded: bool = False
    # Whether the logo sent with the profile is in that document. An older
    # server leaves this out, and the console then says the logo was not saved.
    logo_saved: bool = False
    # The school's own sign-in page, when every school has its own address
    # (SCHOOL_SUBDOMAINS); None while they share the platform's /login.
    login_url: str | None = None


# This server's entry in the control plane's server list: the variable the
# control plane's own settings read (self_deployment_code).
_SELF_CODE = os.getenv("SELF_DEPLOYMENT_CODE", "primary")
_OWN_STATUS = text("SELECT status FROM cp_deployments WHERE code = :code")


async def _server_takes_schools(
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    """Refuse a new school here while the control plane has this server draining or disabled.

    The console placed a school straight on this server whenever no server was
    open, so "Draining (no new schools)" still took them, and the school then
    sat outside the server directory until the next sync. The control plane's
    own provisioning already checks the server it is sent to; this covers the
    direct route. A server without the control plane has no such entry and is
    unaffected.

    A dependency of the HTTP route only: the cell API calls provision_school()
    directly, after the control plane has made the same check.
    """
    try:
        async with db.begin_nested():
            own = (await db.execute(_OWN_STATUS, {"code": _SELF_CODE})).scalar_one_or_none()
    except DBAPIError:  # no control plane tables on this server
        return
    if own in ("draining", "disabled"):
        raise ConflictError(
            f"This server is {own} and takes no new schools. Set it back to Active on "
            "the Servers page, or create the school on another server."
        )


@router.post("/provision", response_model=SchoolProvisionOut,
             status_code=status.HTTP_201_CREATED)
async def provision_school(
    body: SchoolProvision,
    principal: Principal = Depends(_superadmin),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
    _open: None = Depends(_server_takes_schools),
) -> SchoolProvisionOut:
    """Onboard a tenant end to end, or leave nothing behind.

    The portal used to do this as three independent calls — create school,
    provision admin, force-reset password. Two things went wrong with that.

    A failure part-way left an ORPHAN tenant with no owner login, visible in the
    directory and removable only by hand: the school was already committed
    before the admin call was made. Here both writes share one transaction, so a
    failure rolls the school back with it and the operator is told nothing was
    created.

    And the unconditional third call force-set the password of whatever account
    owned that address — resetting a real person's credentials across every
    Skolar portal they use. The password is now set only for a login this call
    actually created, unless the operator explicitly asks otherwise.
    """
    srepo = SchoolRepository(db)
    taken = await srepo.get_by_slug(body.school.slug)
    if taken is not None:
        raise ConflictError(slug_taken_message(taken))
    # Before any login is created: a refused place must leave nothing behind.
    why = school_profile.problem(body.school, body.profile)
    if why:
        raise ValidationError(why)

    # The schema makes the password optional; a readable one is generated
    # when the operator leaves it blank, as /admins below does.
    temp_pw = body.admin.password or _temp_password()

    auth = AuthClient(get_settings())
    # The school first (flushed, not committed), so a NEW login is issued by it
    # and only it may later reset that login (auth-service app/login_owner.py).
    # If auth-service is unreachable the request fails and this transaction
    # rolls the school back: nothing is left behind either way.
    svc = SchoolService(srepo, MembershipRepository(db))
    school, _ = await svc.create(body.school)
    created = await auth.create_user(
        email=str(body.admin.email), password=temp_pw,
        full_name=body.admin.full_name, school_id=str(school.id),
    )
    user_id, existed = created["id"], created["existed"]
    role = body.admin.role if body.admin.role in (Role.PRINCIPAL, Role.ACCOUNTANT, Role.HR) else Role.PRINCIPAL
    mrepo = MembershipRepository(db)
    if await mrepo.get_for_user_school(user_id=uuid.UUID(user_id), school_id=school.id) is None:
        await mrepo.create(user_id=uuid.UUID(user_id), school_id=school.id, role=role.value)
    # The school's own profile, in this same transaction: a rollback below takes
    # it with the school.
    general = school_profile.general_document(body.school, body.profile)
    profile_seeded = await school_profile.seed_general(db, str(school.id), general)

    # A brand-new login needs its password set and emailed. An EXISTING account
    # keeps the password its owner already uses, unless asked otherwise.
    #
    # This is the one step that cannot join the transaction — it is an HTTP call
    # to another service. It is deliberately last, and it is safe in both
    # directions: if it raises, the tenant rolls back and the login keeps the
    # password ``create_user`` just gave it (the same one shown to the operator);
    # if it succeeds and the commit then fails, the only residue is a password on
    # a login this call itself created moments earlier.
    password_set = (not existed) or body.reset_existing_password
    emailed = False
    if password_set:
        # A super-admin route: the platform acts (auth still refuses a
        # platform admin's own login).
        emailed = await auth.set_password(
            email=str(body.admin.email), user_id=user_id, password=temp_pw,
            email_credentials=True, school_name=school.name, school_slug=school.slug,
            role=role.value,
            platform=True,
        )
    await _log(db, principal, "school.created", str(school.id),
               {"name": school.name, "plan": school.plan, "status": school.status})
    await _log(db, principal, "school.admin_provisioned", str(school.id),
               {"email": str(body.admin.email), "role": role.value,
                "reused_existing_login": existed})
    if password_set and existed:
        await _log(db, principal, "school.admin_password_reset", str(school.id),
                   {"email": str(body.admin.email)})
    return SchoolProvisionOut(
        school=_out(school, owner_email=str(body.admin.email),
                    owner_name=body.admin.full_name, members=1),
        admin_email=str(body.admin.email), admin_existed=existed,
        password_set=password_set,
        temp_password=temp_pw if password_set else None,
        emailed=emailed,
        profile_seeded=profile_seeded,
        logo_saved=profile_seeded and "logoUrl" in general,
        login_url=f"{sites.school_origin(school.slug)}/login" if sites.enabled() else None,
    )


@router.post("/{school_id}/admins", response_model=SchoolAdminProvisioned,
             status_code=status.HTTP_201_CREATED)
async def provision_admin(
    school_id: str,
    body: SchoolAdminCreate,
    principal: Principal = Depends(_superadmin),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SchoolAdminProvisioned:
    """Create (or reuse) a login, grant it a leadership role, and email the
    credentials so the principal can actually sign in.

    Defaults to Principal — the head of the school. Super Admins use this to
    onboard a school's principal (or a finance/HR office account).

    This is the same deal a principal's own Add Employee flow gives a new hire:
    a working password lands in the inbox. Without it, the principal of a newly
    created school was the one person nobody ever told their password.
    """
    school = await SchoolRepository(db).get(school_id)
    if school is None:
        raise NotFoundError("School not found")
    role = body.role if body.role in (Role.PRINCIPAL, Role.ACCOUNTANT, Role.HR) else Role.PRINCIPAL
    temp_pw = body.password or _temp_password()

    auth = AuthClient(get_settings())
    # Idempotent: an email that already has a login comes back with existed=True
    # and its password untouched.
    created = await auth.create_user(
        email=str(body.email), password=temp_pw, full_name=body.full_name,
        school_id=school_id,
    )
    user_id = created["id"]
    mrepo = MembershipRepository(db)
    existing = await mrepo.get_for_user_school(
        user_id=uuid.UUID(user_id), school_id=uuid.UUID(school_id)
    )
    if existing is not None:
        raise ConflictError("That user already has a role in this school")
    m = await mrepo.create(user_id=uuid.UUID(user_id), school_id=uuid.UUID(school_id), role=role.value)

    # Only a BRAND-NEW login gets its password set and mailed. Someone who
    # already had an account here — a teacher at another school, say — keeps the
    # password they know; silently resetting it would lock them out of the
    # portal they already use.
    emailed = False
    if not created["existed"]:
        emailed = await auth.set_password(
            email=str(body.email), user_id=user_id, password=temp_pw,
            email_credentials=True,
            school_name=(school.name if school else None),
            school_slug=(school.slug if school else None), role=role.value,
            platform=True,
        )
    await _log(db, principal, "school.admin_provisioned", school_id,
               {"email": str(body.email), "role": role.value, "emailed": emailed,
                "reused_existing_login": bool(created["existed"])})
    return SchoolAdminProvisioned(
        id=str(m.id), user_id=str(m.user_id), school_id=str(m.school_id),
        role=m.role, status=m.status,
        temp_password=None if created["existed"] else temp_pw,
        emailed=emailed, existed=bool(created["existed"]),
    )


# --- Principal: provision a login for a staff member of their own school ---
_MEMBER_ROLES = {Role.TEACHER.value, Role.ACCOUNTANT.value, Role.HR.value, Role.STAFF.value, Role.PARENT.value, Role.STUDENT.value}
def _temp_password() -> str:
    """A readable temporary password, e.g. 'MapleTiger#4821'.

    It was one of ten words and four digits ('Maple@4821'), about 16 bits:
    a leaked hash or a patient guesser got it. Now about 31 bits from the OS
    random source (skolar_common.security.readable_password).
    """
    return readable_password()


class MemberProvision(BaseModel):
    email: EmailStr
    full_name: str | None = None
    role: str = "teacher"
    # A password chosen (or generated) by the principal on the Add Employee form.
    # Omitted → one is generated here, as before.
    password: str | None = Field(default=None, min_length=6, max_length=128)


# Roles a school employee signs in with. A parent's or a student's login has no
# staff record by design, so it is never treated as an abandoned staff login.
_STAFF_LOGIN_ROLES = {Role.TEACHER.value, Role.ACCOUNTANT.value, Role.HR.value, Role.STAFF.value}


async def _unclaimed_staff_login(db: AsyncSession, membership, *, school_id: str, email: str) -> bool:
    """True for an active staff-role login in this school that no employee record
    uses (none linked to the user, none with the email): what a refused Add
    Employee leaves behind."""
    if membership.role not in _STAFF_LOGIN_ROLES or getattr(membership, "status", "active") != "active":
        return False
    claimed = (await db.execute(
        text("SELECT 1 FROM staff WHERE school_id = CAST(:s AS uuid) "
             "AND (user_id = CAST(:u AS uuid) OR lower(email) = lower(:e)) LIMIT 1"),
        {"s": school_id, "u": str(membership.user_id), "e": email},
    )).first()
    return claimed is None


@router.post("/me/members", status_code=status.HTTP_201_CREATED)
async def provision_member(
    body: MemberProvision,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Create (or reuse) a login for a teacher/staff/etc. in the PRINCIPAL's own
    school, grant the role, and email a generated temporary password to them.

    Used by the Add Teacher / Add Staff flows so a new hire gets working login
    credentials in their inbox and can change the password after first sign-in.
    """
    school_id = str(principal.school_id) if principal.school_id else None
    if not school_id:
        raise NotFoundError("No active school for this account")
    assert_school_admin(principal, school_id)
    role = body.role.lower()
    if role not in _MEMBER_ROLES:
        role = Role.STAFF.value
    temp_pw = body.password or _temp_password()
    school = await SchoolRepository(db).get(school_id)
    auth = AuthClient(get_settings())
    # create_user is idempotent: an existing email is returned WITHOUT resetting its
    # password, so we can detect duplicates without clobbering anyone's credentials.
    # A NEW login is issued by this school, which may then manage it.
    created = await auth.create_user(
        email=str(body.email), password=temp_pw, full_name=body.full_name, school_id=school_id,
    )
    user_id = created["id"]
    mrepo = MembershipRepository(db)
    existing = await mrepo.get_for_user_school(user_id=uuid.UUID(user_id), school_id=uuid.UUID(school_id))
    if existing is not None:
        if not await _unclaimed_staff_login(db, existing, school_id=school_id, email=str(body.email)):
            # Already a login someone in this school uses — one credential per
            # email. Don't create a duplicate or reset the password.
            raise ConflictError("A login with this email already exists in your school")
        # A staff login with no employee behind it: Add Employee makes the login
        # first, and when the employee record was then refused the login stayed.
        # Every later attempt for that person answered "already exists", so they
        # could never be added. The same hire is being added again, so the login
        # is theirs: it takes the role asked for and a fresh password below —
        # if auth agrees this school may set it (it refuses otherwise).
        existing.role = role
    else:
        await mrepo.create(user_id=uuid.UUID(user_id), school_id=uuid.UUID(school_id), role=role)
    # The password is set only for a login this call created, or this school's
    # own unclaimed staff login above. An EXISTING login from anywhere else —
    # a teacher who also works at another school, or any other account whose
    # email was typed here — joins this school with the password its owner
    # already uses. Setting it would hand this school someone else's account.
    password_set = (not created["existed"]) or existing is not None
    emailed = False
    if password_set:
        emailed = await auth.set_password(
            email=str(body.email), user_id=user_id, password=temp_pw,
            email_credentials=True, school_name=(school.name if school else None),
            school_slug=(school.slug if school else None), role=role,
            school_id=school_id,
        )
    await _log(db, principal, "school.member_provisioned", school_id,
               {"email": str(body.email), "role": role, "password_set": password_set,
                "reused_existing_login": bool(created["existed"])})
    return {"user_id": user_id, "email": str(body.email), "role": role,
            "temp_password": temp_pw if password_set else None, "password_set": password_set,
            "emailed": emailed, "existed": created["existed"]}


class MemberPasswordSet(BaseModel):
    email: EmailStr
    # Omitted → a readable one is generated, same shape as at provisioning.
    password: str | None = Field(default=None, min_length=6, max_length=128)
    full_name: str | None = None
    role: str = "staff"


@router.post("/me/members/password")
async def set_member_password(
    body: MemberPasswordSet,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Set (or generate) a new password for a member of the principal's own school
    and return it, so the office can hand it over directly.

    Scoped to the caller's school: the email must already have a membership there,
    otherwise a principal could reset a login belonging to another tenant.
    """
    school_id = str(principal.school_id) if principal.school_id else None
    if not school_id:
        raise NotFoundError("No active school for this account")
    assert_school_admin(principal, school_id)
    new_pw = body.password or _temp_password()
    role = body.role.lower()
    if role not in _MEMBER_ROLES:
        role = Role.STAFF.value
    auth = AuthClient(get_settings())
    # Employees imported or seeded before the Add Employee form existed have no
    # login at all. Issuing a password for them means creating one — the same
    # work provisioning does — rather than refusing and leaving them locked out.
    created = await auth.create_user(
        email=str(body.email), password=new_pw, full_name=body.full_name, school_id=school_id,
    )
    user_id = created["id"]
    mrepo = MembershipRepository(db)
    membership = await mrepo.get_for_user_school(
        user_id=uuid.UUID(user_id), school_id=uuid.UUID(school_id)
    )
    if membership is None:
        if created["existed"]:
            # The email belongs to a login outside this school. This route used
            # to add it here and then reset its password, which let any school
            # take over any account on the platform — the super admin's too.
            raise ForbiddenError(
                "This email belongs to a login outside your school, so its password "
                "can't be set from here. Ask the person to use 'Forgot password'."
            )
        membership = await mrepo.create(
            user_id=uuid.UUID(user_id), school_id=uuid.UUID(school_id), role=role
        )
    school = await SchoolRepository(db).get(school_id)
    # auth-service makes the final call: only a login this school issued and
    # that no other school uses (app/login_owner.py there).
    emailed = await auth.set_password(
        email=str(body.email), user_id=user_id, password=new_pw,
        email_credentials=True, school_name=(school.name if school else None),
        school_slug=(school.slug if school else None),
        role=membership.role, school_id=school_id,
    )
    await _log(db, principal, "school.member_password_set", school_id,
               {"email": str(body.email), "created_login": not created["existed"]})
    return {"email": str(body.email), "password": new_pw, "emailed": emailed,
            "created_login": not created["existed"]}


class MemberRoleUpdate(BaseModel):
    email: EmailStr
    role: str


@router.patch("/me/members/role")
async def update_member_role(
    body: MemberRoleUpdate,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Re-sync an existing member's login role when their designation/role is changed
    after the login already exists, so their actual permissions follow the new role.
    No password is touched; if the person has no login yet this is a safe no-op."""
    school_id = str(principal.school_id) if principal.school_id else None
    if not school_id:
        raise NotFoundError("No active school for this account")
    assert_school_admin(principal, school_id)
    role = body.role.lower()
    if role not in _MEMBER_ROLES:
        role = Role.STAFF.value
    auth = AuthClient(get_settings())
    try:
        user_id = await auth.get_user_id_by_email(str(body.email))
    except NotFoundError:
        return {"updated": False, "reason": "no_login", "role": role}
    mrepo = MembershipRepository(db)
    existing = await mrepo.get_for_user_school(
        user_id=uuid.UUID(user_id), school_id=uuid.UUID(school_id)
    )
    if existing is None:
        return {"updated": False, "reason": "no_membership", "role": role}
    if existing.role != role:
        existing.role = role   # tracked dirty; the tenant-db dependency commits on exit
        await _log(db, principal, "school.member_role_updated", school_id,
                   {"email": str(body.email), "role": role})
    return {"updated": True, "role": role}


class AdminPasswordReset(BaseModel):
    email: EmailStr
    password: str = Field(min_length=6, max_length=128)
    school_name: str | None = None


@router.post("/admins/reset-password")
async def reset_admin_password(
    body: AdminPasswordReset,
    principal: Principal = Depends(_superadmin),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Set a new (temporary) password for an existing school owner/admin login and
    email it to them (super-admin only).

    Reset is by email so it works regardless of which school is open. 404s if no
    login exists for that email yet (e.g. a demo tenant never provisioned).
    """
    auth = AuthClient(get_settings())
    # Super-admin route: the platform acts. auth still refuses a platform
    # admin's own login — that one is changed only by its owner.
    emailed = await auth.set_password(
        email=str(body.email), password=body.password,
        email_credentials=True, school_name=body.school_name, platform=True,
    )
    await _log(db, principal, "school.admin_password_reset", None, {"email": str(body.email)})
    return {"ok": True, "email": str(body.email), "emailed": emailed}
