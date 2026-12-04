"""Business logic for schools, memberships, and context switching."""

from __future__ import annotations

import time
import uuid
from collections.abc import Awaitable, Callable
from datetime import timedelta

from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError, UnauthorizedError
from skolar_common.module_access import OFFICE_ROLES
from skolar_common.rbac import ROLE_PERMISSIONS, Permission, Role
from skolar_common.reserved import is_reserved_subdomain
from skolar_common.security import create_token
from skolar_common.sites import WrongSiteError

from app.repositories import MembershipRepository, SchoolRepository
from app.schemas import MembershipCreate, SchoolCreate
from app.services.auth_client import AuthClient
from app.settings import TenancySettings

# A tenant in one of these states is closed: its people cannot obtain a scoped
# token, so they cannot sign in to any portal until it is reactivated.
_CLOSED_STATUSES = ("suspended", "archived")

# "Log in as" (ContextService.impersonate): the staff logins a principal may
# open, and how long such a session lasts. No principal, no superadmin.
IMPERSONABLE_ROLES = frozenset({"teacher", "staff", "accountant", "hr"})
# The same, from the Students list: the student portal, student logins only.
STUDENT_ROLES = frozenset({"student"})
IMPERSONATION_MINUTES = 30
# Reads the office permissions a staff member's Designation grant adds
# (skolar_common.module_access). The route supplies it, because only the route
# holds a session that can read the school's staff and settings rows.
OfficeLoader = Callable[[Role], Awaitable[frozenset[Permission]]]
# How many memberships a login holds outside the school asking ("Log in as").
# The route supplies it: memberships are row-level secured per school, so only
# a platform session can see the other schools' rows.
OtherSchools = Callable[[], Awaitable[int]]

NOT_ISSUED_HERE = (
    "This login was not created by your school, so you can't log in as it."
)
SHARED_LOGIN = (
    "This login is also used at another school, so you can't log in as it."
)


async def _token_perms(role: Role, office: OfficeLoader | None) -> list[str]:
    """The role's permissions, plus what an employee's office grant adds."""
    perms = set(ROLE_PERMISSIONS.get(role, set()))
    if office is not None and role in OFFICE_ROLES:
        perms |= await office(role)
    return sorted(p.value for p in perms)


_CLOSED_MESSAGE = {
    "suspended": "This school is suspended. Contact the platform administrator.",
    "archived": "This school has been removed from the platform.",
}


class SchoolService:
    def __init__(self, schools: SchoolRepository, memberships: MembershipRepository) -> None:
        self.schools = schools
        self.memberships = memberships

    async def create(self, data: SchoolCreate) -> tuple:
        # The slug becomes the school's public subdomain and is never editable
        # afterwards (SchoolUpdate deliberately has no slug field), so both
        # checks below are the only chance to reject a bad one.
        if is_reserved_subdomain(data.slug):
            raise ConflictError(
                f"Slug '{data.slug}' is reserved by the platform — it would collide "
                f"with a portal or infrastructure subdomain. Choose another."
            )
        if await self.schools.get_by_slug(data.slug):
            raise ConflictError(f"Slug '{data.slug}' is already taken")
        school = await self.schools.create(
            name=data.name, slug=data.slug, plan=data.plan, status=data.status,
            phone=data.phone, city=data.city, address=data.address,
            institution_type=data.institution_type, board=data.board,
        )
        # Optionally bootstrap the school's first leadership membership: the Principal.
        principal_membership = None
        if data.admin_user_id:
            principal_membership = await self.memberships.create(
                user_id=uuid.UUID(data.admin_user_id), school_id=school.id,
                role=Role.PRINCIPAL.value,
            )
        return school, principal_membership

    async def get(self, school_id: str):
        school = await self.schools.get(school_id)
        if school is None:
            raise NotFoundError("School not found")
        return school


