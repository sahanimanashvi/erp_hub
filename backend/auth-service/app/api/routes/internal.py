"""Internal service-to-service endpoints. NOT for public/user traffic.

Authenticated with the shared ``X-Internal-Token`` header, not user JWTs. The
gateway must not route public traffic to /internal/* (it only proxies /api/*).
"""

from __future__ import annotations

import hmac

from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel, EmailStr, model_validator
from skolar_common.exceptions import (
    ConflictError,
    ForbiddenError,
    NotFoundError,
    UnauthorizedError,
    ValidationError,
)
from skolar_common.security import hash_password

from app.api.deps import get_session, get_session_factory
from app.login_owner import assert_may_change, parse_school
from app.repositories import UserRepository
from app.services.email import send_temp_password_email
from app.settings import AuthSettings, get_settings

router = APIRouter(prefix="/internal", tags=["internal"])


async def verify_internal(
    x_internal_token: str | None = Header(default=None),
    settings: AuthSettings = Depends(get_settings),
) -> None:
    # Constant-time: a plain != leaks how many leading characters matched.
    if not x_internal_token or not hmac.compare_digest(
        x_internal_token.encode(), settings.internal_service_token.encode()
    ):
        raise UnauthorizedError("Invalid internal token")


@router.get("/users/by-email", dependencies=[Depends(verify_internal)])
async def user_by_email(email: str, session=Depends(get_session)) -> dict:
    user = await UserRepository(session).get_by_email(email)
    if user is None:
        raise NotFoundError("User not found")
    return {"id": str(user.id), "email": user.email, "full_name": user.full_name}


class InternalUserLookup(BaseModel):
    user_ids: list[str]


@router.post("/users/by-ids", dependencies=[Depends(verify_internal)])
async def users_by_ids(body: InternalUserLookup, session=Depends(get_session)) -> dict:
    """Resolve a batch of user ids to {id: {email, full_name}}.

    Memberships carry only a user id, so every screen that lists "who holds a
    role here" could show nothing but a truncated uuid. One round trip for the
    whole page beats a lookup per row, and unknown ids are simply absent from
    the answer rather than an error — a membership can outlive its login.
    """
    ids = [i for i in body.user_ids if i][:500]
    if not ids:
        return {"users": {}}
    users = await UserRepository(session).get_many(ids)
    return {
        "users": {
            str(u.id): {"email": u.email, "full_name": u.full_name} for u in users
        }
    }


class InternalUserCreate(BaseModel):
    email: EmailStr
    password: str
    full_name: str | None = None
    # The school issuing this login. It becomes the only school that may later
    # reset or remove it (app/login_owner.py). None for a platform-issued login.
    school_id: str | None = None


@router.post("/users", dependencies=[Depends(verify_internal)])
async def create_user(body: InternalUserCreate, session=Depends(get_session)) -> dict:
    """Idempotently provision a login (used by tenancy and erp).

    Returns the user id; if the email already exists, returns it with existed=True
    and changes nothing about it — the password is NOT reset and the login does
    not become the caller's to manage.
    """
    school = parse_school(body.school_id)
    repo = UserRepository(session)
    existing = await repo.get_by_email(body.email)
    if existing is not None:
        return {"id": str(existing.id), "email": existing.email, "existed": True}
    user = await repo.create(
        email=body.email,
        hashed_password=hash_password(body.password),
        full_name=body.full_name,
        is_verified=True,
        managed_by_school_id=school,
    )
    return {"id": str(user.id), "email": user.email, "existed": False}


class InternalSetPassword(BaseModel):
    # Which login: by id (preferred — a record's email can be edited to point
    # at someone else) or by email.
    user_id: str | None = None
    email: EmailStr | None = None
    password: str
    # When true, email the (temporary) password to the user so they can sign in.
    email_credentials: bool = False
    school_name: str | None = None
    # The school's address label: the email then links to its own sign-in page.
    school_slug: str | None = None
    role: str | None = None
    # On whose behalf: a school (school_id), or the platform (a super-admin
    # route). One of the two is required; see app/login_owner.py.
    school_id: str | None = None
    platform: bool = False

    @model_validator(mode="after")
    def _one_target(self) -> InternalSetPassword:
        if not self.user_id and not self.email:
            raise ValueError("user_id or email is required")
        return self


@router.post("/users/set-password", dependencies=[Depends(verify_internal)])
async def set_password(
    body: InternalSetPassword,
    session=Depends(get_session),
    settings: AuthSettings = Depends(get_settings),
) -> dict:
    """Reset an existing login's password, if the caller may (app/login_owner.py).

    Optionally emails the new temporary password to the user's inbox.
    """
    repo = UserRepository(session)
    if body.user_id:
        try:
            user = await repo.get_by_id(body.user_id)
        except ValueError as exc:
            raise ValidationError("user_id is not a valid id") from exc
        if user is not None and body.email and user.email.lower() != str(body.email).lower():
            raise ConflictError("The login's email has changed since this record was read.")
    else:
        user = await repo.get_by_email(str(body.email))
    if user is None:
        raise NotFoundError("User not found")
    await assert_may_change(
        get_session_factory(), user,
        school_id=parse_school(body.school_id), platform=body.platform,
    )
    await repo.set_password(user, hash_password(body.password))
    emailed = False
    if body.email_credentials:
        emailed = await send_temp_password_email(
            settings, to=user.email, password=body.password,
            school_name=body.school_name, role=body.role, school_slug=body.school_slug,
        )
    return {"id": str(user.id), "email": user.email, "emailed": emailed}


class InternalChangeEmail(BaseModel):
    user_id: str
    # The address the caller believes the login has now. The change is made only
    # when it still matches, so a stale or mistaken link cannot rename someone
    # else's login.
    current_email: EmailStr
    new_email: EmailStr
    # On whose behalf; see InternalSetPassword and app/login_owner.py.
    school_id: str | None = None
    platform: bool = False


@router.post("/users/change-email", dependencies=[Depends(verify_internal)])
async def change_email(body: InternalChangeEmail, session=Depends(get_session)) -> dict:
    """Move a login to a new sign-in address (erp-service, when the office
    corrects an employee's email: Principal TEST 2 BUG-045).

    Sign-in is by email, so editing only the staff record left the employee
    signing in with the old address and Login Details showing it. Lowercased,
    like every address auth stores. Refused when the address belongs to another
    login, when the login no longer has ``current_email``, and for a super
    admin, whose address is not a school's to change.
    """
    repo = UserRepository(session)
    user = await repo.get_by_id(body.user_id)
    if user is None:
        raise NotFoundError("User not found")
    if getattr(user, "is_superadmin", False):
        raise ForbiddenError("This login's email can't be changed from a school.")
    await assert_may_change(
        get_session_factory(), user,
        school_id=parse_school(body.school_id), platform=body.platform,
    )
    current = str(body.current_email).strip().lower()
    new = str(body.new_email).strip().lower()
    if (user.email or "").lower() != current:
        raise ConflictError("The login's email has changed since this record was read. Reload and try again.")
    if new == current:
        return {"id": str(user.id), "email": user.email, "changed": False}
    other = await repo.get_by_email(new)
    if other is not None and str(other.id) != str(user.id):
        raise ConflictError(f"{new} already belongs to another login. Use a different email.")
    await repo.set_email(user, new)
    return {"id": str(user.id), "email": new, "changed": True}
