"""Parent logins — provisioning and managing a family's Parent Portal account.

Mobile App > Create Parent Login and Parent Login Manage both shipped as search
screens over the student roster with buttons that changed a React `Set`. "Create
Login" invented a username, said "created ✓" and provisioned nothing; "Disable"
greyed a badge that came back on reload. A school that had handed those
usernames to parents had handed out nothing.

What a parent login actually is, and therefore what this does:

1. a login in auth-service (e-mail + password), created through the internal
   service API — the same door tenancy uses to provision a School Admin;
2. ``guardians.user_id`` pointing at it, which is what makes the Parent Portal's
   "my children" query resolve;
3. an ACTIVE membership of this school with role ``parent`` — the context switch
   refuses anything else, so this row is what "enabled" means.

Disabling suspends the membership rather than deleting anything: the family keeps
its history, the account simply stops being able to enter the school. That is
also why disable is reversible and delete is not offered here.
"""

from __future__ import annotations

import logging
import secrets
import uuid

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common.exceptions import AppError, ConflictError, NotFoundError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.models import Guardian, Section, SchoolClass, Student, StudentGuardian
from app.school_logins import assert_family_login, create_login, made_up_address, reset_password

log = logging.getLogger("skolar.parent_logins")

router = APIRouter(prefix="/api/erp/parent-logins", tags=["parent-logins"])

_manage = require(Permission.ERP_MANAGE)


class ParentLoginRow(BaseModel):
    student_id: str
    student_name: str
    admission_no: str | None = None
    class_name: str | None = None
    section_name: str | None = None
    guardian_id: str | None = None
    guardian_name: str | None = None
    relation: str | None = None
    phone: str | None = None
    # The login's e-mail — the username a parent signs in with.
    username: str | None = None
    has_login: bool = False
    is_active: bool = False


class ParentLoginCreate(BaseModel):
    student_id: str
    # Optional override; otherwise derived from the guardian's own e-mail, or
    # generated from the admission number when the family has none on file.
    email: str | None = Field(default=None, max_length=320)


class ParentLoginCreated(BaseModel):
    guardian_id: str
    guardian_name: str
    username: str
    # Shown once, on the screen that created it. Nothing stores it in clear.
    # None when an existing login was linked: its owner keeps their password.
    password: str | None = None
    existed: bool = False


class ParentLoginUpdate(BaseModel):
    is_active: bool


class MessageOut(BaseModel):
    message: str




def _full(first: str | None, last: str | None) -> str:
    return f"{first or ''} {last or ''}".strip()


async def _primary_guardian(db: AsyncSession, student_id: uuid.UUID) -> Guardian | None:
    """The guardian a parent login belongs to — the primary one, else any."""
    rows = list((await db.execute(
        select(Guardian, StudentGuardian.is_primary)
        .join(StudentGuardian, StudentGuardian.guardian_id == Guardian.id)
        .where(StudentGuardian.student_id == student_id)
        .order_by(StudentGuardian.is_primary.desc(), Guardian.created_at.asc())
    )).all())
    return rows[0][0] if rows else None


async def _membership_active(db: AsyncSession, school_id: str, user_id) -> bool:
    row = (await db.execute(text(
        "SELECT status FROM memberships WHERE school_id = :sid AND user_id = :uid "
        "AND role = 'parent' LIMIT 1"
    ), {"sid": str(school_id), "uid": str(user_id)})).first()
    return bool(row) and row[0] == "active"


