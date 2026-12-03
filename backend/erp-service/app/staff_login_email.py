"""An employee's login follows their email (Principal TEST 2 BUG-045).

Sign-in is by email, and the login lives in auth-service. Editing an
employee's email on Employee Search changed only the staff row, so the
employee went on signing in with the old address and Login Details still
showed it. When the email of a staff record that is linked to a login
(``staff.user_id``) changes, the login is moved to the new address too,
through auth-service's internal ``/internal/users/change-email`` (internal
token, like every other erp -> auth call).

Moved only when the login is this record's own: it is a member of the active
school and its address is the one the record carried (its email, login email
or user name). A record linked to some other login is left as it was. An
address that already belongs to another login is refused, with nothing saved.
Addresses are lowercased, as auth stores them.

A record with no ``user_id`` still has a login when it was made outside Add
Employee (Login Details > Generate new password, Members, an import): that
login is found by the record's own address, among this school's members, as
deleting an employee already finds it (people._purge_logins). Only one login
may match; two is ambiguous and nothing is moved (round 6).
"""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass

import httpx
from skolar_common.exceptions import AppError, ConflictError, ForbiddenError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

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


def _clean(v) -> str:
    return v.strip().lower() if isinstance(v, str) else ""


def record_addresses(row) -> set[str]:
    """Every address this record has carried for its login."""
    p = getattr(row, "profile", None) or {}
    return {a for a in (_clean(getattr(row, "email", None)), _clean(p.get("loginEmail")), _clean(p.get("username"))) if "@" in a}


async def plan_login_email_change(db: AsyncSession, row, sent_email, school_id: str) -> LoginMove | None:
    """The login change an email edit calls for, or None. Raises when the new
    address belongs to another login. Run before the edit is applied: it reads
    the record's old addresses."""
    new = _clean(sent_email)
    if not new:
        return None
    uid = str(row.user_id) if getattr(row, "user_id", None) is not None else await _login_by_address(db, row, school_id)
    if uid is None:
        return None
    login = (await db.execute(
        text("SELECT email FROM users WHERE id = CAST(:u AS uuid)"), {"u": uid}
    )).first()
    if login is None:
        return None
    current = _clean(login[0])
    if new == current or current not in record_addresses(row):
        return None
    member = await db.scalar(text(
        "SELECT 1 FROM memberships WHERE user_id = CAST(:u AS uuid) AND school_id = CAST(:s AS uuid) LIMIT 1"
    ), {"u": uid, "s": str(school_id)})
    if not member:
        return None
    taken = await db.scalar(text(
        "SELECT 1 FROM users WHERE lower(email) = :e AND id <> CAST(:u AS uuid) LIMIT 1"
    ), {"e": new, "u": uid})
    if taken:
        raise ConflictError(f"{new} already belongs to another login. Use a different email.")
    return LoginMove(user_id=uid, current=current, new=new, school_id=str(school_id))


async def _login_by_address(db: AsyncSession, row, school_id: str) -> str | None:
    """The login of a record that was never linked to one: the one member of
    this school signing in with an address the record carries, else None."""
    addresses = sorted(record_addresses(row))
    if not addresses:
        return None
    found = (await db.execute(text(
        "SELECT DISTINCT u.id::text FROM users u JOIN memberships m ON m.user_id = u.id "
        "WHERE lower(u.email) = ANY(:e) AND m.school_id = CAST(:s AS uuid) LIMIT 2"
    ), {"e": addresses, "s": str(school_id)})).all()
    return str(found[0][0]) if len(found) == 1 else None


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
