"""Student logins — giving a pupil their own Student Portal account.

A student's login could only ever be made at the moment of admission, by typing
an e-mail into the full admission form: ``admitStudent`` provisions the account
and passes ``user_id`` into the create call. Every other way a student arrives —
enrolling an applicant from the pipeline, a bulk import, an admission saved
without an address — produced a child with ``students.user_id`` null and no way
back. ``StudentUpdate`` does not carry ``user_id`` (it must not: a client that
could set it could point a pupil at anyone's account), so nothing in either
portal could repair it. This is that way back.

It is the parent-login route's sibling, and does the same three things:

1. a login in auth-service, created through the internal service API;
2. ``students.user_id`` pointing at it, which is what the Student Portal's
   "my record" queries resolve through;
3. an ACTIVE membership of this school with role ``student``, which is what the
   context switch checks before letting them in.

The password is the one the school typed, or one generated here, and is
returned once, to be handed over. Nothing stores it: auth keeps a hash, and
this service keeps neither.
"""

from __future__ import annotations

import logging
import secrets
import uuid

import httpx
from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from skolar_common.exceptions import AppError, ConflictError, NotFoundError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.models import Student
from app.settings import get_settings
from app.student_access import membership_status_for

log = logging.getLogger("skolar.student_logins")

router = APIRouter(prefix="/api/erp/student-logins", tags=["student-logins"])

_manage = require(Permission.ERP_MANAGE)


# A pupil types this on a phone, often with a teacher reading it out, so it is a
# word and four digits ("Maple@4821") — the shape staff passwords already take
# (tenancy's _temp_password) — not a 12-character random string.
_PW_WORDS = ("Maple", "River", "Cedar", "Falcon", "Orbit", "Lotus", "Comet", "Harbor",
             "Willow", "Summit", "Pebble", "Meadow", "Tiger", "Sparrow", "Coral", "Amber")


def _temp_password() -> str:
    return f"{secrets.choice(_PW_WORDS)}@{1000 + secrets.randbelow(9000)}"


class StudentLoginCreate(BaseModel):
    student_id: str
    # Optional override; otherwise the address already on the student's record,
    # else one derived from the admission number.
    email: str | None = Field(default=None, max_length=320)
    # Optional: the password the school wants the student to start with.
    # Left out, one is generated.
    password: str | None = Field(default=None, min_length=6, max_length=128)


class StudentPasswordSet(BaseModel):
    # Optional, as above: a typed password, or a generated one when left out.
    password: str | None = Field(default=None, min_length=6, max_length=128)


class StudentLoginCreated(BaseModel):
    student_id: str
    student_name: str
    username: str
    # Shown once, on the screen that asked for it. Nothing stores it in clear.
    password: str
    existed: bool = False


def _auth_base() -> str:
    """Where auth-service listens. One process locally, so this is ourselves."""
    import os

    return (os.getenv("AUTH_SERVICE_URL") or "http://localhost:8000").rstrip("/")


async def _auth_post(path: str, payload: dict) -> dict:
    token = get_settings().internal_service_token
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            f"{_auth_base()}/internal{path}", json=payload,
            headers={"X-Internal-Token": token},
        )
    if resp.status_code >= 400:
        log.error("auth internal call failed (%s): %s", path, resp.text[:300])
        raise AppError("The login service refused to create that account. Try again.")
    return resp.json()


def _full(s: Student) -> str:
    return f"{s.first_name or ''} {s.last_name or ''}".strip()


def _recorded_email(s: Student) -> str:
    """The address the student's record already carries, if any."""
    profile = s.profile or {}
    for key in ("loginEmail", "email", "studentEmail"):
        value = str(profile.get(key) or "").strip()
        if value:
            return value.lower()
    return ""


