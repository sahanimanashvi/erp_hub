"""Issuing and resetting the logins a school hands out (parents, pupils).

Two rules keep one school's logins out of another's hands:

* A login is created through auth-service ``/internal/users`` naming the
  school that issues it. Only that school may later reset it, and only while
  no other school uses it (auth-service app/login_owner.py decides; a refusal
  arrives here as 403 and is passed on with its reason).

* An address the platform makes up for someone with no email of their own is
  unique to the school. It used to be built from the admission number alone
  (``student.1001@students.skolarbot.com``), so two schools that both had a
  pupil 1001 produced the SAME address, and because creating a login returns
  an existing one for its email, the second school's pupil was linked to the
  first school's login — one login opening both schools. A made-up address
  now carries the school, and an existing login is never reused for one.

* These are FAMILY logins. The school also issues its principal's and staff's
  logins, so "this school issued it" alone let Student Logins type the
  principal's email, link the principal's login to a pupil and reset its
  password. Every create and reset here says ``family_only``, and auth refuses
  a login that holds any role but student and parent, anywhere; linking also
  checks this school's memberships itself (``assert_family_login``).
"""

from __future__ import annotations

import logging
import os
import re
import secrets
import uuid

import httpx
from skolar_common.exceptions import (
    AppError,
    ConflictError,
    ForbiddenError,
    NotFoundError,
    ValidationError,
)
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.settings import get_settings

log = logging.getLogger(__name__)

_DOMAINS = {"parent": "parents.skolarbot.com", "student": "students.skolarbot.com"}


def _auth_base() -> str:
    """Where auth-service listens. One process locally, so this is ourselves."""
    return (os.getenv("AUTH_SERVICE_URL") or "http://localhost:8000").rstrip("/")


async def auth_post(path: str, payload: dict) -> dict:
    """POST to auth-service /internal, passing its refusals on with their reason."""
    token = get_settings().internal_service_token
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            f"{_auth_base()}/internal{path}", json=payload,
            headers={"X-Internal-Token": token},
        )
    if resp.status_code < 400:
        return resp.json()
    try:
        message = (resp.json().get("error") or {}).get("message")
    except ValueError:
        message = None
    log.warning(
        "auth internal call refused (%s): %s %s", path, resp.status_code, (message or "")[:200],
    )
    if resp.status_code == 403:
        raise ForbiddenError(message or "This login can't be changed from here.")
    if resp.status_code == 409:
        raise ConflictError(message or "The login changed; reload and try again.")
    if resp.status_code == 404:
        raise NotFoundError(message or "No such login.")
    raise AppError("The login service refused that request. Try again.")


def made_up_address(kind: str, stem: str, school_id: str) -> str:
    """A sign-in address for someone with no email, unique to this school."""
    clean = re.sub(r"[^a-z0-9.-]+", "-", stem.lower()).strip(".-") or "x"
    school = str(school_id).replace("-", "")[:8]
    return f"{kind}.{clean}.{school}@{_DOMAINS[kind]}"


async def create_login(
    *, email: str, password: str, full_name: str, school_id: str, made_up: bool,
) -> dict:
    """Create a login issued by ``school_id``. Returns {"id", "email", "existed"}.

    A real email that already has a login is returned as it is (the same parent
    may have children at two schools; their password is not touched), unless
    that login holds a staff or principal role: auth refuses it (409). A
    made-up address must be new: if it is taken, a random suffix is added
    rather than linking this person to whoever holds it.
    """
    address = email
    for _ in range(4):
        created = await auth_post("/users", {
            "email": address, "password": password, "full_name": full_name,
            "school_id": str(school_id), "family_only": True,
        })
        if not (made_up and created.get("existed")):
            return {"id": created["id"], "email": address, "existed": bool(created.get("existed"))}
        local, _, domain = email.partition("@")
        address = f"{local}.{secrets.token_hex(2)}@{domain}"
    raise ConflictError("Could not make a free sign-in address; try again.")


