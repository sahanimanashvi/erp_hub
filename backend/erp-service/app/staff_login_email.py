"""An employee's login follows their email (Principal TEST 2 BUG-045).

Sign-in is by email, and the login lives in auth-service. Editing an
employee's email on Employee Search changed only the staff row, so the
employee went on signing in with the old address and Login Details still
showed it. When the email of a staff record that is linked to a login
(``staff.user_id``) changes, the login is moved to the new address too,
through auth-service's internal ``/internal/users/change-email`` (internal
token, like every other erp -> auth call).

Moved only when the login is this record's own: the record is linked to it
(``staff.user_id``), it is a member of the active school and its address is
the one the record carried (its email, login email or user name). An address
that already belongs to another login is refused, with nothing saved.
Addresses are lowercased, as auth stores them.

Moving a login's address is taking it over: whoever controls the new address
can use "Forgot password". So two things the move used to allow are refused:

* A record with no ``user_id`` used to move whichever member login carried the
  record's address (round 6). The office types that address, so HR could add
  an employee with the principal's (or a colleague's) email, edit it, and own
  that login. An unlinked record now moves nothing; its login is linked when
  the principal issues one (Login Details).
* A login that holds any role here besides an employee's (the principal's own
  login, which their staff record is linked to, or a teacher who is also a
  parent) is moved only by the principal. auth checks the same across every
  school (``allowed_roles``).
"""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass

import httpx
from skolar_common.exceptions import AppError, ConflictError, ForbiddenError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.school_logins import STAFF_ROLES
from app.settings import get_settings

log = logging.getLogger("skolar.staff_login_email")


@dataclass(frozen=True)
class LoginMove:
    user_id: str
    current: str
    new: str
    # The school asking. auth-service moves a login only for the school that
    # issued it and while no other school uses it (auth app/login_owner.py).
    school_id: str
    # The roles the login may hold, in any school, for auth to move it: an
    # employee's, unless the principal asks (None: no limit).
    allowed_roles: tuple[str, ...] | None = STAFF_ROLES


def _clean(v) -> str:
    return v.strip().lower() if isinstance(v, str) else ""


def record_addresses(row) -> set[str]:
    """Every address this record has carried for its login."""
    p = getattr(row, "profile", None) or {}
    return {a for a in (_clean(getattr(row, "email", None)), _clean(p.get("loginEmail")), _clean(p.get("username"))) if "@" in a}


async def plan_login_email_change(
    db: AsyncSession, row, sent_email, school_id: str, *, by_principal: bool = False,
) -> LoginMove | None:
    """The login change an email edit calls for, or None. Raises when the new
    address belongs to another login, and (unless ``by_principal``) when the
    login holds a role here that is not an employee's. Run before the edit is
    applied: it reads the record's old addresses."""
    new = _clean(sent_email)
    if not new:
        return None
    if getattr(row, "user_id", None) is None:
        return None
    uid = str(row.user_id)
    login = (await db.execute(
        text("SELECT email FROM users WHERE id = CAST(:u AS uuid)"), {"u": uid}
    )).first()
    if login is None:
        return None
    current = _clean(login[0])
    if new == current or current not in record_addresses(row):
        return None
    roles = set((await db.execute(text(
        "SELECT role FROM memberships WHERE user_id = CAST(:u AS uuid) AND school_id = CAST(:s AS uuid)"
    ), {"u": uid, "s": str(school_id)})).scalars().all())
    if not roles:
        return None
    other_roles = sorted(roles - set(STAFF_ROLES))
    if other_roles and not by_principal:
        raise ForbiddenError(
            f"This employee's login is also the {' and '.join(other_roles)} login here, "
            "so only the principal can change its sign-in email."
        )
    taken = await db.scalar(text(
        "SELECT 1 FROM users WHERE lower(email) = :e AND id <> CAST(:u AS uuid) LIMIT 1"
    ), {"e": new, "u": uid})
    if taken:
        raise ConflictError(f"{new} already belongs to another login. Use a different email.")
    return LoginMove(
        user_id=uid, current=current, new=new, school_id=str(school_id),
        allowed_roles=None if by_principal else STAFF_ROLES,
    )


def apply_login_move(row, move: LoginMove) -> None:
    """The record says what the employee now signs in with: Login Details reads it."""
    row.email = move.new
    profile = dict(row.profile or {})
    profile["loginEmail"] = move.new
    # A user name that is an address is the sign-in email under another key.
    if not _clean(profile.get("username")) or "@" in str(profile.get("username")):
        profile["username"] = move.new
    row.profile = profile


def _auth_base() -> str:
    """Where auth-service listens. One process locally, so this is ourselves."""
    return (os.getenv("AUTH_SERVICE_URL") or "http://localhost:8000").rstrip("/")


def _message(resp: httpx.Response) -> str:
    try:
        body = resp.json()
    except ValueError:
        return ""
    err = body.get("error") if isinstance(body, dict) else None
    if isinstance(err, dict) and err.get("message"):
        return str(err["message"])
    return str(body.get("detail") or "") if isinstance(body, dict) else ""


async def move_login_email(move: LoginMove) -> None:
    """Ask auth-service to move the login. Raises (so the staff edit rolls back) if it won't."""
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            f"{_auth_base()}/internal/users/change-email",
            json={
                "user_id": move.user_id, "current_email": move.current, "new_email": move.new,
                "school_id": move.school_id,
                "allowed_roles": None if move.allowed_roles is None else list(move.allowed_roles),
            },
            headers={"X-Internal-Token": get_settings().internal_service_token},
        )
    if resp.status_code == 403:
        # Not this school's login to change (shared with another school, or
        # issued elsewhere): auth's message says which.
        raise ForbiddenError(_message(resp) or "This login can't be changed from this school.")
    if resp.status_code == 409:
        raise ConflictError(_message(resp) or f"The login could not be moved to {move.new}.")
    if resp.status_code >= 400:
        log.error("auth change-email failed (%s): %s", resp.status_code, resp.text[:300])
        raise AppError("The login service could not change the sign-in email, so nothing was saved. Try again.")
