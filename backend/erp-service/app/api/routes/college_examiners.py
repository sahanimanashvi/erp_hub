"""College examiners: who sets, examines, evaluates and moderates each course's exam.

For an exam session ("End-semester, November 2026") each course gets its appointments:
paper setter, internal examiner, external examiner, evaluator and moderator. An
appointee is a staff member or someone from outside the college; an external examiner
is always from outside. The moderator reviews the paper, so they cannot be the one who
set it. A staff member is notified of each duty, sees it in the staff portal, and
accepts or declines it there; the office tracks the rest (completed, the fee agreed).
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError, ValidationError
from skolar_common.notify import notify_users
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import my_staff_id
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require

router = APIRouter(prefix="/api/erp/college/examiners", tags=["college-examiners"])

_view = require(Permission.ERP_READ)
_edit = require(Permission.ERP_MANAGE)

ROLES = {"paper_setter": "Paper setter", "internal_examiner": "Internal examiner", "external_examiner": "External examiner",
         "evaluator": "Evaluator", "moderator": "Moderator"}

_SQL = ("SELECT e.id::text AS id, e.session, e.course_id::text AS course_id, c.code, c.title, c.semester_no, p.name AS programme, e.role, "
        "e.staff_id::text AS staff_id, s.first_name, s.last_name, s.user_id, e.external_name, e.institution, e.email, e.phone, e.status, e.fee, e.notes "
        "FROM college_examiners e JOIN college_courses c ON c.id = e.course_id JOIN college_programmes p ON p.id = c.programme_id "
        "LEFT JOIN staff s ON s.id = e.staff_id ")


def _out(r: Any) -> dict:
    return {"id": r.id, "session": r.session, "course_id": r.course_id, "code": r.code, "title": r.title, "semester_no": r.semester_no,
            "programme": r.programme, "role": r.role, "role_label": ROLES[r.role], "staff_id": r.staff_id,
            "name": f"{r.first_name} {r.last_name or ''}".strip() if r.staff_id else r.external_name,
            "external": r.staff_id is None, "institution": r.institution, "email": r.email, "phone": r.phone, "status": r.status,
            "fee": float(r.fee) if r.fee is not None else None, "notes": r.notes}


async def _one(db: AsyncSession, examiner_id: str) -> Any:
    r = (await db.execute(text(_SQL + "WHERE e.id = CAST(:i AS uuid)"), {"i": examiner_id})).first()
    if r is None:
        raise NotFoundError("Appointment not found")
    return r


@router.get("/sessions")
async def sessions(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    rows = (await db.execute(text(
        "SELECT session, count(*) AS appointments, count(DISTINCT course_id) AS courses, max(created_at) AS latest FROM college_examiners "
        "GROUP BY session ORDER BY latest DESC"))).all()
    return [{"session": r.session, "appointments": r.appointments, "courses": r.courses} for r in rows]


@router.get("")
async def list_examiners(session: str, _: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    rows = (await db.execute(text(_SQL + "WHERE e.session = :s ORDER BY p.name, c.semester_no, c.code, e.role"), {"s": session})).all()
    return [_out(r) for r in rows]


class ExternalIn(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    institution: str | None = Field(default=None, max_length=200)
    email: str | None = Field(default=None, max_length=160)
    phone: str | None = Field(default=None, max_length=30)


class AppointIn(BaseModel):
    session: str = Field(min_length=3, max_length=120)
    course_id: str
    role: str = Field(pattern=r"^(paper_setter|internal_examiner|external_examiner|evaluator|moderator)$")
    staff_id: str | None = None
    external: ExternalIn | None = None
    fee: Decimal | None = Field(default=None, ge=0, le=1_000_000)
    notes: str | None = Field(default=None, max_length=300)


@router.post("", status_code=status.HTTP_201_CREATED)
async def appoint(body: AppointIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    if (body.staff_id is None) == (body.external is None):
        raise ValidationError("Choose a staff member or enter an examiner from outside, not both")
    if body.role == "external_examiner" and body.staff_id:
        raise ValidationError("An external examiner comes from outside the college")
    course = (await db.execute(text("SELECT code, title FROM college_courses WHERE id = CAST(:c AS uuid)"), {"c": body.course_id})).first()
    if course is None:
        raise NotFoundError("Course not found")
    session = body.session.strip()
    if body.staff_id:
        st = (await db.execute(text("SELECT user_id, first_name FROM staff WHERE id = CAST(:s AS uuid) AND status = 'active'"), {"s": body.staff_id})).first()
        if st is None:
            raise ValidationError("Only active staff can be appointed")
    # Same person twice in one role, or reviewing (moderating) the paper they set.
    who = "e.staff_id = CAST(:p AS uuid)" if body.staff_id else "lower(e.external_name) = lower(:p)"
    person = body.staff_id or body.external.name.strip()  # type: ignore[union-attr]
    taken = (await db.execute(text(
        f"SELECT e.role FROM college_examiners e WHERE e.session = :s AND e.course_id = CAST(:c AS uuid) AND {who}"),
        {"s": session, "c": body.course_id, "p": person})).scalars().all()
    if body.role in taken:
        raise ConflictError(f"Already appointed {ROLES[body.role].lower()} for {course.code} in this session")
    if {body.role, *taken} >= {"paper_setter", "moderator"}:
        raise ValidationError("The moderator reviews the paper, so they cannot also set it")
    sid = active_school_id(principal)
    ext = body.external
    eid = (await db.execute(text(
        "INSERT INTO college_examiners (school_id, session, course_id, role, staff_id, external_name, institution, email, phone, fee, notes, created_by) "
        "VALUES (:sc, :s, CAST(:c AS uuid), :r, CAST(:st AS uuid), :n, :i, :e, :ph, :f, :no, :u) RETURNING id::text"),
        {"sc": sid, "s": session, "c": body.course_id, "r": body.role, "st": body.staff_id, "n": ext.name.strip() if ext else None,
         "i": (ext.institution or "").strip() or None if ext else None, "e": (ext.email or "").strip() or None if ext else None,
         "ph": (ext.phone or "").strip() or None if ext else None, "f": body.fee, "no": (body.notes or "").strip() or None, "u": principal.user_id})).scalar_one()
    r = await _one(db, eid)
    if r.user_id:
        await notify_users(db, school_id=sid, user_ids=[r.user_id], kind="exam_duty", title=f"Exam duty: {ROLES[body.role]} for {course.code}",
                           body=f"{course.code} {course.title}, {session}. Accept or decline it under College > Exam Duties.", reference_id=eid, exclude=principal.user_id)
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.examiner_appointed", entity_type="college_examiner",
                       entity_id=eid, summary=f"{_out(r)['name']}: {ROLES[body.role].lower()} for {course.code}, {session}")
    return _out(r)


class UpdateIn(BaseModel):
    status: str | None = Field(default=None, pattern=r"^(invited|accepted|declined|completed)$")
    fee: Decimal | None = Field(default=None, ge=0, le=1_000_000)
    notes: str | None = Field(default=None, max_length=300)


@router.patch("/{examiner_id}")
async def update(examiner_id: str, body: UpdateIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    await _one(db, examiner_id)
    fields = body.model_dump(exclude_unset=True)
    if not fields:
        raise ValidationError("Nothing to change")
    sets = ", ".join(f"{k} = :{k}" for k in fields)
    await db.execute(text(f"UPDATE college_examiners SET {sets}, updated_at = now() WHERE id = CAST(:i AS uuid)"), {**fields, "i": examiner_id})
    r = await _one(db, examiner_id)
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="college.examiner_updated", entity_type="college_examiner",
                       entity_id=examiner_id, summary=f"{_out(r)['name']}, {r.code}: " + ", ".join(f"{k} {v}" for k, v in fields.items()))
    return _out(r)


@router.delete("/{examiner_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove(examiner_id: str, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> None:
    r = await _one(db, examiner_id)
    await db.execute(text("DELETE FROM college_examiners WHERE id = CAST(:i AS uuid)"), {"i": examiner_id})
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="college.examiner_removed", entity_type="college_examiner",
                       entity_id=examiner_id, summary=f"{_out(r)['name']} no longer {ROLES[r.role].lower()} for {r.code}, {r.session}")


@router.get("/mine")
async def my_duties(principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    staff_id = await my_staff_id(principal, db)
    if staff_id is None:
        return []
    rows = (await db.execute(text(_SQL + "WHERE e.staff_id = CAST(:s AS uuid) ORDER BY e.created_at DESC"), {"s": staff_id})).all()
    return [_out(r) for r in rows]


class RespondIn(BaseModel):
    accept: bool


@router.post("/{examiner_id}/respond")
async def respond(examiner_id: str, body: RespondIn, principal: Principal = Depends(current_principal),
                  db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """The appointed staff member accepts or declines their own duty."""
    r = await _one(db, examiner_id)
    if r.staff_id is None or r.staff_id != await my_staff_id(principal, db):
        raise ForbiddenError("This duty is not yours")
    if r.status == "completed":
        raise ConflictError("This duty is already completed")
    new = "accepted" if body.accept else "declined"
    await db.execute(text("UPDATE college_examiners SET status = :s, updated_at = now() WHERE id = CAST(:i AS uuid)"), {"s": new, "i": examiner_id})
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="college.examiner_responded", entity_type="college_examiner",
                       entity_id=examiner_id, summary=f"{_out(r)['name']} {new} {ROLES[r.role].lower()} for {r.code}")
    return _out(await _one(db, examiner_id))
