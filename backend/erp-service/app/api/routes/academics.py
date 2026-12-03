"""Academic structure: academic years, classes, sections, subjects."""

from __future__ import annotations

import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from skolar_common.exceptions import ConflictError, ValidationError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy import func, or_, select, text, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app import models
from app.api.deps import active_school_id, get_tenant_db, require
from app.api.serialize import orm_to_dict as _ser
from app.class_order import class_teaching_order
from app.name_rules import check_class_name, check_session_name
from app.repositories import (
    AcademicYearRepository,
    ClassRepository,
    SectionRepository,
    SubjectRepository,
)
from app.schemas import (
    AcademicYearCreate,
    AcademicYearOut,
    AcademicYearUpdate,
    ClassYearDetailOut,
    ClassYearDetailsSave,
    ClassCreate,
    ClassOut,
    ClassUpdate,
    SectionCreate,
    SectionOut,
    SectionUpdate,
    SubjectCreate,
    SubjectOut,
    SubjectUpdate,
)

router = APIRouter(prefix="/api/erp", tags=["academics"])

_manage = require(Permission.ERP_MANAGE)
_read = require(Permission.ERP_READ)


async def _apply(db: AsyncSession, row, body) -> None:
    """Write a PATCH body onto a row.

    Deliberately NOT ``repo.update()``: the shared helper skips ``None``, which
    makes a nullable column impossible to CLEAR — removing a class description or
    unassigning a section's class teacher kept the old value and the edit appeared
    to save while changing nothing. ``exclude_unset`` already narrows this to the
    keys the client actually sent, so an explicit null means "clear it" while an
    omitted key still means "leave it alone".
    """
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(row, field, value)
    await db.flush()
    await db.refresh(row)


async def _make_sole_current(db: AsyncSession, school_id: str, keep_id: str | None) -> None:
    """Demote every other session, so exactly one year is ever ``is_current``.

    Nothing enforced this before, so two sessions could both claim to be current
    and "which session are we in" had no single answer.
    """
    stmt = (
        update(models.AcademicYear)
        .where(models.AcademicYear.school_id == school_id, models.AcademicYear.is_current.is_(True))
        .values(is_current=False)
    )
    if keep_id:
        stmt = stmt.where(models.AcademicYear.id != keep_id)
    await db.execute(stmt)


async def _reject_overlapping_year(
    db: AsyncSession,
    school_id: str,
    *,
    start_date,
    end_date,
    exclude_id: str | None = None,
) -> None:
    """Refuse a session whose dates overlap one the school already has.

    Two sessions covering the same day make "which session is this?" ambiguous
    for every class, exam, invoice and timetable that hangs off a year, so the
    overlap is rejected at the door rather than discovered later. Half-open
    ranges (a session with no start or no end) cannot be compared, so they are
    left alone. Touching ends do NOT overlap: 2025-04-01..2026-03-31 sits
    happily next to 2026-04-01..2027-03-31.
    """
    if start_date is None or end_date is None:
        return
    q = select(models.AcademicYear).where(
        models.AcademicYear.school_id == school_id,
        models.AcademicYear.start_date.is_not(None),
        models.AcademicYear.end_date.is_not(None),
        models.AcademicYear.start_date <= end_date,
        models.AcademicYear.end_date >= start_date,
    )
    if exclude_id:
        q = q.where(models.AcademicYear.id != exclude_id)
    clash = (await db.execute(q.limit(1))).scalars().first()
    if clash is not None:
        raise ConflictError(
            f"These dates overlap the academic year “{clash.name}” "
            f"({clash.start_date} – {clash.end_date}). Sessions cannot overlap."
        )


async def _reject_duplicate_year_name(
    db: AsyncSession, school_id: str, name: str, *, exclude_id: str | None = None
) -> None:
    """Refuse a second session of the same name, by name.

    `uq_ay_school_name` refused it anyway, but as a bare IntegrityError, so the
    form said only "This record conflicts with an existing one"."""
    q = select(models.AcademicYear.name).where(
        models.AcademicYear.school_id == school_id,
        func.lower(func.trim(models.AcademicYear.name)) == name.strip().lower(),
    )
    if exclude_id:
        q = q.where(models.AcademicYear.id != exclude_id)
    clash = (await db.execute(q.limit(1))).scalars().first()
    if clash is not None:
        raise ConflictError(f"There is already a session called “{clash}”.")


