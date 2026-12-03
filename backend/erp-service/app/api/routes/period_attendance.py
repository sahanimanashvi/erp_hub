"""Attendance by period and subject.

The teacher of a period marks who is there, from the timetable: the day's periods of
a section come from timetable_slots, and the sheet starts from the daily register
(a student marked absent for the day starts absent in every period). Reports give,
per student and subject, the periods held and attended, so a school can see that a
student came to school but keeps missing one subject.

A teacher marks only sections they teach; nobody marks a day that has not happened.
"""

from __future__ import annotations

from datetime import date as date_cls
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import assert_section_in_scope, is_teacher, my_section_ids, my_staff_id
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.routes.people import _owned_child

router = APIRouter(prefix="/api/erp/period-attendance", tags=["period-attendance"])

_view = require(Permission.STUDENT_READ)
_edit = require(Permission.GRADE_WRITE)


def _iso(v: Any) -> str | None:
    return v.isoformat() if v is not None else None


_SLOT_SQL = (
    "SELECT t.section_id::text AS section_id, t.period_no, t.start_time, t.end_time, t.subject_id::text AS subject_id, "
    "sub.name AS subject, t.teacher_id::text AS teacher_id, NULLIF(trim(concat(st.first_name, ' ', st.last_name)), '') AS teacher, "
    "c.name AS class_name, sec.name AS section_name, "
    "(SELECT COUNT(*) FROM period_attendance pa WHERE pa.section_id = t.section_id AND pa.date = :d AND pa.period_no = t.period_no) AS marked, "
    "(SELECT COUNT(*) FROM students s WHERE s.section_id = t.section_id AND s.status = 'active') AS strength "
    "FROM timetable_slots t LEFT JOIN subjects sub ON sub.id = t.subject_id LEFT JOIN staff st ON st.id = t.teacher_id "
    "JOIN sections sec ON sec.id = t.section_id LEFT JOIN classes c ON c.id = sec.class_id "
    "WHERE t.day_of_week = :w AND NOT COALESCE(t.is_break, false) "
)


def _slot_out(r: Any) -> dict:
    return {"section_id": r.section_id, "period_no": r.period_no, "start_time": _iso(r.start_time)[:5] if r.start_time else None,
            "end_time": _iso(r.end_time)[:5] if r.end_time else None, "subject_id": r.subject_id, "subject": r.subject,
            "teacher_id": r.teacher_id, "teacher": r.teacher, "class_name": r.class_name, "section_name": r.section_name,
            "marked": int(r.marked), "strength": int(r.strength)}