class MembershipService:
    def __init__(
        self,
        memberships: MembershipRepository,
        schools: SchoolRepository,
        auth_client: AuthClient,
    ) -> None:
        self.memberships = memberships
        self.schools = schools
        self.auth = auth_client

    async def add(self, *, school_id: str, data: MembershipCreate):
        role = data.assignable_role()
        if await self.schools.get(school_id) is None:
            raise NotFoundError("School not found")

        if data.user_id:
            user_id = data.user_id
        elif data.email:
            user_id = await self.auth.get_user_id_by_email(data.email)
        else:
            raise ForbiddenError("Provide user_id or email")

        existing = await self.memberships.get_for_user_school(
            user_id=uuid.UUID(user_id), school_id=uuid.UUID(school_id)
        )
        if existing and existing.role == role.value:
            raise ConflictError("User already has this role at this school")

        return await self.memberships.create(
            user_id=uuid.UUID(user_id), school_id=uuid.UUID(school_id), role=role.value
        )

    async def remove(self, membership_id: str) -> None:
        m = await self.memberships.get(membership_id)
        if m is None:
            raise NotFoundError("Membership not found")
        await self.memberships.delete(m)


class ContextService:
    """Exchanges an identity token for a school-scoped access token."""

    def __init__(self, memberships: MembershipRepository, settings: TenancySettings) -> None:
        self.memberships = memberships
        self.s = settings

    async def switch(
        self, *, user_id: str, school_id: str, is_superadmin: bool = False,
        role: str | None = None, email: str | None = None,
        schools: SchoolRepository | None = None,
        impersonator: str | None = None,
        office: OfficeLoader | None = None,
        tie: dict | None = None,
        not_after: int | None = None,
    ) -> tuple[str, str, int]:
        """A school-scoped token for ``user_id``. ``not_after`` is the presented
        token's ``exp``: the new token ends no later (see below)."""
        # A "Log in as" token (see impersonate) is used, never exchanged: a fresh
        # token minted from it would drop the mark and restart the clock, so the
        # 30-minute visit could be renewed for as long as anyone liked.
        if impersonator:
            raise ForbiddenError("This session was opened by the principal and cannot be renewed")
        # A session made on one school's own address enters that school only
        # (skolar_common.sites), whatever other schools the person belongs to.
        if tie and str(school_id) != tie.get("bnd"):
            raise WrongSiteError(
                "This session was signed in at another school's address. "
                "Sign in at that school's own address to open it."
            )
        # The platform superadmin may act in ANY school without a membership;
        # everyone else needs an active membership in that school. ``role``
        # disambiguates when the user holds several memberships in one school.
        if is_superadmin:
            role = Role.SUPERADMIN
        else:
            # A suspended or archived tenant must not mint tokens for its people.
            # The portal promises "their users won't be able to sign in until
            # reactivated", and this is where that promise is actually kept: the
            # scoped token is the only way into a school's data, so refusing it
            # here blocks every portal at once rather than hiding rows in one UI.
            if schools is not None:
                school = await schools.get(school_id)
                if school is None:
                    raise NotFoundError("School not found")
                if school.status in _CLOSED_STATUSES:
                    raise ForbiddenError(_CLOSED_MESSAGE[school.status])
            membership = await self.memberships.get_for_user_school(
                user_id=uuid.UUID(user_id), school_id=uuid.UUID(school_id),
                role=role,
            )
            if membership is None or membership.status != "active":
                raise ForbiddenError("You are not an active member of this school")
            role = Role(membership.role)

        # An employee's Designation grant can add office modules (Fees,
        # Transport, ...) to what their role allows; see module_access.
        perms = await _token_perms(role, office)
        claims: dict = {"sch": school_id, "role": role.value, "perms": perms}
        # Keep the identity claim across the exchange. Without it every action
        # taken inside a school is recorded against a user id and no email, which
        # is what left the platform audit trail attributing everything to
        # "system".
        if email:
            claims["email"] = email
        if tie:
            claims.update(tie)
        # Switching narrows a session; it never extends one. This used to mint a
        # full fresh lifetime from any access token, so a token renewed every
        # 14 minutes lasted for ever: past sign-out, a password change, a reset
        # authenticator, all of which end the refresh token, the only thing
        # meant to renew a session. Now the new token ends when the presented
        # one does, and a longer session goes through /api/auth/refresh, which
        # checks all of that.
        lifetime = timedelta(minutes=self.s.access_token_expire_minutes)
        if not_after is not None:
            left = not_after - time.time()
            if left <= 0:
                raise UnauthorizedError("This session has ended. Please sign in again.")
            lifetime = min(lifetime, timedelta(seconds=left))
        token = create_token(
            subject=user_id,
            secret=self.s.jwt_secret_key,
            algorithm=self.s.jwt_algorithm,
            expires_delta=lifetime,
            token_type="access",
            extra_claims=claims,
        )
        return token, role.value, int(lifetime.total_seconds())

    async def impersonate(
        self, *, actor_user_id: str, actor_role: Role | None, actor_email: str | None,
        school_id: str | None, target_user_id: str, target_user: dict | None,
        schools: SchoolRepository, allowed_roles: frozenset[str] = IMPERSONABLE_ROLES,
        office: OfficeLoader | None = None,
        tie: dict | None = None,
        other_schools: OtherSchools | None = None,
    ):
        """A school-scoped token for one of the school's staff, minted for its principal.

        "Log in as" on the principal's Employees screen: the principal sees the
        teacher portal exactly as that teacher does, without their password.

        What keeps this from being a way around the school's own rules:
        - only the principal of THIS school (or the platform superadmin acting in
          it) may ask, and only for a staff login of the same school;
        - and for the principal, only a login this school issued
          (``managed_by_school_id``) that no other school uses: the rule
          auth-service holds a school to before it may change a login
          (app/login_owner.py there). A membership alone proves nothing, since
          any existing login can be added to a school by email;
        - never for another principal or a superadmin, never for oneself;
        - the token holds the teacher's own role and permissions (with any office
          modules their own Designation grant gives them), nothing more;
        - it lasts IMPERSONATION_MINUTES and comes with no refresh token, so the
          session ends on its own;
        - it names who opened it (``imp`` / ``imp_email``), and the route records
          the opening in the school's access log.

        Returns (token, membership, expires_in_seconds).
        """
        if not school_id:
            raise ForbiddenError("Open your school first")
        if actor_role not in (Role.PRINCIPAL, Role.SUPERADMIN):
            raise ForbiddenError("Only the school principal can log in as a staff member")
        if str(target_user_id) == str(actor_user_id):
            raise ForbiddenError("That is your own account")
        try:
            target_uuid, school_uuid = uuid.UUID(str(target_user_id)), uuid.UUID(str(school_id))
        except ValueError as exc:
            raise NotFoundError("No such login") from exc
        if not target_user or not target_user.get("is_active", False):
            raise NotFoundError("This staff member has no active login")
        if target_user.get("is_superadmin"):
            raise ForbiddenError("A platform administrator cannot be opened from a school")

        school = await schools.get(school_id)
        if school is None:
            raise NotFoundError("School not found")
        if school.status in _CLOSED_STATUSES:
            raise ForbiddenError(_CLOSED_MESSAGE[school.status])

        held = [
            m for m in await self.memberships.list_for_user(target_uuid)
            if m.school_id == school_uuid and m.status == "active" and m.role in allowed_roles
        ]
        if not held:
            raise ForbiddenError(
                "This person has no active student login at your school"
                if allowed_roles == STUDENT_ROLES
                else "This person has no active staff login at your school"
            )
        if actor_role is not Role.SUPERADMIN:
            # A principal could add any existing login to the school as a teacher
            # (by email, or by its raw id until that was refused) and then open
            # it: a session as that person, with their name and email, their
            # devices, and a first password set on a login that had none. So
            # only a login the school issued and shares with no other school,
            # as for a password reset. The platform may open any of them, as it
            # may change them (login_owner: platform=True).
            if str(target_user.get("managed_by_school_id") or "") != str(school_uuid):
                raise ForbiddenError(NOT_ISSUED_HERE)
            if other_schools is None or await other_schools():
                raise ForbiddenError(SHARED_LOGIN)
        # A teacher membership first: it is the portal the button promises.
        membership = sorted(held, key=lambda m: m.role != Role.TEACHER.value)[0]
        role = Role(membership.role)

        claims: dict = {
            "sch": str(school_id), "role": role.value,
            "perms": await _token_perms(role, office),
            "imp": str(actor_user_id),
        }
        if target_user.get("email"):
            claims["email"] = target_user["email"]
        if actor_email:
            claims["imp_email"] = actor_email
        # Opened from a session tied to this school's address: so is this one.
        if tie:
            claims.update(tie)
        token = create_token(
            subject=str(target_uuid),
            secret=self.s.jwt_secret_key,
            algorithm=self.s.jwt_algorithm,
            expires_delta=timedelta(minutes=IMPERSONATION_MINUTES),
            token_type="access",
            extra_claims=claims,
        )
        return token, membership, IMPERSONATION_MINUTES * 60