def _as_uuid(value, what: str) -> uuid.UUID | None:
    """An id as a UUID, or None for an empty one.

    Parsed rather than compared as text: the request body carries ids as
    strings and the row reads them back as UUIDs, and "550E8400-…" and
    "550e8400-…" are the same id but not the same string.
    """
    if value is None or value == "":
        return None
    if isinstance(value, uuid.UUID):
        return value
    try:
        return uuid.UUID(str(value))
    except ValueError as exc:
        raise ValidationError(f"That is not a valid {what}.") from exc


async def _reject_duplicate_class_name(
    db: AsyncSession,
    *,
    name: str,
    academic_year_id,
    exclude_id: str | None = None,
) -> None:
    """Refuse a class whose name is already taken IN THE SAME SESSION.

    Scoped by session, not school-wide. A class belongs to one academic year,
    so a school opening 2026-27 has to be able to add its own Class 1 while
    2025-26 still has one. The school-wide check rejected every class of the
    new session as a duplicate of last year's, which left a freshly created
    session impossible to populate.

    A class carrying no session is only ever compared with the other
    session-less ones, which is what the key's NULLS NOT DISTINCT does.
    """
    scope = _as_uuid(academic_year_id, "session")
    q = select(models.SchoolClass.name).where(
        func.lower(func.trim(models.SchoolClass.name)) == name.lower()
    )
    q = q.where(
        models.SchoolClass.academic_year_id == scope
        if scope
        else models.SchoolClass.academic_year_id.is_(None)
    )
    if exclude_id:
        q = q.where(models.SchoolClass.id != _as_uuid(exclude_id, "class"))
    clash = (await db.execute(q.limit(1))).scalars().first()
    if clash is None:
        return
    where = "This session" if scope else "This school"
    raise ConflictError(f'{where} already has a class called "{clash}".')


async def _delete_or_409(repo, obj_id: str, what: str) -> None:
    """Delete a row, turning a not-found into 404 and an FK violation (row still
    referenced by sections/students/etc.) into a friendly 409 instead of a 500."""
    row = await repo.get(obj_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{what} not found")
    try:
        await repo.delete(row)
    except IntegrityError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot delete this {what.lower()} — it is still in use elsewhere.",
        ) from exc


# ---- Academic Years ----
@router.post("/academic-years", response_model=AcademicYearOut,
             status_code=status.HTTP_201_CREATED)
