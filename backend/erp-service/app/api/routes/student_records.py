"""Student records — one tenant-scoped endpoint behind six principal modules:
achievements, behaviour, discipline, medical-room, healthcare and co-curricular.
Records are filtered by ``kind``; each carries a student, a title, an optional
category/points, a date and a note.

Who may see what: staff holding ``student:read`` read achievements, activities,
behaviour and discipline, a teacher only for the sections they teach; the
medical and healthcare kinds need ``student:write`` (the principal, the office,
or an employee granted the Health module). Only ``student:write`` holders
record, edit or delete. A student reads their own achievements, a parent their
own child's — never medical, discipline or behaviour notes, and never another
child's.

A record is of something that has happened, so its date is never later than
today on the school's clock. A record may list papers that go with it (a doctor's
certificate on a healthcare entry); each is one of the student's own documents,
uploaded to their Document Files, so deleting the record leaves the file there.
"""

from __future__ import annotations

import uuid
from datetime import date

from fastapi import APIRouter, Depends, Query, status
from skolar_common.exceptions import ForbiddenError, NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal, Role
from skolar_common.teacher_scope import assert_student_in_scope, my_section_ids
from sqlalchemy import false as sa_false
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.serialize import orm_to_dict as _ser
from app.models import Student, StudentRecordEntry
from app.repositories import StudentRecordRepository
from app.school_clock import school_now
from app.schemas import StudentRecordAttachment, StudentRecordCreate, StudentRecordOut, StudentRecordUpdate

router = APIRouter(prefix="/api/erp/student-records", tags=["student-records"])

_KINDS = {"achievement", "behaviour", "discipline", "medical", "healthcare", "activity"}

# The one kind a family may read: the awards the school chose to record.
_FAMILY_KINDS = {"achievement"}

# A child's health: the medical room's visits and the healthcare register.
# STUDENT_READ, which every teacher and staff login holds, opened them for the
# whole school; they need STUDENT_WRITE, the same as recording them.
_HEALTH_KINDS = {"medical", "healthcare"}

_records_write = require(Permission.STUDENT_WRITE)


def _check_date(day: date) -> None:
    """A record is of something that happened: no date after today (school clock)."""
    if day > school_now().date():
        raise ValidationError("The date cannot be in the future")


async def _check_attachments(
    db: AsyncSession, student_id: str, items: list[StudentRecordAttachment]
) -> list[dict]:
    """Each attachment must be one of this student's own documents; repeats drop."""
    if not items:
        return []
    ids = list(dict.fromkeys(a.document_id for a in items))
    try:
        for i in ids:
            uuid.UUID(i)
    except ValueError as e:
        raise ValidationError("An attached document was not found") from e
    rows = (await db.execute(
        text("SELECT id::text AS id FROM student_documents "
             "WHERE id = ANY(CAST(:ids AS uuid[])) AND student_id = CAST(:s AS uuid)"),
        {"ids": ids, "s": str(student_id)},
    )).all()
    if len(rows) != len(ids):
        raise ValidationError("An attached document is not one of this student's files")
    seen: set[str] = set()
    out: list[dict] = []
    for a in items:
        if a.document_id not in seen:
            seen.add(a.document_id)
            out.append(a.model_dump())
    return out


async def _family_student_ids(db: AsyncSession, principal: Principal) -> set[str]:
    """The students this student/parent may read records for: themself, or the
    children they guard. Empty for anyone else."""
    if principal.role is Role.STUDENT:
        sql = "SELECT id FROM students WHERE user_id = :u"
    elif principal.role is Role.PARENT:
        sql = (
            "SELECT sg.student_id AS id FROM student_guardians sg "
            "JOIN guardians g ON g.id = sg.guardian_id WHERE g.user_id = :u"
        )
    else:
        return set()
    rows = (await db.execute(text(sql), {"u": str(principal.user_id)})).all()
    return {str(r.id) for r in rows}