async def reset_password(*, user_id: str, email: str | None, password: str, school_id: str) -> None:
    """Reset a family login this school issued (auth refuses anyone else's, and
    any login that also holds a staff or principal role)."""
    await auth_post("/users/set-password", {
        "user_id": str(user_id), "email": email, "password": password,
        "school_id": str(school_id), "family_only": True,
    })


#: The roles a pupil's or a family's login holds; all these routes ever grant.
FAMILY_ROLES: tuple[str, ...] = ("student", "parent")
#: The roles an employee's login is given for their staff record (tenancy's
#: provision-member). Not the principal's: no staff record speaks for that
#: login, so deleting or editing one never reaches it.
STAFF_ROLES: tuple[str, ...] = ("accountant", "hr", "staff", "teacher")

STAFF_LOGIN_TAKEN = (
    "This email already signs in to this school as staff, so it can't also be "
    "used as a student or parent login. Use a different email address."
)


async def assert_family_login(db: AsyncSession, user_id: object, school_id: object) -> None:
    """Refuse to link a pupil or a family to a login that holds any other role here.

    auth checks the same across every school (``family_only``); this is the
    school's own memberships, read before anything is linked, so a login that
    signs in here as a teacher or as the principal is never tied to a pupil's
    record even if auth answered from an older build.
    """
    row = (await db.execute(
        text(
            "SELECT role FROM memberships WHERE user_id = :u AND school_id = :s "
            "AND role <> ALL(CAST(:fam AS text[])) LIMIT 1"
        ),
        {"u": uuid.UUID(str(user_id)), "s": uuid.UUID(str(school_id)), "fam": list(FAMILY_ROLES)},
    )).first()
    if row is not None:
        raise ConflictError(STAFF_LOGIN_TAKEN)


async def member_login(
    db: AsyncSession, user_id: object, school_id: object, *, record_id: object = None,
) -> uuid.UUID | None:
    """A ``user_id`` sent in a request body, accepted only if it is this school's
    and no other record's.

    Staff, pupil and guardian records carry the login they sign in with. The
    screens send one they have just made a member of this school (tenancy
    provision-member), but the field is the caller's to fill: any login on the
    platform could be named, tying another school's teacher or parent to this
    school's record. Such a login can't enter this school without a membership,
    but the link would still steer messages, fee receipts and "reset password"
    at someone the school does not hold. So the login must already be a member
    here; anything else is refused.

    Nor may it already be another record's here (``record_id`` is the record
    being edited, which may keep its own). A staff or pupil record pointed at
    the principal's login, or a colleague's, made that login the record's:
    deleting the record removed it, and editing the record's email moved it.
    """
    if user_id in (None, ""):
        return None
    try:
        uid = uuid.UUID(str(user_id))
    except ValueError as exc:
        raise ValidationError("user_id is not a valid id.") from exc
    found = (await db.execute(
        text("SELECT 1 FROM memberships WHERE user_id = :u AND school_id = :s LIMIT 1"),
        {"u": uid, "s": uuid.UUID(str(school_id))},
    )).first()
    if found is None:
        raise ForbiddenError("That login is not a member of this school.")
    other = (await db.execute(
        text(
            "SELECT kind, first_name, last_name FROM ("
            " SELECT 'an employee' AS kind, id, user_id, first_name, last_name FROM staff"
            " UNION ALL SELECT 'a student', id, user_id, first_name, last_name FROM students"
            " UNION ALL SELECT 'a parent', id, user_id, first_name, last_name FROM guardians"
            ") AS linked WHERE user_id = :u "
            "AND (CAST(:r AS uuid) IS NULL OR id <> CAST(:r AS uuid)) LIMIT 1"
        ),
        {"u": uid, "r": str(record_id) if record_id else None},
    )).first()
    if other is not None:
        name = f"{other[1] or ''} {other[2] or ''}".strip()
        raise ConflictError(
            f"That login already belongs to {other[0]}{f' ({name})' if name else ''}. "
            "Each record needs its own login."
        )
    return uid


__all__ = [
    "FAMILY_ROLES",
    "STAFF_ROLES",
    "assert_family_login",
    "auth_post",
    "create_login",
    "made_up_address",
    "member_login",
    "reset_password",
]
