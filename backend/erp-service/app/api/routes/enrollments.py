"""Streams and enrollment — a student's academic history, session by session.

Master spec §10 and §14.

A stream is the optional layer between a class and its sections (Class 11 →
Science → A). A school that does not stream never creates one, and nothing here
requires it.

An enrollment is a student's relationship with ONE session. Promotion writes a
new one and leaves the old exactly as it was, which is what makes "which section
was this child in when that mark was given" answerable a year later. The
promotion endpoint is deliberately explicit about that: it refuses to touch an
enrollment it has already promoted, so running it twice cannot rewrite history.
"""

from __future__ import annotations

import uuid
from datetime import date as date_cls

from fastapi import APIRouter, Depends, Query, status
from skolar_common.exceptions import AppError, ConflictError, NotFoundError, ValidationError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.fee_dues import fee_dues
from app.promotion_rules import promotion_problem
from app.models import (
    AcademicYear,
    Section,
    SchoolClass,
    Stream,
    Student,
    StudentEnrollment,
)
from app.schemas import (
    EnrollmentCreate,
    EnrollmentOut,
    EnrollmentUpdate,
    MessageOut,
    PromotionPlan,
    PromotionResult,
    StreamCreate,
    StreamOut,
    StreamUpdate,
)

router = APIRouter(prefix="/api/erp", tags=["enrollments"])

_read = require(Permission.ERP_READ)
_manage = require(Permission.ERP_MANAGE)
_student_read = require(Permission.STUDENT_READ)
_student_write = require(Permission.STUDENT_WRITE)

# An enrollment that still counts as the student being in that class.
LIVE_STATUSES = ("active",)
ENROLLMENT_STATUSES = (
    "active", "promoted", "transferred", "withdrawn", "completed", "cancelled",
)


# ============================================================================
# Streams
# ============================================================================
def _stream_out(row: Stream, *, sections: int = 0) -> StreamOut:
    return StreamOut(
        id=str(row.id),
        class_id=str(row.class_id),
        academic_year_id=str(row.academic_year_id) if row.academic_year_id else None,
        name=row.name,
        code=row.code,
        description=row.description,
        display_order=row.display_order,
        is_enabled=row.is_enabled,
        sections=sections,
    )