async def _taken_by(db: AsyncSession, email: str, student: Student) -> str | None:
    """Who already signs in with this address in this school, if anybody.

    A child's record usually carries the address the FAMILY gave at enquiry, and
    the parent login is made from that same address. Creating the student login
    from it did not make an account — auth answers "existed" and hands back the
    parent's — so the two shared one login, one portal each, with no way to tell
    them apart.
    """
    row = (await db.execute(text(
        "SELECT first_name, last_name FROM guardians "
        "WHERE lower(email) = :email AND user_id IS NOT NULL LIMIT 1"
    ), {"email": email})).first()
    if row:
        name = f"{row[0] or ''} {row[1] or ''}".strip() or "a parent"
        return f"the parent login for {name}"
    row = (await db.execute(text(
        "SELECT first_name, last_name FROM students "
        "WHERE id <> :sid AND user_id IS NOT NULL "
        "AND lower(coalesce(profile->>'loginEmail', '')) = :email LIMIT 1"
    ), {"sid": str(student.id), "email": email})).first()
    if row:
        name = f"{row[0] or ''} {row[1] or ''}".strip() or "another student"
        return f"the student login for {name}"
    return None


async def _student(db: AsyncSession, student_id: str) -> Student:
    row = (await db.execute(select(Student).where(Student.id == student_id))).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Student not found")
    return row


@router.post("", response_model=StudentLoginCreated, status_code=status.HTTP_201_CREATED)
async def create_student_login(
    body: StudentLoginCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentLoginCreated:
    school_id = active_school_id(principal)
    student = await _student(db, body.student_id)
    # A second account for the same child splits their history in two and leaves
    # them guessing which one to sign in with.
    if student.user_id:
        raise ConflictError(
            f"{_full(student)} already has a student login"
            f"{f' ({_recorded_email(student)})' if _recorded_email(student) else ''}. "
            "Use Generate new password to issue a new password instead."
        )

    email = (body.email or "").strip().lower()
    if email:
        # An address the school typed in is a choice, so a clash is an error
        # rather than something to work around silently.
        taken = await _taken_by(db, email, student)
        if taken:
            raise ConflictError(
                f"{email} is already {taken}. Give the student their own e-mail "
                "address, or leave it blank and one will be made for them."
            )
    else:
        email = _recorded_email(student)
        if email and await _taken_by(db, email, student):
            email = ""  # the family's address, already spoken for — make one
    if not email:
        # No address of their own — most pupils have none. A deterministic
        # school-local address keeps the account provisionable now and
        # re-pointable later, exactly as parent logins do.
        stem = (student.admission_no or str(student.id)[:8]).lower().replace("/", "-")
        # Not a .local / .invalid domain: those are reserved names and the
        # address validator in auth refuses them outright, so the login could
        # not be created at all for a pupil with no e-mail — which is most of
        # them. The platform's own domain is a real one; nobody reads the
        # mailbox, and none is needed, because this is an identifier to sign in
        # with and the password is handed over in person.
        email = f"student.{stem}@students.skolarbot.com"
    password = body.password or _temp_password()

    created = await _auth_post("/users", {
        "email": email, "password": password, "full_name": _full(student) or "Student",
    })
    user_id = created["id"]
    student.user_id = uuid.UUID(user_id)
    profile = dict(student.profile or {})
    profile["loginEmail"] = email
    student.profile = profile

    # A student who is no longer active gets a login that cannot open the school
    # yet: Mark active opens it (XP-079).
    await db.execute(text(
        "INSERT INTO memberships (school_id, user_id, role, status) "
        "VALUES (:sid, :uid, 'student', :st) "
        "ON CONFLICT (user_id, school_id, role) DO UPDATE SET status = :st"
    ), {"sid": str(school_id), "uid": user_id, "st": membership_status_for(student.status)})
    name = _full(student)
    await db.commit()
    return StudentLoginCreated(
        student_id=str(body.student_id), student_name=name,
        username=email, password=password, existed=bool(created.get("existed")),
    )


@router.post("/{student_id}/reset-password", response_model=StudentLoginCreated)
async def reset_student_password(
    student_id: str,
    body: StudentPasswordSet | None = None,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentLoginCreated:
    student = await _student(db, student_id)
    email = _recorded_email(student)
    if not student.user_id or not email:
        raise AppError("This student has no login yet. Create one first.")
    password = (body.password if body else None) or _temp_password()
    await _auth_post("/users/set-password", {"email": email, "password": password})
    return StudentLoginCreated(
        student_id=str(student_id), student_name=_full(student),
        username=email, password=password, existed=True,
    )