@router.get("/periods")
async def periods(
    on: date_cls = Query(alias="date"),
    section_id: str | None = None,
    mine: bool = False,
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """A day's periods: of one section, or (mine=true) the ones the caller teaches."""
    sql, p = _SLOT_SQL, {"d": on, "w": on.weekday()}
    if section_id:
        sql += "AND t.section_id = CAST(:s AS uuid) "
        p["s"] = section_id
    if mine:
        staff = await my_staff_id(principal, db)
        if staff is None:
            return []
        sql += "AND t.teacher_id = CAST(:t AS uuid) "
        p["t"] = staff
    elif not section_id:
        raise ValidationError("Choose a class")
    rows = (await db.execute(text(sql + "ORDER BY t.start_time NULLS LAST, t.period_no, c.level, sec.name"), p)).all()
    scope = await my_section_ids(principal, db)
    return [_slot_out(r) for r in rows if scope is None or r.section_id in scope]


@router.get("/sheet")
async def sheet(
    section_id: str,
    period_no: int,
    on: date_cls = Query(alias="date"),
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    slot = (await db.execute(text(_SLOT_SQL + "AND t.section_id = CAST(:s AS uuid) AND t.period_no = :n"),
                             {"d": on, "w": on.weekday(), "s": section_id, "n": period_no})).first()
    rows = (await db.execute(text(
        "SELECT s.id::text AS id, s.first_name, s.last_name, s.roll_no, s.admission_no, pa.status, pa.subject_name, "
        "  (SELECT a.status FROM attendance a WHERE a.person_type = 'student' AND a.person_id = s.id AND a.date = :d LIMIT 1) AS day_status "
        "FROM students s LEFT JOIN period_attendance pa ON pa.student_id = s.id AND pa.date = :d AND pa.period_no = :n "
        "WHERE s.section_id = CAST(:s AS uuid) AND s.status = 'active' ORDER BY NULLIF(regexp_replace(COALESCE(s.roll_no, ''), '\\D', '', 'g'), '')::int NULLS LAST, s.roll_no, s.first_name"
    ), {"d": on, "n": period_no, "s": section_id})).all()
    marked = any(r.status for r in rows)
    return {
        "date": on.isoformat(), "section_id": section_id, "period_no": period_no,
        "slot": _slot_out(slot) if slot else None, "marked": marked,
        "subject": next((r.subject_name for r in rows if r.subject_name), None) or (slot.subject if slot else None),
        "students": [{"student_id": r.id, "name": f"{r.first_name} {r.last_name or ''}".strip(), "roll_no": r.roll_no,
                      "admission_no": r.admission_no, "status": r.status, "day_status": r.day_status} for r in rows],
    }


class Mark(BaseModel):
    student_id: str
    status: str = Field(pattern=r"^(present|absent|late)$")


class SheetIn(BaseModel):
    section_id: str
    date: date_cls
    period_no: int = Field(ge=0, le=20)
    subject_id: str | None = None
    records: list[Mark] = Field(min_length=1, max_length=300)


@router.put("/sheet")
async def save_sheet(body: SheetIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    if body.date > date_cls.today():
        raise ValidationError("Attendance can't be marked for a day that hasn't happened yet")
    await assert_section_in_scope(body.section_id, principal, db, what="class")
    slot = (await db.execute(text(
        "SELECT t.subject_id::text AS subject_id, sub.name AS subject, t.teacher_id::text AS teacher_id FROM timetable_slots t "
        "LEFT JOIN subjects sub ON sub.id = t.subject_id WHERE t.section_id = CAST(:s AS uuid) AND t.day_of_week = :w AND t.period_no = :n"
    ), {"s": body.section_id, "w": body.date.weekday(), "n": body.period_no})).first()
    subject_id = body.subject_id or (slot.subject_id if slot else None)
    if subject_id is None:
        raise ValidationError("This period has no subject on the timetable; choose the subject taught")
    subject = (await db.execute(text("SELECT name FROM subjects WHERE id = CAST(:i AS uuid)"), {"i": subject_id})).scalar_one_or_none()
    if subject is None:
        raise NotFoundError("Subject not found")
    ids = [r.student_id for r in body.records]
    ok = {r[0] for r in (await db.execute(text(
        "SELECT id::text FROM students WHERE id = ANY(CAST(:ids AS uuid[])) AND section_id = CAST(:s AS uuid)"
    ), {"ids": ids, "s": body.section_id})).all()}
    if len(ok) != len(set(ids)):
        raise ValidationError("Some of these students are not in this class")
    teacher = (await my_staff_id(principal, db)) if is_teacher(principal) else (slot.teacher_id if slot else None)
    sid = active_school_id(principal)
    for r in body.records:
        await db.execute(text(
            "INSERT INTO period_attendance (school_id, section_id, date, period_no, subject_id, subject_name, teacher_id, student_id, status, marked_by) "
            "VALUES (:sc, CAST(:s AS uuid), :d, :n, CAST(:sub AS uuid), :sn, CAST(:t AS uuid), CAST(:st AS uuid), :status, :by) "
            "ON CONFLICT (student_id, date, period_no) DO UPDATE SET status = EXCLUDED.status, subject_id = EXCLUDED.subject_id, "
            "subject_name = EXCLUDED.subject_name, teacher_id = EXCLUDED.teacher_id, marked_by = EXCLUDED.marked_by, updated_at = now()"
        ), {"sc": sid, "s": body.section_id, "d": body.date, "n": body.period_no, "sub": subject_id, "sn": subject, "t": teacher,
            "st": r.student_id, "status": r.status, "by": principal.user_id})
    counts = {k: sum(1 for r in body.records if r.status == k) for k in ("present", "absent", "late")}
    return {"saved": len(body.records), "subject": subject, **counts}


def _summary(rows: list[Any]) -> tuple[list[dict], list[str]]:
    """Per student, per subject: periods held, attended (present or late), percentage."""
    per: dict[str, dict] = {}
    subjects: list[str] = []
    for r in rows:
        subj = r.subject_name or "—"
        if subj not in subjects:
            subjects.append(subj)
        s = per.setdefault(r.student_id, {"student_id": r.student_id, "name": f"{r.first_name} {r.last_name or ''}".strip(),
                                          "roll_no": r.roll_no, "admission_no": r.admission_no, "subjects": {}, "held": 0, "attended": 0})
        x = s["subjects"].setdefault(subj, {"held": 0, "attended": 0, "absent": 0, "late": 0})
        x["held"] += int(r.n)
        x["attended"] += int(r.p) + int(r.l)
        x["absent"] += int(r.a)
        x["late"] += int(r.l)
        s["held"] += int(r.n)
        s["attended"] += int(r.p) + int(r.l)
    for s in per.values():
        for x in s["subjects"].values():
            x["percent"] = round(x["attended"] / x["held"] * 100, 1) if x["held"] else None
        s["percent"] = round(s["attended"] / s["held"] * 100, 1) if s["held"] else None
    def order(s: dict) -> tuple:
        digits = "".join(ch for ch in (s["roll_no"] or "") if ch.isdigit())
        return (int(digits) if digits else 10**9, s["roll_no"] or "", s["name"])

    return sorted(per.values(), key=order), sorted(subjects)


_SUM_SQL = (
    "SELECT pa.student_id::text AS student_id, s.first_name, s.last_name, s.roll_no, s.admission_no, pa.subject_name, "
    "COUNT(*) AS n, COUNT(*) FILTER (WHERE pa.status = 'present') AS p, COUNT(*) FILTER (WHERE pa.status = 'late') AS l, "
    "COUNT(*) FILTER (WHERE pa.status = 'absent') AS a FROM period_attendance pa JOIN students s ON s.id = pa.student_id "
)


def _span(start: date_cls | None, end: date_cls | None) -> tuple[date_cls, date_cls]:
    end = end or date_cls.today()
    return start or (end - timedelta(days=30)), end


@router.get("/report")
async def report(
    section_id: str,
    start: date_cls | None = Query(default=None, alias="from"),
    end: date_cls | None = Query(default=None, alias="to"),
    below: float = Query(default=75, ge=0, le=100),
    principal: Principal = Depends(_view),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """A class's subject-wise attendance over a span, with who is below the threshold in which subject."""
    scope = await my_section_ids(principal, db)
    if scope is not None and section_id not in scope:
        raise NotFoundError("Class not found")
    f, t = _span(start, end)
    rows = (await db.execute(text(_SUM_SQL + "WHERE pa.section_id = CAST(:s AS uuid) AND pa.date BETWEEN :f AND :t "
                                  "GROUP BY pa.student_id, s.first_name, s.last_name, s.roll_no, s.admission_no, pa.subject_name"),
                             {"s": section_id, "f": f, "t": t})).all()
    students, subjects = _summary(rows)
    held = {r.subject_name or "—": int(r.n) for r in (await db.execute(text(
        "SELECT subject_name, COUNT(DISTINCT (date, period_no)) AS n FROM period_attendance WHERE section_id = CAST(:s AS uuid) "
        "AND date BETWEEN :f AND :t GROUP BY subject_name"), {"s": section_id, "f": f, "t": t})).all()}
    short = [{"student_id": s["student_id"], "name": s["name"], "subject": k, "percent": x["percent"], "attended": x["attended"], "held": x["held"]}
             for s in students for k, x in s["subjects"].items() if x["percent"] is not None and x["percent"] < below]
    return {"from": f.isoformat(), "to": t.isoformat(), "subjects": subjects, "periods_held": held, "students": students,
            "below": below, "short": sorted(short, key=lambda x: x["percent"])}


async def _one(db: AsyncSession, student_id: str, f: date_cls, t: date_cls) -> dict:
    rows = (await db.execute(text(_SUM_SQL + "WHERE pa.student_id = CAST(:s AS uuid) AND pa.date BETWEEN :f AND :t "
                                  "GROUP BY pa.student_id, s.first_name, s.last_name, s.roll_no, s.admission_no, pa.subject_name"),
                             {"s": student_id, "f": f, "t": t})).all()
    students, _subjects = _summary(rows)
    s = students[0] if students else {"subjects": {}, "held": 0, "attended": 0, "percent": None}
    return {"from": f.isoformat(), "to": t.isoformat(), "held": s["held"], "attended": s["attended"], "percent": s["percent"],
            "subjects": [{"subject": k, **v} for k, v in sorted(s["subjects"].items())]}


@router.get("/students/{student_id}")
async def for_student(student_id: str, start: date_cls | None = Query(default=None, alias="from"),
                      end: date_cls | None = Query(default=None, alias="to"), _: Principal = Depends(_view),
                      db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    return await _one(db, student_id, *_span(start, end))


@router.get("/mine")
async def mine(start: date_cls | None = Query(default=None, alias="from"), end: date_cls | None = Query(default=None, alias="to"),
               principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    sid = (await db.execute(text("SELECT id::text FROM students WHERE user_id = CAST(:u AS uuid) LIMIT 1"),
                            {"u": str(principal.user_id)})).scalar_one_or_none() if principal.user_id else None
    if sid is None:
        raise NotFoundError("No student record is linked to this account")
    return await _one(db, sid, *_span(start, end))


@router.get("/child/{child_id}")
async def child(child_id: str, start: date_cls | None = Query(default=None, alias="from"), end: date_cls | None = Query(default=None, alias="to"),
                principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    c = await _owned_child(db, principal, child_id)
    return await _one(db, str(c.id), *_span(start, end))