@router.get("", response_model=list[StudentRecordOut])
async def list_records(
    kind: str = Query(..., description="one of achievement|behaviour|discipline|medical|healthcare|activity"),
    student_id: str | None = None,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[StudentRecordOut]:
    if not principal.has(Permission.STUDENT_READ):
        # Families: their own achievements only, and only for a named child.
        if kind not in _FAMILY_KINDS:
            raise ForbiddenError("Not allowed to read these records")
        own = await _family_student_ids(db, principal)
        if student_id is None and len(own) == 1:
            student_id = next(iter(own))
        if student_id is None or str(student_id) not in own:
            raise ForbiddenError("Not allowed to read these records")
    elif kind in _HEALTH_KINDS and not principal.has(Permission.STUDENT_WRITE):
        raise ForbiddenError("Health records are kept by the office.")
    stmt = (
        select(StudentRecordEntry, Student.first_name, Student.last_name)
        .join(Student, Student.id == StudentRecordEntry.student_id, isouter=True)
        .where(StudentRecordEntry.kind == kind)
    )
    if student_id:
        # A teacher reads the records of their own pupils (the student page's rule).
        if principal.has(Permission.STUDENT_READ):
            await assert_student_in_scope(student_id, principal, db)
        stmt = stmt.where(StudentRecordEntry.student_id == student_id)
    else:
        # ...and a school-wide list narrows to the sections they teach: it
        # returned every child's discipline and behaviour notes.
        mine = await my_section_ids(principal, db)
        if mine is not None:
            stmt = stmt.where(Student.section_id.in_(mine) if mine else sa_false())
    stmt = stmt.order_by(StudentRecordEntry.occurred_on.desc(), StudentRecordEntry.created_at.desc())
    out: list[StudentRecordOut] = []
    for rec, first, last in (await db.execute(stmt)).all():
        d = _ser(rec)
        d["student_name"] = (f"{first} {last or ''}".strip() or None) if first else None
        out.append(StudentRecordOut.model_validate(d))
    return out


@router.post("", response_model=StudentRecordOut, status_code=status.HTTP_201_CREATED)
async def create_record(
    body: StudentRecordCreate,
    principal: Principal = Depends(_records_write),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentRecordOut:
    _check_date(body.occurred_on)
    data = body.model_dump()
    data["attachments"] = await _check_attachments(db, body.student_id, body.attachments)
    row = await StudentRecordRepository(db).create(
        school_id=active_school_id(principal),
        recorded_by=principal.user_id,
        **data,
    )
    return StudentRecordOut.model_validate(_ser(row))


@router.patch("/{record_id}", response_model=StudentRecordOut)
async def update_record(
    record_id: str,
    body: StudentRecordUpdate,
    _: Principal = Depends(_records_write),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StudentRecordOut:
    repo = StudentRecordRepository(db)
    row = await repo.get(record_id)
    if row is None:
        raise NotFoundError("Record not found")
    vals = body.model_dump(exclude_unset=True)
    if "title" in vals:
        title = (vals["title"] or "").strip()
        if not title:
            raise ValidationError("Enter a title")
        vals["title"] = title
    if "occurred_on" in vals:
        if vals["occurred_on"] is None:
            raise ValidationError("Enter the date")
        _check_date(vals["occurred_on"])
    if "attachments" in vals:
        vals["attachments"] = await _check_attachments(db, str(row.student_id), body.attachments or [])
    for k, v in vals.items():
        setattr(row, k, v)
    await db.flush()
    await db.refresh(row)
    name = (await db.execute(
        select(Student.first_name, Student.last_name).where(Student.id == row.student_id)
    )).first()
    d = _ser(row)
    d["student_name"] = (f"{name[0]} {name[1] or ''}".strip() or None) if name and name[0] else None
    return StudentRecordOut.model_validate(d)


@router.delete("/{record_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_record(
    record_id: str,
    _: Principal = Depends(_records_write),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    repo = StudentRecordRepository(db)
    row = await repo.get(record_id)
    if row is None:
        raise NotFoundError("Record not found")
    await repo.delete(row)
