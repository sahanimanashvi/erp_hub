"""Teaching assignments — who teaches what to whom (ARCHITECTURE §2.2, flow F4).

The principal assigns a teacher to each subject of each section in one grid;
everything that needs to know who teaches what reads it from here:

* the student's and parent's "My Teachers" (subject, teacher, periods a week,
  and the class teacher on top),
* teacher scope (skolar_common.teacher_scope), which now knows the subjects a
  teacher has in a section and not only the sections,
* the timetable generator, which places each subject's own teacher first,
* the setup checklist, which counts subjects still without a teacher.

An assignment that changes is ended (``to_date``) rather than deleted, unless
it was made today — then it was a slip and is removed outright.
"""

from __future__ import annotations

import re
import uuid
from datetime import date as date_cls
from datetime import timedelta

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from skolar_common.exceptions import AppError, ConflictError, NotFoundError
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import my_staff_id
from sqlalchemy import or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.routes.people import _owned_child
from app.class_order import class_teaching_order
from app.models import ModuleRecord, SchoolClass, Section, Staff, Student, Subject, TeachingAssignment

router = APIRouter(prefix="/api/erp/teaching-assignments", tags=["teaching"])
family_router = APIRouter(prefix="/api/erp", tags=["teaching"])

_read = require(Permission.ERP_READ)
_manage = require(Permission.ERP_MANAGE)

ROLES = ("primary", "co-teacher", "lab")


def _current():
    return TeachingAssignment.to_date.is_(None)


def _name(first: str | None, last: str | None) -> str:
    return f"{first or ''} {last or ''}".strip()


async def class_subjects(db: AsyncSession, cls: SchoolClass) -> list[Subject]:
    """The subjects a class is taught: its own, else the school-wide ones.

    A school either sets subjects up per class or once for the whole school
    (class_id empty); both are real, and a class with its own list does not
    also inherit the school-wide one.
    """
    enabled = or_(Subject.is_enabled.is_(True), Subject.is_enabled.is_(None))
    year = (
        or_(Subject.academic_year_id.is_(None), Subject.academic_year_id == cls.academic_year_id)
        if cls.academic_year_id else True
    )
    own = list((await db.execute(
        select(Subject).where(Subject.class_id == cls.id, enabled, year)
        .order_by(Subject.sort_order, Subject.name)
    )).scalars())
    if own:
        return own
    return list((await db.execute(
        select(Subject).where(Subject.class_id.is_(None), enabled, year)
        .order_by(Subject.sort_order, Subject.name)
    )).scalars())


async def _section_and_class(db: AsyncSession, section_id) -> tuple[Section, SchoolClass]:
    try:
        sid = uuid.UUID(str(section_id))
    except ValueError:
        raise NotFoundError("Section not found")
    sec = (await db.execute(select(Section).where(Section.id == sid))).scalar_one_or_none()
    if sec is None:
        raise NotFoundError("Section not found")
    cls = (await db.execute(select(SchoolClass).where(SchoolClass.id == sec.class_id))).scalar_one()
    return sec, cls


async def _check_offered(db: AsyncSession, cls: SchoolClass, subject_id) -> Subject:
    offered = {str(s.id): s for s in await class_subjects(db, cls)}
    subj = offered.get(str(subject_id))
    if subj is None:
        raise AppError(f"That subject is not taught in {cls.name}. Add it to the class's subjects first.")
    return subj


async def _check_staff(db: AsyncSession, staff_id) -> Staff:
    try:
        sid = uuid.UUID(str(staff_id))
    except ValueError:
        raise NotFoundError("Teacher not found")
    st = (await db.execute(select(Staff).where(Staff.id == sid))).scalar_one_or_none()
    if st is None:
        raise NotFoundError("Teacher not found")
    if st.status != "active":
        raise AppError(f"{_name(st.first_name, st.last_name)} is not an active member of staff.")
    return st


