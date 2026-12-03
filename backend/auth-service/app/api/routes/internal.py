"""Internal service-to-service endpoints. NOT for public/user traffic.

Authenticated with the shared ``X-Internal-Token`` header, not user JWTs. The
gateway must not route public traffic to /internal/* (it only proxies /api/*).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel, EmailStr
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError, UnauthorizedError
from skolar_common.security import hash_password

from app.api.deps import get_session
from app.repositories import UserRepository
from app.services.email import send_temp_password_email
from app.settings import AuthSettings, get_settings

router = APIRouter(prefix="/internal", tags=["internal"])


async def verify_internal(
    x_internal_token: str | None = Header(default=None),
    settings: AuthSettings = Depends(get_settings),
) -> None:
    if not x_internal_token or x_internal_token != settings.internal_service_token:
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


@router.post("/users", dependencies=[Depends(verify_internal)])
async def create_user(body: InternalUserCreate, session=Depends(get_session)) -> dict:
    """Idempotently provision a login (used by tenancy to create School Admins).

    Returns the user id; if the email already exists, returns it with existed=True.
    """
    repo = UserRepository(session)
    existing = await repo.get_by_email(body.email)
    if existing is not None:
        return {"id": str(existing.id), "email": existing.email, "existed": True}
    user = await repo.create(
        email=body.email,
        hashed_password=hash_password(body.password),
        full_name=body.full_name,
        is_verified=True,
    )
    return {"id": str(user.id), "email": user.email, "existed": False}


class InternalSetPassword(BaseModel):
    email: EmailStr
    password: str
    # When true, email the (temporary) password to the user so they can sign in.
    email_credentials: bool = False
    school_name: str | None = None
    role: str | None = None


@router.post("/users/set-password", dependencies=[Depends(verify_internal)])
async def set_password(
    body: InternalSetPassword,
    session=Depends(get_session),
    settings: AuthSettings = Depends(get_settings),
) -> dict:
    """Reset an existing login's password (used by tenancy for owner-password resets).

    Optionally emails the new temporary password to the user's inbox.
    """
    repo = UserRepository(session)
    user = await repo.get_by_email(body.email)
    if user is None:
        raise NotFoundError("User not found")
    await repo.set_password(user, hash_password(body.password))
    emailed = False
    if body.email_credentials:
        emailed = await send_temp_password_email(
            settings, to=user.email, password=body.password,
            school_name=body.school_name, role=body.role,
        )
    return {"id": str(user.id), "email": user.email, "emailed": emailed}


class InternalChangeEmail(BaseModel):
    user_id: str
    # The address the caller believes the login has now. The change is made only
    # when it still matches, so a stale or mistaken link cannot rename someone
    # else's login.
    current_email: EmailStr
    new_email: EmailStr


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