async def create_year(
    body: AcademicYearCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> AcademicYearOut:
    school_id = active_school_id(principal)
    check_session_name(body.name)
    await _reject_duplicate_year_name(db, school_id, body.name)
    await _reject_overlapping_year(
        db, school_id, start_date=body.start_date, end_date=body.end_date
    )
    if body.is_current:
        await _make_sole_current(db, school_id, keep_id=None)
    ay = await AcademicYearRepository(db).create(school_id=school_id, **body.model_dump())
    return AcademicYearOut.model_validate(_ser(ay))


@router.get("/academic-years", response_model=Page[AcademicYearOut])
async def list_years(
    pg: PaginationParams = Depends(),
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[AcademicYearOut]:
    rows, total = await AcademicYearRepository(db).list_paginated(limit=pg.limit, offset=pg.offset)
    return Page.create([AcademicYearOut.model_validate(_ser(r)) for r in rows],
                       total=total, params=pg)


@router.delete("/academic-years/{year_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_year(
    year_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    await _delete_or_409(AcademicYearRepository(db), year_id, "Session")


@router.patch("/academic-years/{year_id}", response_model=AcademicYearOut)
async def update_year(
    year_id: str,
    body: AcademicYearUpdate,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> AcademicYearOut:
    repo = AcademicYearRepository(db)
    row = await repo.get(year_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    sent = body.model_dump(exclude_unset=True)
    # The name's shape is checked when the edit changes it (BUG-258).
    if sent.get("name") and " ".join(sent["name"].split()) != " ".join((row.name or "").split()):
        check_session_name(sent["name"])
    if sent.get("name"):
        await _reject_duplicate_year_name(db, str(row.school_id), sent["name"], exclude_id=str(row.id))
    if "start_date" in sent or "end_date" in sent:
        await _reject_overlapping_year(
            db,
            str(row.school_id),
            start_date=sent.get("start_date", row.start_date),
            end_date=sent.get("end_date", row.end_date),
            exclude_id=str(row.id),
        )
    if sent.get("is_current"):
        await _make_sole_current(db, str(row.school_id), keep_id=str(row.id))
    await _apply(db, row, body)
    return AcademicYearOut.model_validate(_ser(row))


# ---- Classes ----
@router.post("/classes", response_model=ClassOut, status_code=status.HTTP_201_CREATED)
async def create_class(
    body: ClassCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ClassOut:
    """Add a class.

    `uq_class_school_year_name` is exact, so "Class 9" and "class 9" were two
    classes: the pickers listed both, students were split between them, and a
    teacher assigned to one could not see the other's roll. Names are compared
    without case and without surrounding space here, which is how a person
    reads them.

    Only new classes are held to this. A school that already has a pair keeps
    both — merging two classes moves students, timetables and marks, and that
    is a decision for the school, not a side effect of an unrelated save.
    """
    values = body.model_dump()
    name = str(values.get("name", "")).strip()
    if not name:
        raise ValidationError("A class needs a name.")
    check_class_name(name)  # BUG-259
    values["name"] = name
    # The grade the name states, when the form did not say. Without it every
    # class lands on level 0 and the pickers fall back to sorting names as text.
    if not values.get("level"):
        found = re.search(r"\d+", name)
        if found:
            values["level"] = min(int(found.group()), 20)

    await _reject_duplicate_class_name(
        db, name=name, academic_year_id=values.get("academic_year_id")
    )
    row = await ClassRepository(db).create(school_id=active_school_id(principal), **values)
    return ClassOut.model_validate(_ser(row))


@router.get("/classes", response_model=Page[ClassOut])
async def list_classes(
    academic_year_id: uuid.UUID | None = None,
    pg: PaginationParams = Depends(),
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[ClassOut]:
    """Classes in teaching order — the order the pickers show them in.

    `academic_year_id` narrows the list to one session. Classes are per-session
    now, so a school in its second year has two of every name; a picker that
    asked for all of them showed "Class 1" twice with no way to tell last
    year's from this year's.

    Without an explicit order this falls back to the repository default of
    `created_at DESC`, which lists classes newest-first: whatever the school
    happened to add last comes first, so Class 12 can sit above Class 1.

    The order is `app.class_order.class_teaching_order`: the grade read from
    the class's name (so "Class 10" does not land between "Class 1" and
    "Class 2"), Nursery, LKG, UKG first, and `level` only where the name has no
    number. The section list and a teacher's own classes use the same rule.
    """
    cls = ClassRepository.model
    # A class with no session (made by Add Class Details, the super-admin's Add
    # Class or an import, none of which ask for one) belongs to every session.
    # Asking for "this session's classes" left them out, so a school whose
    # classes carry no session saw an empty Class picker under Session on
    # Manage Exam and every other Session > Class filter, and could not add an
    # exam at all (Principal TEST 2 BUG-044 re-test).
    rows, total = await ClassRepository(db).list_paginated(
        limit=pg.limit,
        offset=pg.offset,
        order_by=class_teaching_order(),
        extra_where=(
            or_(cls.academic_year_id == academic_year_id, cls.academic_year_id.is_(None))
            if academic_year_id
            else None
        ),
    )
    return Page.create([ClassOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


@router.get("/class-details", response_model=list[ClassYearDetailOut])
async def list_class_details(
    class_id: str,
    academic_year_id: str | None = None,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[ClassYearDetailOut]:
    """Saved per-year rows for one class in one session, oldest year first."""
    q = select(models.ClassYearDetail).where(models.ClassYearDetail.class_id == uuid.UUID(class_id))
    if academic_year_id:
        q = q.where(models.ClassYearDetail.academic_year_id == uuid.UUID(academic_year_id))
    q = q.order_by(models.ClassYearDetail.year_no)
    return [ClassYearDetailOut.model_validate(_ser(r)) for r in (await db.execute(q)).scalars()]


@router.put("/class-details", response_model=list[ClassYearDetailOut])
async def save_class_details(
    body: ClassYearDetailsSave,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[ClassYearDetailOut]:
    """Upsert every year of a class in one call — the screen submits the whole
    form, so a re-submit edits the existing years instead of stacking duplicates
    (keyed on school + class + session + year_no)."""
    school_id = active_school_id(principal)
    cid = uuid.UUID(body.class_id)
    ayid = uuid.UUID(body.academic_year_id) if body.academic_year_id else None
    for y in body.years:
        stmt = pg_insert(models.ClassYearDetail).values(
            school_id=school_id, class_id=cid, academic_year_id=ayid, year_no=y.year_no,
            name=y.name, code=y.code, max_internal_exam=y.max_internal_exam,
            best_internal_count=y.best_internal_count,
            elective_subject_count=y.elective_subject_count, is_enabled=y.is_enabled,
        )
        stmt = stmt.on_conflict_do_update(
            index_elements=["school_id", "class_id", "academic_year_id", "year_no"],
            set_={
                "name": stmt.excluded.name, "code": stmt.excluded.code,
                "max_internal_exam": stmt.excluded.max_internal_exam,
                "best_internal_count": stmt.excluded.best_internal_count,
                "elective_subject_count": stmt.excluded.elective_subject_count,
                "is_enabled": stmt.excluded.is_enabled,
            },
        )
        await db.execute(stmt)
    # Read the saved rows back BEFORE committing. get_tenant_db scopes the
    # session with SET LOCAL, which is bound to the transaction — committing
    # first drops the tenant context, and the follow-up SELECT then runs
    # unscoped and fails under RLS.
    q = select(models.ClassYearDetail).where(models.ClassYearDetail.class_id == cid)
    if ayid is not None:
        q = q.where(models.ClassYearDetail.academic_year_id == ayid)
    rows = list((await db.execute(q.order_by(models.ClassYearDetail.year_no))).scalars())
    out = [ClassYearDetailOut.model_validate(_ser(r)) for r in rows]
    await db.commit()
    return out


@router.delete("/classes/{class_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_class(
    class_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    """Delete a class that holds nothing.

    Its sections go with it, and with them their homework, exams, timetable and
    teaching assignments, while its pupils are left with no section. So, as for
    a section, a class whose sections still hold pupils or a year's records is
    refused, naming what is in it.
    """
    in_use = (await db.execute(text(
        "WITH s AS (SELECT id FROM sections WHERE class_id = :c) "
        "SELECT (SELECT count(*) FROM students WHERE section_id IN (SELECT id FROM s)) AS students, "
        "       (SELECT count(*) FROM student_enrollments WHERE section_id IN (SELECT id FROM s) OR class_id = :c) AS enrollments, "
        "       (SELECT count(*) FROM homework_tasks WHERE section_id IN (SELECT id FROM s)) AS homework, "
        "       (SELECT count(*) FROM period_attendance WHERE section_id IN (SELECT id FROM s)) AS periods"
    ), {"c": class_id})).one()
    held = [
        f"{n} {label}" for n, label in (
            (in_use.students, "student(s)"), (in_use.enrollments, "enrolment record(s)"),
            (in_use.homework, "homework task(s)"), (in_use.periods, "period attendance mark(s)"),
        ) if n
    ]
    if held:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"This class still has {', '.join(held)}. Move its students out and clear its sections first.",
        )
    await _delete_or_409(ClassRepository(db), class_id, "Class")


@router.patch("/classes/{class_id}", response_model=ClassOut)
async def update_class(
    class_id: str,
    body: ClassUpdate,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ClassOut:
    repo = ClassRepository(db)
    row = await repo.get(class_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found")
    # A rename (or a move to another session) can collide with a class that is
    # already there. Unchecked it reached the DB key and came back as a 500;
    # the screen then said "Could not save" over a conflict it could name.
    sent = body.model_dump(exclude_unset=True)
    if "name" in sent or "academic_year_id" in sent:
        name = str(sent.get("name") or row.name).strip()
        if not name:
            raise ValidationError("A class needs a name.")
        if " ".join(name.split()) != " ".join((row.name or "").split()):
            check_class_name(name)
        year = sent.get("academic_year_id", row.academic_year_id)
        await _reject_duplicate_class_name(
            db, name=name, academic_year_id=year, exclude_id=class_id
        )
    await _apply(db, row, body)
    return ClassOut.model_validate(_ser(row))


# ---- Sections ----
def co_class_teacher_problem(class_teacher_id, co_teacher_id) -> str | None:
    """Why a section's two class teachers cannot be saved, or None (Principal BUG-004).

    A section had room for one class teacher, so a school that runs a class
    with two could record only one of them. The second is the co-class teacher:
    a different person, and only beside a class teacher.
    """
    if not co_teacher_id:
        return None
    if not class_teacher_id:
        return "Pick the class teacher first, then the co-class teacher."
    if str(class_teacher_id) == str(co_teacher_id):
        return "The co-class teacher must be a different teacher from the class teacher."
    return None


def class_teacher_elsewhere_query(teacher_id: uuid.UUID, year_id: uuid.UUID | None, exclude_section_id: uuid.UUID | None):
    """The other section, in the same session, whose class teacher this teacher already is.

    A class with no session shows under every session on the class list, so it
    counts in every one. Only the main class teacher is checked: a co-class
    teacher elsewhere does not block anyone (Principal BUG-004, TEST 1).
    """
    other = aliased(models.SchoolClass)
    q = (
        select(models.Staff.first_name, models.Staff.last_name, other.name, models.Section.name)
        .join(other, other.id == models.Section.class_id)
        .outerjoin(models.Staff, models.Staff.id == models.Section.class_teacher_id)
        .where(models.Section.class_teacher_id == teacher_id)
    )
    if exclude_section_id is not None:
        q = q.where(models.Section.id != exclude_section_id)
    if year_id is not None:
        q = q.where(or_(other.academic_year_id.is_(None), other.academic_year_id == year_id))
    return q.order_by(other.level, other.name, models.Section.name).limit(1)


async def _reject_second_class_teacher_section(
    db: AsyncSession, *, teacher_id, class_id, exclude_section_id=None
) -> None:
    """Refuse a teacher who is already class teacher of another section (Principal BUG-004, TEST 1).

    "Only one teacher can be assigned as a class teacher at a time": a teacher
    is the class teacher of one section in a session. Called only when the
    class teacher is being set or changed, so a section that already shares its
    teacher with another (saved before this rule) can still be edited otherwise.
    """
    tid = _as_uuid(teacher_id, "teacher")
    if tid is None:
        return
    cid = _as_uuid(class_id, "class")
    year = (await db.execute(
        select(models.SchoolClass.academic_year_id).where(models.SchoolClass.id == cid)
    )).scalar_one_or_none()
    clash = (await db.execute(
        class_teacher_elsewhere_query(tid, year, _as_uuid(exclude_section_id, "section"))
    )).first()
    if clash is None:
        return
    first, last, class_name, section_name = clash
    who = " ".join(p for p in (first, last) if p) or "This teacher"
    raise ConflictError(
        f"{who} is already the class teacher of {class_name}-{section_name}. "
        "A teacher can be class teacher of one section only; remove them there first."
    )


@router.post("/sections", response_model=SectionOut, status_code=status.HTTP_201_CREATED)
async def create_section(
    body: SectionCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SectionOut:
    problem = co_class_teacher_problem(body.class_teacher_id, body.assistant_teacher_id)
    if problem:
        raise ValidationError(problem)
    if body.class_teacher_id:
        await _reject_second_class_teacher_section(db, teacher_id=body.class_teacher_id, class_id=body.class_id)
    row = await SectionRepository(db).create(
        school_id=active_school_id(principal), **body.model_dump()
    )
    return SectionOut.model_validate(_ser(row))


@router.get("/sections", response_model=Page[SectionOut])
async def list_sections(
    pg: PaginationParams = Depends(),
    class_id: uuid.UUID | None = None,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[SectionOut]:
    """Sections in teaching order: by their class (Nursery … Class 12, as the
    class list orders them), then by section name. Without an order this fell
    back to newest-first, so every "Class · Section" picker built on it listed
    classes in whatever order they were created (Teacher BUG-005)."""
    filters = {"class_id": class_id} if class_id else {}
    sec = models.Section
    by_class = [
        select(key).where(models.SchoolClass.id == sec.class_id).scalar_subquery()
        for key in class_teaching_order()
    ]
    rows, total = await SectionRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, order_by=[*by_class, sec.name], **filters
    )
    return Page.create([SectionOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


@router.get("/sections/student-counts")
async def section_student_counts(
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """Enrolled students per section, in one query.

    The students list is paginated (100 max), so a client rolling counts up from
    it under-reports any school with more students than one page — Classes &
    Sections showed 100 of 361. Counting server-side keeps the roll-up exact.
    """
    rows = (await db.execute(
        select(models.Student.section_id, func.count(models.Student.id))
        .where(models.Student.section_id.is_not(None))
        .group_by(models.Student.section_id)
    )).all()
    return [{"section_id": str(sid), "count": int(n)} for sid, n in rows]


@router.delete("/sections/{section_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_section(
    section_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    """Delete an empty section.

    Its pupils would be left with no section, and its homework, period
    attendance and enrolments go with it (ON DELETE CASCADE / SET NULL) — a
    year's records lost to one click. So a section that still has any of those
    is refused, naming what is in it; move the pupils first.
    """
    in_use = (await db.execute(text(
        "SELECT (SELECT count(*) FROM students WHERE section_id = :s) AS students, "
        "       (SELECT count(*) FROM student_enrollments WHERE section_id = :s) AS enrollments, "
        "       (SELECT count(*) FROM homework_tasks WHERE section_id = :s) AS homework, "
        "       (SELECT count(*) FROM period_attendance WHERE section_id = :s) AS periods"
    ), {"s": section_id})).one()
    held = [
        f"{n} {label}" for n, label in (
            (in_use.students, "student(s)"), (in_use.enrollments, "enrolment record(s)"),
            (in_use.homework, "homework task(s)"), (in_use.periods, "period attendance mark(s)"),
        ) if n
    ]
    if held:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"This section still has {', '.join(held)}. Move its students to another section first.",
        )
    await _delete_or_409(SectionRepository(db), section_id, "Section")


@router.patch("/sections/{section_id}", response_model=SectionOut)
async def update_section(
    section_id: str,
    body: SectionUpdate,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SectionOut:
    repo = SectionRepository(db)
    row = await repo.get(section_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Section not found")
    # The pair as it will stand after this edit: a key not sent keeps its value.
    sent = body.model_dump(exclude_unset=True)
    class_teacher = sent.get("class_teacher_id", row.class_teacher_id)
    co_teacher = sent.get("assistant_teacher_id", row.assistant_teacher_id)
    if "class_teacher_id" in sent and not class_teacher and "assistant_teacher_id" not in sent:
        # Clearing the class teacher clears the co-class teacher beside them.
        body.assistant_teacher_id = None
        co_teacher = None
    problem = co_class_teacher_problem(class_teacher, co_teacher)
    if problem:
        raise ValidationError(problem)
    # Only a new class teacher is checked against the other sections, so saving
    # the name or the co-class teacher of a section whose teacher is unchanged
    # still works on data saved before the one-section rule.
    if class_teacher and _as_uuid(class_teacher, "teacher") != _as_uuid(row.class_teacher_id, "teacher"):
        await _reject_second_class_teacher_section(
            db, teacher_id=class_teacher, class_id=row.class_id, exclude_section_id=row.id
        )
    await _apply(db, row, body)
    return SectionOut.model_validate(_ser(row))


# ---- Subjects ----
async def _reject_duplicate_subject_code(
    db: AsyncSession,
    *,
    code: str,
    academic_year_id,
    class_id,
    exclude_id: str | None = None,
) -> None:
    """Refuse a subject code already used in the same session and class.

    An empty scope column is matched with IS NULL rather than compared, which
    is what the index's NULLS NOT DISTINCT does — so a school-wide subject and
    a session's own subject of the same code are two different rows.
    """
    year, klass = _as_uuid(academic_year_id, "session"), _as_uuid(class_id, "class")
    q = select(models.Subject.name).where(func.lower(models.Subject.code) == code.lower())
    for column, value in (
        (models.Subject.academic_year_id, year),
        (models.Subject.class_id, klass),
    ):
        q = q.where(column == value) if value else q.where(column.is_(None))
    if exclude_id:
        q = q.where(models.Subject.id != _as_uuid(exclude_id, "subject"))
    clash = (await db.execute(q.limit(1))).scalars().first()
    if clash is not None:
        where = "this class" if klass else "this session" if year else "this school"
        raise ConflictError(f'“{clash}” already uses the code “{code}” in {where}.')


@router.post("/subjects", response_model=SubjectOut, status_code=status.HTTP_201_CREATED)
async def create_subject(
    body: SubjectCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SubjectOut:
    """Add a subject to one session and class.

    The code is unique within its scope (`uq_subject_scope_code`). Hitting that
    key raised an IntegrityError the route never caught: the request 500'd, the
    transaction aborted, and Manage Subject reported the generic "Could not
    save" — indistinguishable from the subject simply not being added. The
    clash is now named, and says which session and class it is in, because the
    same code under a different session is perfectly legal.
    """
    values = body.model_dump()
    values["name"] = str(values.get("name", "")).strip()
    values["code"] = str(values.get("code", "")).strip()
    if not values["name"] or not values["code"]:
        raise ValidationError("A subject needs a name and a code.")
    await _reject_duplicate_subject_code(
        db,
        code=values["code"],
        academic_year_id=values.get("academic_year_id"),
        class_id=values.get("class_id"),
    )
    row = await SubjectRepository(db).create(school_id=active_school_id(principal), **values)
    return SubjectOut.model_validate(_ser(row))


@router.get("/subjects", response_model=Page[SubjectOut])
async def list_subjects(
    # UUID, not str: a malformed value reached Postgres as `invalid input
    # syntax for type uuid` and surfaced as a 500 rather than a 422.
    academic_year_id: uuid.UUID | None = None,
    class_id: uuid.UUID | None = None,
    class_year_detail_id: uuid.UUID | None = None,
    pg: PaginationParams = Depends(),
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[SubjectOut]:
    """The Manage Subject screen searches by session, class and class-year, so the
    filters are applied in SQL — the list is school-wide and a class's handful of
    subjects would otherwise be buried behind pagination."""
    q = select(models.Subject)
    if academic_year_id:
        q = q.where(models.Subject.academic_year_id == academic_year_id)
    if class_id:
        q = q.where(models.Subject.class_id == class_id)
    if class_year_detail_id:
        q = q.where(models.Subject.class_year_detail_id == class_year_detail_id)
    total = await db.scalar(select(func.count()).select_from(q.subquery())) or 0
    q = q.order_by(models.Subject.sort_order, models.Subject.name, models.Subject.id).limit(pg.limit).offset(pg.offset)
    rows = list((await db.execute(q)).scalars())
    return Page.create([SubjectOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


@router.delete("/subjects/{subject_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_subject(
    subject_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    await _delete_or_409(SubjectRepository(db), subject_id, "Subject")


@router.patch("/subjects/{subject_id}", response_model=SubjectOut)
async def update_subject(
    subject_id: str,
    body: SubjectUpdate,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> SubjectOut:
    repo = SubjectRepository(db)
    row = await repo.get(subject_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Subject not found")
    # A re-code, or a move to another session or class, can land on a code
    # that scope already uses. Unchecked it reached the DB key and came back
    # as a 500 the screen could only report as "Could not save".
    sent = body.model_dump(exclude_unset=True)
    if {"code", "academic_year_id", "class_id"} & sent.keys():
        await _reject_duplicate_subject_code(
            db,
            code=str(sent.get("code", row.code)).strip(),
            academic_year_id=sent.get("academic_year_id", row.academic_year_id),
            class_id=sent.get("class_id", row.class_id),
            exclude_id=subject_id,
        )
    await _apply(db, row, body)
    return SubjectOut.model_validate(_ser(row))