async def _end(db: AsyncSession, row: TeachingAssignment) -> None:
    """Close an assignment: kept as history, unless it only began today."""
    today = date_cls.today()
    if row.from_date == today or (row.from_date is None and row.created_at.date() == today):
        await db.delete(row)
    else:
        row.to_date = max(today - timedelta(days=1), row.from_date or date_cls.min)
    await db.flush()


def _out(row: TeachingAssignment, staff: Staff | None) -> dict:
    return {
        "id": str(row.id), "section_id": str(row.section_id), "subject_id": str(row.subject_id),
        "staff_id": str(row.staff_id), "staff_name": _name(staff.first_name, staff.last_name) if staff else None,
        "role": row.role, "periods_per_week": row.periods_per_week,
        "from_date": row.from_date.isoformat() if row.from_date else None,
    }


# ---------------------------------------------------------------------------
# The principal's grid
# ---------------------------------------------------------------------------
@router.get("/grid")
async def grid(
    class_id: str,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """One class: its sections down the side, its subjects across the top, and
    the current teachers in every cell (primary first)."""
    try:
        cid = uuid.UUID(class_id)
    except ValueError:
        raise NotFoundError("Class not found")
    cls = (await db.execute(select(SchoolClass).where(SchoolClass.id == cid))).scalar_one_or_none()
    if cls is None:
        raise NotFoundError("Class not found")
    sections = list((await db.execute(
        select(Section).where(Section.class_id == cls.id).order_by(Section.name)
    )).scalars())
    subjects = await class_subjects(db, cls)
    rows = (await db.execute(
        select(TeachingAssignment, Staff)
        .join(Staff, Staff.id == TeachingAssignment.staff_id)
        .where(TeachingAssignment.section_id.in_([s.id for s in sections] or [uuid.uuid4()]), _current())
    )).all()
    cells: dict[str, list[dict]] = {}
    for ta, st in rows:
        cells.setdefault(f"{ta.section_id}:{ta.subject_id}", []).append(_out(ta, st))
    for v in cells.values():
        v.sort(key=lambda a: (ROLES.index(a["role"]) if a["role"] in ROLES else 9, a["staff_name"] or ""))
    class_teachers = {
        str(r.id): _name(r.first_name, r.last_name)
        for r in (await db.execute(text(
            "SELECT sec.id, st.first_name, st.last_name FROM sections sec JOIN staff st ON st.id = sec.class_teacher_id "
            "WHERE sec.class_id = :c"
        ), {"c": str(cls.id)})).all()
    }
    # With the school's one school-wide subject list, which of them a class
    # takes is not recorded anywhere but here: a subject counts as this class's
    # once any of its sections has a teacher for it (or periods on the
    # timetable). The rest are offered, not owed.
    school_wide = bool(subjects) and all(s.class_id is None for s in subjects)
    if school_wide:
        on_timetable = {str(x) for x in (await db.execute(text(
            "SELECT DISTINCT ts.subject_id FROM timetable_slots ts JOIN sections sec ON sec.id = ts.section_id "
            "WHERE sec.class_id = :c AND ts.subject_id IS NOT NULL"
        ), {"c": str(cls.id)})).scalars()}
        taught = {k.split(":")[1] for k in cells} | on_timetable
    else:
        taught = {str(s.id) for s in subjects}
    return {
        "class": {"id": str(cls.id), "name": cls.name},
        "school_wide_subjects": school_wide,
        "sections": [{"id": str(s.id), "name": s.name, "class_teacher_id": str(s.class_teacher_id) if s.class_teacher_id else None,
                      "class_teacher": class_teachers.get(str(s.id))} for s in sections],
        "subjects": [{"id": str(s.id), "name": s.name, "code": s.code, "taught": str(s.id) in taught} for s in subjects],
        "cells": cells,
        "unassigned": sum(
            1 for sec in sections for sub in subjects
            if str(sub.id) in taught and not any(a["role"] == "primary" for a in cells.get(f"{sec.id}:{sub.id}", []))
        ),
    }


class CellIn(BaseModel):
    section_id: str
    subject_id: str
    # The subject teacher for this cell; null clears it.
    staff_id: str | None = None
    periods_per_week: int | None = Field(default=None, ge=0, le=60)


@router.put("/cell")
async def set_cell(
    body: CellIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Make ``staff_id`` the subject teacher of this section and subject."""
    sec, cls = await _section_and_class(db, body.section_id)
    await _check_offered(db, cls, body.subject_id)
    current = list((await db.execute(
        select(TeachingAssignment).where(
            TeachingAssignment.section_id == sec.id,
            TeachingAssignment.subject_id == uuid.UUID(body.subject_id), _current(),
        )
    )).scalars())
    primary = next((a for a in current if a.role == "primary"), None)
    if body.staff_id is None:
        if primary is not None:
            await _end(db, primary)
        return {"section_id": body.section_id, "subject_id": body.subject_id, "staff_id": None}
    st = await _check_staff(db, body.staff_id)
    if primary is not None and str(primary.staff_id) == str(st.id):
        if body.periods_per_week is not None:
            primary.periods_per_week = body.periods_per_week
            await db.flush()
        return _out(primary, st)
    if primary is not None:
        await _end(db, primary)
    # The new subject teacher may already be in the cell as a co-teacher.
    for a in current:
        if a is not primary and str(a.staff_id) == str(st.id):
            await _end(db, a)
    row = TeachingAssignment(
        school_id=active_school_id(principal), academic_year_id=cls.academic_year_id,
        section_id=sec.id, subject_id=uuid.UUID(body.subject_id), staff_id=st.id, role="primary",
        periods_per_week=body.periods_per_week, from_date=date_cls.today(), source="grid",
        created_by=uuid.UUID(str(principal.user_id)) if principal.user_id else None,
    )
    db.add(row)
    await db.flush()
    return _out(row, st)


class AssignmentIn(BaseModel):
    section_id: str
    subject_id: str
    staff_id: str
    role: str = Field(default="co-teacher", pattern=r"^(co-teacher|lab)$")


@router.post("", status_code=status.HTTP_201_CREATED)
async def add_assignment(
    body: AssignmentIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """A second teacher on a subject: a co-teacher, or the lab teacher."""
    sec, cls = await _section_and_class(db, body.section_id)
    await _check_offered(db, cls, body.subject_id)
    st = await _check_staff(db, body.staff_id)
    taken = (await db.execute(
        select(TeachingAssignment).where(
            TeachingAssignment.section_id == sec.id, TeachingAssignment.subject_id == uuid.UUID(body.subject_id),
            TeachingAssignment.staff_id == st.id, _current(),
        )
    )).scalar_one_or_none()
    if taken is not None:
        raise ConflictError(f"{_name(st.first_name, st.last_name)} already teaches this subject here ({taken.role}).")
    row = TeachingAssignment(
        school_id=active_school_id(principal), academic_year_id=cls.academic_year_id,
        section_id=sec.id, subject_id=uuid.UUID(body.subject_id), staff_id=st.id, role=body.role,
        from_date=date_cls.today(), source="grid",
        created_by=uuid.UUID(str(principal.user_id)) if principal.user_id else None,
    )
    db.add(row)
    await db.flush()
    return _out(row, st)


@router.delete("/{assignment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def end_assignment(
    assignment_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    try:
        aid = uuid.UUID(assignment_id)
    except ValueError:
        raise NotFoundError("Assignment not found")
    row = (await db.execute(
        select(TeachingAssignment).where(TeachingAssignment.id == aid, _current())
    )).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Assignment not found")
    await _end(db, row)


@router.get("")
async def list_assignments(
    section_id: str | None = None,
    staff_id: str | None = None,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """Current assignments, for one section or one teacher (staff use)."""
    q = (select(TeachingAssignment, Staff, Subject)
         .join(Staff, Staff.id == TeachingAssignment.staff_id)
         .join(Subject, Subject.id == TeachingAssignment.subject_id)
         .where(_current()))
    if section_id:
        q = q.where(TeachingAssignment.section_id == uuid.UUID(section_id))
    if staff_id:
        q = q.where(TeachingAssignment.staff_id == uuid.UUID(staff_id))
    return [{**_out(ta, st), "subject": sub.name} for ta, st, sub in (await db.execute(q)).all()]


@router.get("/mine")
async def my_assignments(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """The caller's own teaching: every section and subject they teach."""
    sid = await my_staff_id(principal, db)
    if sid is None:
        return []
    # Classes in teaching order (Nursery, LKG, UKG, Class 1 … 12), the same rule
    # as the class and section lists. ORDER BY level, name read the name as
    # text whenever level was unset: Class 10 before Class 2 (Teacher BUG-005).
    ta, sub, sec, c = TeachingAssignment, Subject, Section, SchoolClass
    rows = (await db.execute(
        select(ta.id, ta.section_id, ta.subject_id, ta.role, ta.periods_per_week,
               sub.name.label("subject"), sec.name.label("section"),
               c.name.label("class_name"), c.id.label("class_id"))
        .join(sub, sub.id == ta.subject_id)
        .join(sec, sec.id == ta.section_id)
        .join(c, c.id == sec.class_id)
        .where(ta.staff_id == uuid.UUID(sid), ta.to_date.is_(None))
        .order_by(*class_teaching_order(c), sec.name, sub.name)
    )).all()
    return [{
        "id": str(r.id), "section_id": str(r.section_id), "subject_id": str(r.subject_id), "role": r.role,
        "periods_per_week": r.periods_per_week, "subject": r.subject, "section": r.section,
        "class_id": str(r.class_id), "class_name": r.class_name,
    } for r in rows]


@router.get("/unmatched")
async def unmatched_mappings(
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """Old subject-mapping rows (names, not ids) whose subjects did not become
    assignments, and why — what the principal still has to place by hand."""
    out: list[dict] = []
    classes = list((await db.execute(select(SchoolClass))).scalars())
    for rec in (await db.execute(select(ModuleRecord).where(ModuleRecord.module == "subject-mapping"))).scalars():
        d = rec.data or {}
        problems: list[str] = []
        st = None
        try:
            st = (await db.execute(select(Staff).where(Staff.id == uuid.UUID(str(d.get("employeeId")))))).scalar_one_or_none()
        except (ValueError, TypeError):
            pass
        if st is None:
            problems.append("the teacher is no longer on staff")
        cname = str(d.get("className") or "").strip()
        cls = next((c for c in classes if c.name.strip().lower() == cname.lower()), None)
        if cls is None:
            problems.append(f"no class called '{cname}'")
        missing: list[str] = []
        if cls is not None:
            offered = {s.name.strip().lower() for s in await class_subjects(db, cls)}
            missing = [str(x) for x in (d.get("subjects") or []) if str(x).strip().lower() not in offered]
            sec_name = re.sub(r"^\s*section\s+", "", str(d.get("section") or ""), flags=re.I).strip().lower()
            if sec_name and sec_name != "all sections":
                names = {n.strip().lower() for n in (await db.execute(
                    select(Section.name).where(Section.class_id == cls.id))).scalars()}
                if sec_name not in names:
                    problems.append(f"no section '{sec_name.upper()}' in {cls.name}")
        if missing:
            problems.append(f"{', '.join(missing)} {'is' if len(missing) == 1 else 'are'} not a subject of {cname}")
        if problems:
            out.append({
                "id": str(rec.id), "employee": d.get("employee"), "class_name": cname,
                "section": d.get("section"), "subjects": d.get("subjects") or [], "problems": problems,
            })
    return out


# ---------------------------------------------------------------------------
# Students and parents: My Teachers
# ---------------------------------------------------------------------------
async def section_teachers(db: AsyncSession, section_id) -> dict:
    """A section's class teacher and every subject with its teachers.

    Subjects nobody has been assigned to are listed with no teacher — the
    family sees the gap rather than a shorter list that looks complete.
    """
    sec, cls = await _section_and_class(db, section_id)
    subjects = await class_subjects(db, cls)
    rows = (await db.execute(text(
        "SELECT ta.subject_id, ta.role, ta.periods_per_week, st.id AS staff_id, st.first_name, st.last_name, "
        "       st.user_id, st.designation "
        "  FROM teaching_assignments ta JOIN staff st ON st.id = ta.staff_id "
        " WHERE ta.section_id = :s AND ta.to_date IS NULL AND st.status = 'active'"
    ), {"s": str(sec.id)})).all()
    by_subject: dict[str, list] = {}
    for r in rows:
        by_subject.setdefault(str(r.subject_id), []).append(r)
    if subjects and all(sub.class_id is None for sub in subjects):
        # Subjects set up once for the whole school, not per class: the list is
        # every subject taught anywhere (Accountancy for Class 8). A family sees
        # the ones this section actually has — assigned, or on its timetable.
        on_timetable = {str(x) for x in (await db.execute(text(
            "SELECT DISTINCT subject_id FROM timetable_slots WHERE section_id = :s AND subject_id IS NOT NULL"
        ), {"s": str(sec.id)})).scalars()}
        subjects = [sub for sub in subjects if str(sub.id) in by_subject or str(sub.id) in on_timetable]
    ct = None
    if sec.class_teacher_id:
        t = (await db.execute(select(Staff).where(Staff.id == sec.class_teacher_id))).scalar_one_or_none()
        if t is not None:
            ct = {"staff_id": str(t.id), "name": _name(t.first_name, t.last_name),
                  "user_id": str(t.user_id) if t.user_id else None}
    # Periods a week as the timetable runs them; the figure typed on the
    # teaching assignment only where the timetable has none. The column read
    # "—" for every subject while the timetable had six of each (Parent BUG-046).
    on_week = {str(r.subject_id): int(r.n) for r in (await db.execute(text(
        "SELECT subject_id, COUNT(*) AS n FROM timetable_slots WHERE section_id = :s AND subject_id IS NOT NULL "
        "AND COALESCE(is_break, false) = false GROUP BY subject_id"
    ), {"s": str(sec.id)})).all()}
    subjects_out = []
    for sub in subjects:
        teachers = sorted(by_subject.get(str(sub.id), []),
                          key=lambda r: (ROLES.index(r.role) if r.role in ROLES else 9, r.first_name or ""))
        subjects_out.append({
            "subject_id": str(sub.id), "subject": sub.name,
            "periods_per_week": on_week.get(str(sub.id)) or next((r.periods_per_week for r in teachers if r.role == "primary"), None),
            "teachers": [{
                "staff_id": str(r.staff_id), "name": _name(r.first_name, r.last_name), "role": r.role,
                "user_id": str(r.user_id) if r.user_id else None,
            } for r in teachers],
        })
    return {
        "section_id": str(sec.id), "class_label": f"{cls.name} · {sec.name}",
        "class_teacher": ct, "subjects": subjects_out,
    }


@family_router.get("/students/me/teachers")
async def my_teachers(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """The signed-in student's class teacher and subject teachers."""
    st = (await db.execute(
        select(Student).where(Student.user_id == uuid.UUID(str(principal.user_id))).limit(1)
    )).scalar_one_or_none() if principal.user_id else None
    if st is None:
        raise NotFoundError("No student record linked to this account")
    if st.section_id is None:
        return {"section_id": None, "class_label": None, "class_teacher": None, "subjects": []}
    return await section_teachers(db, st.section_id)


@family_router.get("/guardians/me/children/{child_id}/teachers")
async def child_teachers(
    child_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """The same, for a parent's own child (404 for anyone else's)."""
    c = await _owned_child(db, principal, child_id)
    if not c.section_id:
        return {"section_id": None, "class_label": None, "class_teacher": None, "subjects": []}
    return await section_teachers(db, c.section_id)


__all__ = ["router", "family_router", "section_teachers", "class_subjects"]