@router.get("/streams", response_model=list[StreamOut])
async def list_streams(
    class_id: uuid.UUID | None = None,
    academic_year_id: uuid.UUID | None = None,
    include_disabled: bool = False,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[StreamOut]:
    stmt = select(Stream)
    if class_id:
        stmt = stmt.where(Stream.class_id == class_id)
    if academic_year_id:
        stmt = stmt.where(Stream.academic_year_id == academic_year_id)
    if not include_disabled:
        stmt = stmt.where(Stream.is_enabled.is_(True))
    rows = list((await db.execute(stmt.order_by(Stream.display_order, Stream.name))).scalars())
    counts = dict(
        (
            await db.execute(
                select(Section.stream_id, func.count())
                .where(Section.stream_id.in_([r.id for r in rows] or [uuid.uuid4()]))
                .group_by(Section.stream_id)
            )
        ).all()
    )
    return [_stream_out(r, sections=int(counts.get(r.id, 0))) for r in rows]


@router.post("/streams", response_model=StreamOut, status_code=status.HTTP_201_CREATED)
async def create_stream(
    body: StreamCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StreamOut:
    klass = (
        await db.execute(select(SchoolClass).where(SchoolClass.id == body.class_id))
    ).scalar_one_or_none()
    if klass is None:
        raise NotFoundError("That class no longer exists")
    clash = (
        await db.execute(
            select(Stream).where(Stream.class_id == body.class_id, Stream.name == body.name)
        )
    ).scalar_one_or_none()
    if clash is not None:
        raise ConflictError(f'{klass.name} already has a "{body.name}" stream')
    row = Stream(
        school_id=active_school_id(principal),
        class_id=body.class_id,
        # Inherits the class's session when the caller does not name one: a stream
        # belongs to the class, and the two disagreeing is a filter that silently
        # returns nothing.
        academic_year_id=body.academic_year_id or klass.academic_year_id,
        name=body.name,
        code=body.code,
        description=body.description,
        display_order=body.display_order,
        is_enabled=body.is_enabled,
    )
    db.add(row)
    await db.flush()
    out = _stream_out(row)
    await db.commit()
    return out


@router.patch("/streams/{stream_id}", response_model=StreamOut)
async def update_stream(
    stream_id: str,
    body: StreamUpdate,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> StreamOut:
    row = (await db.execute(select(Stream).where(Stream.id == stream_id))).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That stream no longer exists")
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(row, field, value)
    await db.flush()
    out = _stream_out(row)
    await db.commit()
    return out


@router.delete("/streams/{stream_id}", response_model=MessageOut)
async def delete_stream(
    stream_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MessageOut:
    """Remove a stream, or switch it off if sections are still in it.

    A stream holding sections is not deleted: the sections would silently fall
    back to having no stream, and a school looking at Class 11 would see the
    Science and Commerce children mixed into one list.
    """
    row = (await db.execute(select(Stream).where(Stream.id == stream_id))).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That stream no longer exists")
    used = int(
        await db.scalar(select(func.count()).select_from(Section).where(Section.stream_id == row.id))
        or 0
    )
    if used:
        row.is_enabled = False
        await db.commit()
        return MessageOut(
            message=(
                f'"{row.name}" is switched off — {used} section(s) are still in it, so it is '
                f"kept. Move them to another stream first to remove it."
            )
        )
    await db.delete(row)
    await db.commit()
    return MessageOut(message=f'"{row.name}" has been removed.')


# ============================================================================
# Enrollment
# ============================================================================
def _enrollment_out(row: StudentEnrollment, *, names: dict[str, str] | None = None) -> EnrollmentOut:
    names = names or {}
    return EnrollmentOut(
        id=str(row.id),
        student_id=str(row.student_id),
        student_name=names.get(f"student:{row.student_id}"),
        academic_year_id=str(row.academic_year_id),
        session_name=names.get(f"session:{row.academic_year_id}"),
        class_id=str(row.class_id) if row.class_id else None,
        class_name=names.get(f"class:{row.class_id}") if row.class_id else None,
        stream_id=str(row.stream_id) if row.stream_id else None,
        stream_name=names.get(f"stream:{row.stream_id}") if row.stream_id else None,
        section_id=str(row.section_id) if row.section_id else None,
        section_name=names.get(f"section:{row.section_id}") if row.section_id else None,
        roll_no=row.roll_no,
        admission_no=row.admission_no,
        enrolled_on=row.enrolled_on,
        left_on=row.left_on,
        status=row.status,
        house_id=str(row.house_id) if row.house_id else None,
        category=row.category,
        uses_transport=row.uses_transport,
        uses_hostel=row.uses_hostel,
        is_current=row.is_current,
        notes=row.notes,
    )


async def _label_map(db: AsyncSession, rows: list[StudentEnrollment]) -> dict[str, str]:
    """Names for one page of enrollments, in four queries rather than four per row."""
    out: dict[str, str] = {}
    if not rows:
        return out
    ids = {
        "student": {r.student_id for r in rows},
        "session": {r.academic_year_id for r in rows},
        "class": {r.class_id for r in rows if r.class_id},
        "stream": {r.stream_id for r in rows if r.stream_id},
        "section": {r.section_id for r in rows if r.section_id},
    }
    for s in (await db.execute(select(Student).where(Student.id.in_(ids["student"])))).scalars():
        out[f"student:{s.id}"] = f"{s.first_name} {s.last_name or ''}".strip()
    if ids["session"]:
        for y in (
            await db.execute(select(AcademicYear).where(AcademicYear.id.in_(ids["session"])))
        ).scalars():
            out[f"session:{y.id}"] = y.name
    if ids["class"]:
        for c in (
            await db.execute(select(SchoolClass).where(SchoolClass.id.in_(ids["class"])))
        ).scalars():
            out[f"class:{c.id}"] = c.name
    if ids["stream"]:
        for st in (await db.execute(select(Stream).where(Stream.id.in_(ids["stream"])))).scalars():
            out[f"stream:{st.id}"] = st.name
    if ids["section"]:
        for sec in (
            await db.execute(select(Section).where(Section.id.in_(ids["section"])))
        ).scalars():
            out[f"section:{sec.id}"] = sec.name
    return out


async def _resolve_placement(
    db: AsyncSession,
    *,
    section_id: uuid.UUID | None,
    class_id: uuid.UUID | None,
    stream_id: uuid.UUID | None,
) -> tuple[uuid.UUID | None, uuid.UUID | None, uuid.UUID | None]:
    """Fill in the class and stream a section already implies, and refuse a
    placement that contradicts itself.

    A caller naming a section and a different class is not a request the ERP can
    satisfy — one of the two is wrong — and guessing which would put a child in a
    class their section does not belong to.
    """
    if section_id is None:
        return class_id, stream_id, None
    sec = (await db.execute(select(Section).where(Section.id == section_id))).scalar_one_or_none()
    if sec is None:
        raise NotFoundError("That section no longer exists")
    if class_id and str(class_id) != str(sec.class_id):
        raise ValidationError("That section is not in the class you chose")
    if stream_id and sec.stream_id and str(stream_id) != str(sec.stream_id):
        raise ValidationError("That section is not in the stream you chose")
    return sec.class_id, (stream_id or sec.stream_id), sec.id


async def _check_capacity(db: AsyncSession, section_id: uuid.UUID, *, exclude: str | None = None) -> None:
    """Refuse an enrollment that would take a section past its capacity.

    Capacity is a real number a school set, and silently exceeding it is how a
    section ends up with 62 children and one set of 40 desks.
    """
    sec = (await db.execute(select(Section).where(Section.id == section_id))).scalar_one_or_none()
    if sec is None or not sec.capacity:
        return
    stmt = select(func.count()).select_from(StudentEnrollment).where(
        StudentEnrollment.section_id == section_id,
        StudentEnrollment.status.in_(LIVE_STATUSES),
    )
    if exclude:
        stmt = stmt.where(StudentEnrollment.id != exclude)
    taken = int(await db.scalar(stmt) or 0)
    if taken >= sec.capacity:
        raise ConflictError(
            f"Section {sec.name} is full — {taken} of {sec.capacity} places are taken. "
            f"Raise its capacity or choose another section."
        )


async def _set_current(db: AsyncSession, row: StudentEnrollment, *, roll_follows: bool = False) -> None:
    """Make this the student's current enrollment, and keep the student's own
    pointer in step. Exactly one may be current (a partial unique index), so the
    others are cleared first rather than relying on the caller having done it.

    `roll_follows` copies the enrollment's roll even when it has none. Promotion
    needs it: the new enrollment is opened without a roll, and the student row
    kept last year's number, so the roster showed a Class 5 roll in Class 6
    (STU-133). Off elsewhere, where a blank enrollment roll means "not given"."""
    await db.execute(
        StudentEnrollment.__table__.update()
        .where(
            StudentEnrollment.student_id == row.student_id,
            StudentEnrollment.id != row.id,
            StudentEnrollment.is_current.is_(True),
        )
        .values(is_current=False)
    )
    row.is_current = True
    student = (
        await db.execute(select(Student).where(Student.id == row.student_id))
    ).scalar_one_or_none()
    if student is not None:
        # The denormalised pointer every existing roster, attendance and report
        # query reads. It follows the current enrollment; it does not lead it.
        student.section_id = row.section_id
        student.academic_year_id = row.academic_year_id
        if row.roll_no or roll_follows:
            student.roll_no = row.roll_no


@router.get("/enrollments", response_model=Page[EnrollmentOut])
async def list_enrollments(
    pg: PaginationParams = Depends(),
    student_id: uuid.UUID | None = None,
    academic_year_id: uuid.UUID | None = None,
    section_id: uuid.UUID | None = None,
    class_id: uuid.UUID | None = None,
    stream_id: uuid.UUID | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
    current_only: bool = False,
    _: Principal = Depends(_student_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[EnrollmentOut]:
    stmt = select(StudentEnrollment)
    if student_id:
        stmt = stmt.where(StudentEnrollment.student_id == student_id)
    if academic_year_id:
        stmt = stmt.where(StudentEnrollment.academic_year_id == academic_year_id)
    if section_id:
        stmt = stmt.where(StudentEnrollment.section_id == section_id)
    if class_id:
        stmt = stmt.where(StudentEnrollment.class_id == class_id)
    if stream_id:
        stmt = stmt.where(StudentEnrollment.stream_id == stream_id)
    if status_filter:
        stmt = stmt.where(StudentEnrollment.status == status_filter)
    if current_only:
        stmt = stmt.where(StudentEnrollment.is_current.is_(True))

    total = int(await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = list(
        (
            await db.execute(
                stmt.order_by(
                    StudentEnrollment.academic_year_id.desc(),
                    StudentEnrollment.roll_no.nulls_last(),
                    StudentEnrollment.created_at,
                )
                .limit(pg.limit)
                .offset(pg.offset)
            )
        ).scalars()
    )
    names = await _label_map(db, rows)
    return Page.create(
        [_enrollment_out(r, names=names) for r in rows], total=total, params=pg
    )


@router.get("/students/{student_id}/enrollments", response_model=list[EnrollmentOut])
async def student_history(
    student_id: str,
    _: Principal = Depends(_student_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[EnrollmentOut]:
    """One student's whole academic history, newest session first.

    This is the answer §14 exists for — every session the child has been in, with
    the class, stream and section they were in at the time.
    """
    rows = list(
        (
            await db.execute(
                select(StudentEnrollment)
                .where(StudentEnrollment.student_id == student_id)
                .order_by(StudentEnrollment.enrolled_on.desc().nulls_last(),
                          StudentEnrollment.created_at.desc())
            )
        ).scalars()
    )
    names = await _label_map(db, rows)
    return [_enrollment_out(r, names=names) for r in rows]


@router.post("/enrollments", response_model=EnrollmentOut, status_code=status.HTTP_201_CREATED)
async def create_enrollment(
    body: EnrollmentCreate,
    principal: Principal = Depends(_student_write),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> EnrollmentOut:
    student = (
        await db.execute(select(Student).where(Student.id == body.student_id))
    ).scalar_one_or_none()
    if student is None:
        raise NotFoundError("That student no longer exists")
    year = (
        await db.execute(select(AcademicYear).where(AcademicYear.id == body.academic_year_id))
    ).scalar_one_or_none()
    if year is None:
        raise NotFoundError("That session no longer exists")
    existing = (
        await db.execute(
            select(StudentEnrollment).where(
                StudentEnrollment.student_id == body.student_id,
                StudentEnrollment.academic_year_id == body.academic_year_id,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise ConflictError(
            f"{student.first_name} is already enrolled in {year.name}. "
            f"Edit that enrollment instead of adding a second one."
        )

    class_id, stream_id, section_id = await _resolve_placement(
        db, section_id=body.section_id, class_id=body.class_id, stream_id=body.stream_id
    )
    if section_id:
        await _check_capacity(db, section_id)

    row = StudentEnrollment(
        school_id=active_school_id(principal),
        student_id=body.student_id,
        academic_year_id=body.academic_year_id,
        class_id=class_id,
        stream_id=stream_id,
        section_id=section_id,
        roll_no=body.roll_no,
        # Snapshotted from the student, so a school that renumbers later does not
        # rewrite what this session's records say.
        admission_no=body.admission_no or student.admission_no,
        enrolled_on=body.enrolled_on or date_cls.today(),
        status=body.status,
        house_id=body.house_id,
        category=body.category,
        uses_transport=body.uses_transport,
        uses_hostel=body.uses_hostel,
        notes=body.notes,
        created_by=principal.user_id,
    )
    db.add(row)
    await db.flush()
    if body.make_current and row.status == "active":
        await _set_current(db, row)
    out = _enrollment_out(row, names=await _label_map(db, [row]))
    await db.commit()
    return out


@router.patch("/enrollments/{enrollment_id}", response_model=EnrollmentOut)
async def update_enrollment(
    enrollment_id: str,
    body: EnrollmentUpdate,
    _: Principal = Depends(_student_write),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> EnrollmentOut:
    row = (
        await db.execute(select(StudentEnrollment).where(StudentEnrollment.id == enrollment_id))
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That enrollment no longer exists")

    touched = body.model_dump(exclude_unset=True)
    if {"section_id", "class_id", "stream_id"} & touched.keys():
        class_id, stream_id, section_id = await _resolve_placement(
            db,
            section_id=touched.get("section_id", row.section_id),
            class_id=touched.get("class_id", row.class_id),
            stream_id=touched.get("stream_id", row.stream_id),
        )
        if section_id and str(section_id) != str(row.section_id or ""):
            await _check_capacity(db, section_id, exclude=str(row.id))
        row.class_id, row.stream_id, row.section_id = class_id, stream_id, section_id

    for field in ("roll_no", "admission_no", "enrolled_on", "left_on", "status",
                  "house_id", "category", "uses_transport", "uses_hostel", "notes"):
        if field in touched:
            setattr(row, field, touched[field])
    if row.status not in ENROLLMENT_STATUSES:
        raise ValidationError(f"Status must be one of: {', '.join(ENROLLMENT_STATUSES)}")

    if touched.get("make_current"):
        await _set_current(db, row)
    if row.status != "active" and row.is_current:
        # A student who has left is not currently in a class. Clearing the flag
        # here rather than leaving it to the caller is what stops a withdrawn
        # child from staying on a class roster.
        row.is_current = False
    await db.flush()
    out = _enrollment_out(row, names=await _label_map(db, [row]))
    await db.commit()
    return out


async def _check_promotion_step(db: AsyncSession, source: list[StudentEnrollment], target_class_id) -> None:
    """Refuse a promotion that skips a class or goes down one (Principal BUG-016).

    The target is the next class in the school's ladder or the same class again
    (see app.promotion_rules). Enrollments or a target carrying no class have
    nothing to compare, and are left as they were.
    """
    from_ids = {str(r.class_id) for r in source if r.class_id is not None}
    if target_class_id is None or not from_ids:
        return
    classes = {
        str(cid): (name, level)
        for cid, name, level in (
            await db.execute(select(SchoolClass.id, SchoolClass.name, SchoolClass.level))
        ).all()
    }
    target = classes.get(str(target_class_id))
    if target is None:
        return
    for cid in sorted(from_ids):
        here = classes.get(cid)
        if here is None:
            continue
        problem = promotion_problem(here[0], here[1], target[0], target[1], classes.values())
        if problem:
            raise ValidationError(problem)


@router.post("/enrollments/promote", response_model=PromotionResult)
async def promote(
    body: PromotionPlan,
    principal: Principal = Depends(_student_write),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> PromotionResult:
    """Promote a section's students into the next session.

    Writes a NEW enrollment for each and marks the old one 'promoted'. The old
    row's class, stream, section and roll number are untouched — that is the whole
    reason enrollment is its own entity (§14, and §61's "old enrollment must
    remain unchanged").

    Idempotent by construction: a student who already has an enrollment in the
    target session is skipped and named in the result, so running it twice cannot
    duplicate or rewrite anything.
    """
    if str(body.from_academic_year_id) == str(body.to_academic_year_id):
        raise ValidationError("Choose a different session to promote into")
    target_year = (
        await db.execute(select(AcademicYear).where(AcademicYear.id == body.to_academic_year_id))
    ).scalar_one_or_none()
    if target_year is None:
        raise NotFoundError("That session no longer exists")

    class_id, stream_id, section_id = await _resolve_placement(
        db, section_id=body.to_section_id, class_id=body.to_class_id, stream_id=body.to_stream_id
    )
    # Classes belong to a session. A class of another session would enrol the
    # child into a class list that next year's timetable, attendance and exams
    # never read. (A class created before classes had a session fits any.)
    if class_id is not None:
        target_class_year = await db.scalar(
            select(SchoolClass.academic_year_id).where(SchoolClass.id == class_id)
        )
        if target_class_year is not None and str(target_class_year) != str(body.to_academic_year_id):
            raise ValidationError(
                f"That class belongs to another session — choose a class of {target_year.name}"
            )

    stmt = select(StudentEnrollment).where(
        StudentEnrollment.academic_year_id == body.from_academic_year_id,
        StudentEnrollment.status.in_(LIVE_STATUSES),
    )
    if body.from_section_id:
        stmt = stmt.where(StudentEnrollment.section_id == body.from_section_id)
    if body.student_ids:
        stmt = stmt.where(StudentEnrollment.student_id.in_(body.student_ids))
    source = list((await db.execute(stmt.order_by(StudentEnrollment.roll_no.nulls_last()))).scalars())
    if not source:
        raise AppError(
            "There is nobody to promote — no active enrollment matches that session and section."
        )
    await _check_promotion_step(db, source, class_id)

    already = {
        str(r.student_id)
        for r in (
            await db.execute(
                select(StudentEnrollment).where(
                    StudentEnrollment.academic_year_id == body.to_academic_year_id,
                    StudentEnrollment.student_id.in_([r.student_id for r in source]),
                )
            )
        ).scalars()
    }

    if section_id and not body.dry_run:
        sec = (
            await db.execute(select(Section).where(Section.id == section_id))
        ).scalar_one_or_none()
        room_for = (sec.capacity or 0) - int(
            await db.scalar(
                select(func.count()).select_from(StudentEnrollment).where(
                    StudentEnrollment.section_id == section_id,
                    StudentEnrollment.status.in_(LIVE_STATUSES),
                )
            )
            or 0
        )
        moving = len([r for r in source if str(r.student_id) not in already])
        if sec is not None and sec.capacity and moving > room_for:
            raise ConflictError(
                f"Section {sec.name} has room for {max(room_for, 0)} more, and {moving} "
                f"students would move into it. Raise its capacity or promote in batches."
            )

    school_id = active_school_id(principal)
    promoted: list[str] = []
    skipped: list[dict] = []
    names = await _label_map(db, source)
    dues = await fee_dues(db, [str(r.student_id) for r in source])
    fee_due_students = [
        {"student_id": k, "student_name": names.get(f"student:{k}") or k, **v} for k, v in dues.items()
    ]
    for old in source:
        who = names.get(f"student:{old.student_id}") or str(old.student_id)
        if str(old.student_id) in already:
            skipped.append({"student_id": str(old.student_id), "student_name": who,
                            "reason": f"already enrolled in {target_year.name}"})
            continue
        owed = dues.get(str(old.student_id), {}).get("due_now", 0)
        if body.hold_fee_due and owed > 0:
            skipped.append({"student_id": str(old.student_id), "student_name": who,
                            "reason": f"owes Rs {owed:,.0f} in fees past their due date"})
            continue
        if body.dry_run:
            promoted.append(who)
            continue
        new = StudentEnrollment(
            school_id=school_id,
            student_id=old.student_id,
            academic_year_id=body.to_academic_year_id,
            class_id=class_id,
            stream_id=stream_id,
            section_id=section_id,
            # Roll numbers are a school's to assign in the new section; carrying
            # them over would collide the moment two sections merge.
            roll_no=None,
            admission_no=old.admission_no,
            enrolled_on=body.enrolled_on or date_cls.today(),
            status="active",
            house_id=old.house_id,
            category=old.category,
            uses_transport=old.uses_transport,
            uses_hostel=old.uses_hostel,
            notes=body.notes,
            promoted_from_id=old.id,
            created_by=principal.user_id,
        )
        db.add(new)
        await db.flush()
        old.status = "promoted"
        old.left_on = old.left_on or (body.enrolled_on or date_cls.today())
        await _set_current(db, new, roll_follows=True)
        promoted.append(who)

    # Read before the rollback / commit: either expires the loaded rows, and a lazy
    # reload after the transaction has closed is an error (it made every dry run a 500).
    session_name = target_year.name
    if body.dry_run:
        await db.rollback()
    else:
        await db.commit()
    return PromotionResult(
        promoted=len(promoted),
        skipped=len(skipped),
        dry_run=body.dry_run,
        students=promoted,
        skipped_students=skipped,
        session_name=session_name,
        fee_due_students=fee_due_students,
    )


async def open_enrollment(
    db: AsyncSession,
    student: Student,
    *,
    principal: Principal,
    academic_year_id: uuid.UUID | str | None = None,
) -> StudentEnrollment | None:
    """The enrollment for a student who has just been admitted.

    Called from the Add Student flow so a child's history starts on the day they
    join rather than at whichever promotion happens first. Silent when there is no
    session to enroll them into — a student can be created before the school has
    opened a session, and refusing the admission over it would be the wrong trade.

    Capacity is deliberately NOT enforced here: the section was already chosen and
    accepted on the student record, and failing the admission at this point would
    leave a student with no enrollment at all.
    """
    year_id = academic_year_id or student.academic_year_id
    if year_id is None:
        current = (
            await db.execute(
                select(AcademicYear)
                .where(AcademicYear.is_current.is_(True))
                .order_by(AcademicYear.start_date.desc().nulls_last())
                .limit(1)
            )
        ).scalar_one_or_none()
        if current is None:
            return None
        year_id = current.id
    existing = (
        await db.execute(
            select(StudentEnrollment).where(
                StudentEnrollment.student_id == student.id,
                StudentEnrollment.academic_year_id == year_id,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        return existing

    class_id = None
    if student.section_id:
        sec = (
            await db.execute(select(Section).where(Section.id == student.section_id))
        ).scalar_one_or_none()
        class_id = sec.class_id if sec else None
    row = StudentEnrollment(
        school_id=student.school_id,
        student_id=student.id,
        academic_year_id=year_id,
        class_id=class_id,
        section_id=student.section_id,
        roll_no=student.roll_no,
        admission_no=student.admission_no,
        enrolled_on=student.orig_admission_date or date_cls.today(),
        status="active" if student.status == "active" else "withdrawn",
        created_by=principal.user_id,
    )
    db.add(row)
    await db.flush()
    if row.status == "active":
        await _set_current(db, row)
    return row


# What a student record's status means for their enrollment.
_ENROLLMENT_STATUS_FOR = {
    "active": "active",
    "inactive": "withdrawn",
    "graduated": "completed",
    "transferred": "transferred",
}


async def sync_enrollment(db: AsyncSession, student: Student, *, principal: Principal) -> None:
    """Carry an edit made on the student record into their enrollment.

    The students list edits the student row: its section, status and roll number.
    Promotion, history and every past-session report read the enrollment, so an
    edit that stopped at the student row left a moved child to be promoted from
    their old section and a departed one to be promoted at all.

    - Still studying: the enrollment for the session the section belongs to takes
      the new class, stream, section and roll number (opened if there is none)
      and becomes the current one.
    - Left (inactive, graduated, transferred): the live enrollment is closed with
      that status and today's date, and stops being current — the same rule
      PATCH /enrollments applies.
    """
    status = _ENROLLMENT_STATUS_FOR.get(student.status or "active", "active")
    rows = list((await db.execute(
        select(StudentEnrollment).where(StudentEnrollment.student_id == student.id)
    )).scalars())

    if status != "active":
        for r in rows:
            if r.status in LIVE_STATUSES:
                r.status = status
                r.left_on = r.left_on or date_cls.today()
                r.is_current = False
        await db.flush()
        return

    year_id = class_id = stream_id = None
    if student.section_id:
        sec = (await db.execute(select(Section).where(Section.id == student.section_id))).scalar_one_or_none()
        if sec is not None:
            class_id, stream_id = sec.class_id, sec.stream_id
            year_id = (await db.execute(
                select(SchoolClass.academic_year_id).where(SchoolClass.id == sec.class_id)
            )).scalar_one_or_none()
    year_id = year_id or student.academic_year_id
    target = next((r for r in rows if year_id and str(r.academic_year_id) == str(year_id)), None)
    if target is None:
        target = next((r for r in rows if r.is_current), None) if year_id is None else None
    if target is None:
        if year_id is None:
            return
        await open_enrollment(db, student, principal=principal, academic_year_id=year_id)
        return
    if student.section_id:
        target.class_id, target.stream_id, target.section_id = class_id, stream_id, student.section_id
    if student.roll_no:
        target.roll_no = student.roll_no
    if target.status not in LIVE_STATUSES:
        target.status = "active"
        target.left_on = None
    await _set_current(db, target)
    await db.flush()