@router.get("", response_model=list[ParentLoginRow])
async def list_parent_logins(
    class_id: str | None = None,
    phone: str | None = None,
    limit: int = Query(default=200, ge=1, le=500),
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[ParentLoginRow]:
    """One row per student, saying whether their family can sign in and whether
    that login is still enabled.

    The Parent App Logins management screen, so it needs what managing them
    needs (ERP_MANAGE). It asked only ERP_READ, which every teacher holds, with
    no class scope and no cap on ``limit``: any teacher could list every
    family's guardian name, phone and sign-in username in one call."""
    school_id = active_school_id(principal)
    stmt = (
        select(Student, Section, SchoolClass)
        .outerjoin(Section, Section.id == Student.section_id)
        .outerjoin(SchoolClass, SchoolClass.id == Section.class_id)
    )
    if class_id:
        stmt = stmt.where(Section.class_id == class_id)
    students = list((await db.execute(stmt.limit(limit))).all())

    # One pass for every guardian of the students on screen, rather than a query
    # per pupil — this screen is opened on a whole class.
    student_ids = [s.id for s, _sec, _cls in students]
    guardians: dict[uuid.UUID, Guardian] = {}
    if student_ids:
        for g, sid, is_primary in (await db.execute(
            select(Guardian, StudentGuardian.student_id, StudentGuardian.is_primary)
            .join(StudentGuardian, StudentGuardian.guardian_id == Guardian.id)
            .where(StudentGuardian.student_id.in_(student_ids))
            .order_by(StudentGuardian.is_primary.asc())
        )).all():
            guardians[sid] = g   # primary sorts last, so it wins

    active: dict[str, bool] = {}
    user_ids = [str(g.user_id) for g in guardians.values() if g.user_id]
    if user_ids:
        for row in (await db.execute(text(
            "SELECT user_id, status FROM memberships WHERE school_id = :sid "
            "AND role = 'parent' AND user_id = ANY(:uids)"
        ), {"sid": str(school_id), "uids": user_ids})).all():
            active[str(row[0])] = row[1] == "active"

    out: list[ParentLoginRow] = []
    for s, sec, cls in students:
        g = guardians.get(s.id)
        contact = (g.phone if g else None) or str((s.profile or {}).get("contact") or "") or None
        if phone and (not contact or phone.strip() not in contact):
            continue
        out.append(ParentLoginRow(
            student_id=str(s.id), student_name=_full(s.first_name, s.last_name),
            admission_no=s.admission_no,
            class_name=cls.name if cls else None, section_name=sec.name if sec else None,
            guardian_id=str(g.id) if g else None,
            guardian_name=_full(g.first_name, g.last_name) if g else None,
            relation=g.relation if g else None,
            phone=contact,
            username=(g.email if g and g.user_id else None),
            has_login=bool(g and g.user_id),
            is_active=bool(g and g.user_id and active.get(str(g.user_id), False)),
        ))
    return out


@router.post("", response_model=ParentLoginCreated, status_code=status.HTTP_201_CREATED)
async def create_parent_login(
    body: ParentLoginCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ParentLoginCreated:
    school_id = active_school_id(principal)
    student = (await db.execute(
        select(Student).where(Student.id == body.student_id)
    )).scalar_one_or_none()
    if student is None:
        raise NotFoundError("Student not found")
    guardian = await _primary_guardian(db, student.id)
    if guardian is None:
        raise AppError(
            "This student has no parent or guardian on record, so there is nobody "
            "to give a login to. Add a guardian on the student's profile first."
        )
    # A second login for the same family would split their history in two and
    # leave the parent guessing which one to use.
    if guardian.user_id:
        raise ConflictError(
            f"{_full(guardian.first_name, guardian.last_name)} already has a parent login"
            f"{f' ({guardian.email})' if guardian.email else ''}. Use Reset or Disable on their row "
            "in Parent Logins instead."
        )

    email = (body.email or guardian.email or "").strip().lower()
    made_up = not email
    if made_up:
        # No address on file. A made-up address unique to THIS school keeps the
        # account provisionable now and re-pointable later (app/school_logins.py
        # explains why it carries the school).
        # Not "@parents.local": .local is a reserved name, and the address
        # validator in auth refuses it — so a family with no e-mail on file, the
        # case this branch exists for, could never be given a login at all.
        stem = student.admission_no or str(student.id)[:8]
        email = made_up_address("parent", stem, str(school_id))
    password = secrets.token_urlsafe(9)

    created = await create_login(
        email=email, password=password,
        full_name=_full(guardian.first_name, guardian.last_name) or "Parent",
        school_id=str(school_id), made_up=made_up,
    )
    if created.get("existed"):
        # An existing login is linked only if it is a family's: a staff
        # member's or the principal's email typed here used to tie THEIR login
        # to this family, and Reset then set its password (app/school_logins.py).
        await assert_family_login(db, created["id"], school_id)
    email = created["email"]
    user_id = created["id"]
    guardian.user_id = uuid.UUID(user_id)
    if not guardian.email:
        guardian.email = email

    # Membership is tenancy's table, but there is one Postgres and
    # skolar_common.notify already reads it the same way. ON CONFLICT keeps a
    # retry idempotent instead of raising on the unique index.
    await db.execute(text(
        "INSERT INTO memberships (school_id, user_id, role, status) "
        "VALUES (:sid, :uid, 'parent', 'active') "
        "ON CONFLICT (user_id, school_id, role) DO UPDATE SET status = 'active'"
    ), {"sid": str(school_id), "uid": user_id})

    # An invoice must name somebody, so a fee raised before the family had a
    # login — the admission fee, every time, since enrolling comes first — was
    # addressed to the member of staff who raised it. Now that there is a payer
    # to address, hand this family's unsettled fees over. Settled ones keep the
    # name they were paid under: that is history, not a mistake.
    await db.execute(text(
        "UPDATE invoices SET recipient_user_id = :uid "
        "WHERE student_id IN (SELECT student_id FROM student_guardians WHERE guardian_id = :gid) "
        "AND status IN ('pending', 'unpaid', 'partial')"
    ), {"uid": user_id, "gid": str(guardian.id)})
    await db.commit()
    existed = bool(created.get("existed"))
    return ParentLoginCreated(
        guardian_id=str(guardian.id),
        guardian_name=_full(guardian.first_name, guardian.last_name),
        # An existing login (the family already signs in, e.g. for a child at
        # another school) keeps its own password: nothing to hand over.
        username=email, password=None if existed else password, existed=existed,
    )


@router.patch("/{guardian_id}", response_model=ParentLoginRow)
async def set_parent_login_state(
    guardian_id: str,
    body: ParentLoginUpdate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ParentLoginRow:
    """Enable or disable a family's access to this school.

    Suspends the membership rather than deleting the login: the context switch
    refuses a non-active membership, so a disabled parent cannot open the portal,
    and re-enabling is one click rather than a re-provision.
    """
    school_id = active_school_id(principal)
    guardian = (await db.execute(
        select(Guardian).where(Guardian.id == guardian_id)
    )).scalar_one_or_none()
    if guardian is None:
        raise NotFoundError("Guardian not found")
    if not guardian.user_id:
        raise AppError("This family has no parent login yet, so there is nothing to disable.")
    await db.execute(text(
        "UPDATE memberships SET status = :st WHERE school_id = :sid AND user_id = :uid "
        "AND role = 'parent'"
    ), {"st": "active" if body.is_active else "suspended",
        "sid": str(school_id), "uid": str(guardian.user_id)})
    # Read the link BEFORE the commit: the tenant session closes with the
    # transaction, so a query after it raises "can't operate on closed
    # transaction" and the caller sees a 500 for a change that did apply.
    link = (await db.execute(
        select(StudentGuardian).where(StudentGuardian.guardian_id == guardian.id).limit(1)
    )).scalar_one_or_none()
    await db.commit()

    return ParentLoginRow(
        student_id=str(link.student_id) if link else "",
        student_name="",
        guardian_id=str(guardian.id),
        guardian_name=_full(guardian.first_name, guardian.last_name),
        phone=guardian.phone, username=guardian.email,
        has_login=True, is_active=body.is_active,
    )


@router.post("/{guardian_id}/reset-password", response_model=ParentLoginCreated)
async def reset_parent_password(
    guardian_id: str,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ParentLoginCreated:
    guardian = (await db.execute(
        select(Guardian).where(Guardian.id == guardian_id)
    )).scalar_one_or_none()
    if guardian is None:
        raise NotFoundError("Guardian not found")
    if not guardian.user_id or not guardian.email:
        raise AppError("This family has no parent login yet.")
    password = secrets.token_urlsafe(9)
    # By the LINKED login's id, not the guardian's email: the email on the
    # record is editable by the school, so resetting "whoever has this email"
    # could reset anyone's account. auth also refuses a login this school did
    # not issue, or one another school uses.
    await reset_password(
        user_id=str(guardian.user_id), email=None, password=password,
        school_id=str(active_school_id(principal)),
    )
    return ParentLoginCreated(
        guardian_id=str(guardian.id),
        guardian_name=_full(guardian.first_name, guardian.last_name),
        username=guardian.email, password=password, existed=True,
    )
