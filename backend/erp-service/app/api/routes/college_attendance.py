"""College course attendance, the minimum-attendance rule and exam eligibility.

Classes. Each class held for a course and batch is recorded with the hours it counts
for, and every registered student in it is present, absent, or on duty leave (which
counts as present). A student's attendance in a course is the hours attended over the
hours of the classes they were registered for.

The rule (school_settings "college_attendance"): a minimum percentage (UGC: 75), the
lowest percentage that may still be condoned (65), and whether a shortage keeps the
student from the end-semester exam. Between the two, the college may condone the
shortage for a stated reason; below the lower one it cannot. A student kept from the
exam is "detained" in that course: processing the results records it as not passed,
and the course becomes a backlog. Backlog attempts are exempt.
"""

from __future__ import annotations

import datetime as dt
import json
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import ForbiddenError, NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.routes.college_teaching import assert_course_in_scope
from app.api.routes.people import _owned_child

router = APIRouter(prefix="/api/erp/college", tags=["college-attendance"])

_view = require(Permission.ERP_READ)
_edit = require(Permission.ERP_MANAGE)
_mark = require(Permission.GRADE_WRITE)

DEFAULT_RULE = {"minimum": 75.0, "condonable_from": 65.0, "enforce": True}
# Statuses that keep a student from the exam while the rule is enforced.
BLOCKING = ("condonable", "detained")


def _r2(x: float) -> float:
    return float(Decimal(str(x)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


async def attendance_rule(db: AsyncSession) -> dict:
    v = (await db.execute(text("SELECT value FROM school_settings WHERE key = 'college_attendance' LIMIT 1"))).scalar_one_or_none()
    rule = dict(DEFAULT_RULE)
    if isinstance(v, dict):
        for k in rule:
            if k in v and v[k] is not None:
                rule[k] = bool(v[k]) if k == "enforce" else float(v[k])
    return rule


async def attendance_for(db: AsyncSession, registration_ids: list[str], rule: dict | None = None) -> dict[str, dict]:
    """Each registration's attendance: hours held and attended, %, and where it stands against the rule.

    status: none (no classes yet), ok, condoned, condonable (short, may still be condoned), detained (too short
    to condone), exempt (a backlog attempt). ``blocked`` is true when the rule keeps the student from the exam."""
    if not registration_ids:
        return {}
    rule = rule or await attendance_rule(db)
    rows = (await db.execute(text(
        "SELECT r.id::text AS rid, r.kind, COALESCE(SUM(cl.hours), 0) AS held, "
        "COALESCE(SUM(cl.hours) FILTER (WHERE a.status IN ('present','duty')), 0) AS attended, cd.reason AS condoned "
        "FROM college_registrations r LEFT JOIN college_attendance a ON a.registration_id = r.id LEFT JOIN college_classes cl ON cl.id = a.class_id "
        "LEFT JOIN college_condonations cd ON cd.registration_id = r.id "
        "WHERE r.id = ANY(CAST(:r AS uuid[])) GROUP BY r.id, r.kind, cd.reason"), {"r": registration_ids})).all()
    out: dict[str, dict] = {}
    for r in rows:
        held, attended = int(r.held), int(r.attended)
        pct = _r2(attended / held * 100) if held else None
        if r.kind == "backlog":
            st = "exempt"
        elif pct is None:
            st = "none"
        elif pct >= rule["minimum"]:
            st = "ok"
        elif pct >= rule["condonable_from"]:
            st = "condoned" if r.condoned else "condonable"
        else:
            st = "detained"
        out[r.rid] = {"held": held, "attended": attended, "percent": pct, "status": st, "condoned_reason": r.condoned,
                      "blocked": bool(rule["enforce"]) and st in BLOCKING}
    return out


# --------------------------------------------------------------------------- the rule

class RuleIn(BaseModel):
    minimum: float = Field(ge=0, le=100)
    condonable_from: float = Field(ge=0, le=100)
    enforce: bool = True


@router.get("/attendance/rule")
async def get_rule(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    return await attendance_rule(db)


@router.put("/attendance/rule")
async def put_rule(body: RuleIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    if body.condonable_from > body.minimum:
        raise ValidationError("The lowest condonable % cannot be above the minimum")
    sid = active_school_id(principal)
    value = body.model_dump()
    await db.execute(text(
        "INSERT INTO school_settings (school_id, key, value, updated_by) VALUES (:s, 'college_attendance', CAST(:v AS jsonb), :u) "
        "ON CONFLICT (school_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()"),
        {"s": sid, "v": json.dumps(value), "u": principal.user_id})
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.attendance_rule", entity_type="school_settings",
                       entity_id=None, summary=f"Minimum attendance {body.minimum:g}%, condonable from {body.condonable_from:g}%, "
                       f"{'blocks' if body.enforce else 'does not block'} the exam")
    return value


# --------------------------------------------------------------------------- classes

async def _course_batch(db: AsyncSession, course_id: str, batch_id: str) -> Any:
    row = (await db.execute(text(
        "SELECT c.code, c.title, b.name AS batch FROM college_courses c JOIN college_batches b ON b.programme_id = c.programme_id "
        "WHERE c.id = CAST(:c AS uuid) AND b.id = CAST(:b AS uuid)"), {"c": course_id, "b": batch_id})).first()
    if row is None:
        raise NotFoundError("That course is not in this batch's programme")
    return row


@router.get("/courses/{course_id}/classes")
async def list_classes(course_id: str, batch_id: str, principal: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    await assert_course_in_scope(principal, db, course_id, batch_id)
    rows = (await db.execute(text(
        "SELECT cl.id::text AS id, cl.held_on, cl.slot, cl.hours, cl.topic, "
        "count(a.*) FILTER (WHERE a.status = 'present') AS present, count(a.*) FILTER (WHERE a.status = 'absent') AS absent, "
        "count(a.*) FILTER (WHERE a.status = 'duty') AS duty FROM college_classes cl LEFT JOIN college_attendance a ON a.class_id = cl.id "
        "WHERE cl.course_id = CAST(:c AS uuid) AND cl.batch_id = CAST(:b AS uuid) GROUP BY cl.id ORDER BY cl.held_on DESC, cl.slot DESC"),
        {"c": course_id, "b": batch_id})).all()
    return [{"id": r.id, "held_on": r.held_on.isoformat(), "slot": r.slot, "hours": r.hours, "topic": r.topic,
             "present": r.present, "absent": r.absent, "duty": r.duty} for r in rows]


@router.get("/courses/{course_id}/register")
async def class_register(course_id: str, batch_id: str, class_id: str | None = None, principal: Principal = Depends(_view),
                         db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Who is registered for the course in this batch, with their mark in one class (when given) and their attendance so far."""
    await assert_course_in_scope(principal, db, course_id, batch_id)
    head = await _course_batch(db, course_id, batch_id)
    regs = (await db.execute(text(
        "SELECT r.id::text AS rid, r.student_id::text AS sid, r.kind, r.attempt, s.first_name, s.last_name, s.admission_no, cs.university_reg_no AS reg "
        "FROM college_registrations r JOIN students s ON s.id = r.student_id LEFT JOIN college_students cs ON cs.student_id = r.student_id "
        "WHERE r.course_id = CAST(:c AS uuid) AND r.batch_id = CAST(:b AS uuid) AND r.status = 'registered' ORDER BY s.first_name, s.last_name"),
        {"c": course_id, "b": batch_id})).all()
    marked: dict[str, str] = {}
    cls = None
    if class_id:
        cls = (await db.execute(text("SELECT id::text AS id, held_on, slot, hours, topic FROM college_classes WHERE id = CAST(:i AS uuid) "
                                     "AND course_id = CAST(:c AS uuid) AND batch_id = CAST(:b AS uuid)"), {"i": class_id, "c": course_id, "b": batch_id})).first()
        if cls is None:
            raise NotFoundError("Class not found")
        marked = {r.rid: r.status for r in (await db.execute(text(
            "SELECT registration_id::text AS rid, status FROM college_attendance WHERE class_id = CAST(:i AS uuid)"), {"i": class_id})).all()}
    att = await attendance_for(db, [r.rid for r in regs])
    return {"course": {"id": course_id, "code": head.code, "title": head.title}, "batch": head.batch,
            "class": None if cls is None else {"id": cls.id, "held_on": cls.held_on.isoformat(), "slot": cls.slot, "hours": cls.hours, "topic": cls.topic},
            "students": [{"registration_id": r.rid, "student_id": r.sid, "name": f"{r.first_name} {r.last_name or ''}".strip(), "admission_no": r.admission_no,
                          "university_reg_no": r.reg, "kind": r.kind, "status": marked.get(r.rid), "attendance": att.get(r.rid)} for r in regs]}


class MarkIn(BaseModel):
    registration_id: str
    status: str = Field(pattern=r"^(present|absent|duty)$")


class ClassIn(BaseModel):
    batch_id: str
    held_on: dt.date
    slot: int = Field(default=1, ge=1, le=12)
    hours: int = Field(default=1, ge=1, le=8)
    topic: str | None = Field(default=None, max_length=200)
    marks: list[MarkIn] = Field(min_length=1, max_length=500)


@router.put("/courses/{course_id}/classes")
async def save_class(course_id: str, body: ClassIn, principal: Principal = Depends(_mark), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Record a class and who was there. Saving the same day and slot again updates it."""
    await _course_batch(db, course_id, body.batch_id)
    await assert_course_in_scope(principal, db, course_id, body.batch_id)
    if body.held_on > dt.date.today():
        raise ValidationError("A class cannot be marked before the day it is held")
    regs = {r[0] for r in (await db.execute(text(
        "SELECT id::text FROM college_registrations WHERE course_id = CAST(:c AS uuid) AND batch_id = CAST(:b AS uuid) AND status = 'registered'"),
        {"c": course_id, "b": body.batch_id})).all()}
    stray = [m.registration_id for m in body.marks if m.registration_id not in regs]
    if stray:
        raise ValidationError(f"{len(stray)} of these students are not registered for this course")
    sid = active_school_id(principal)
    class_id = (await db.execute(text(
        "INSERT INTO college_classes (school_id, course_id, batch_id, held_on, slot, hours, topic, taken_by) "
        "VALUES (:s, CAST(:c AS uuid), CAST(:b AS uuid), :d, :n, :h, :t, :u) "
        "ON CONFLICT (course_id, batch_id, held_on, slot) DO UPDATE SET hours = EXCLUDED.hours, topic = EXCLUDED.topic, "
        "taken_by = EXCLUDED.taken_by, updated_at = now() RETURNING id::text"),
        {"s": sid, "c": course_id, "b": body.batch_id, "d": body.held_on, "n": body.slot, "h": body.hours, "t": (body.topic or "").strip() or None,
         "u": principal.user_id})).scalar_one()
    for m in body.marks:
        await db.execute(text(
            "INSERT INTO college_attendance (class_id, registration_id, school_id, status) VALUES (CAST(:c AS uuid), CAST(:r AS uuid), :s, :st) "
            "ON CONFLICT (class_id, registration_id) DO UPDATE SET status = EXCLUDED.status, updated_at = now()"),
            {"c": class_id, "r": m.registration_id, "s": sid, "st": m.status})
    counts = {k: sum(1 for m in body.marks if m.status == k) for k in ("present", "absent", "duty")}
    return {"id": class_id, **counts}


@router.delete("/classes/{class_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_class(class_id: str, principal: Principal = Depends(_mark), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> None:
    cl = (await db.execute(text("SELECT course_id::text AS c, batch_id::text AS b FROM college_classes WHERE id = CAST(:i AS uuid)"), {"i": class_id})).first()
    if cl is None:
        raise NotFoundError("Class not found")
    await assert_course_in_scope(principal, db, cl.c, cl.b)
    row = (await db.execute(text(
        "DELETE FROM college_classes cl USING college_courses c WHERE cl.id = CAST(:i AS uuid) AND c.id = cl.course_id "
        "RETURNING c.code, cl.held_on, cl.slot"), {"i": class_id})).first()
    if row is None:
        raise NotFoundError("Class not found")
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="college.class_deleted",
                       entity_type="college_class", entity_id=class_id, summary=f"{row.code} class of {row.held_on} (slot {row.slot}) removed")


# --------------------------------------------------------------------------- eligibility

@router.get("/batches/{batch_id}/attendance")
async def batch_attendance(batch_id: str, semester_no: int, _: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Every student's attendance in every course of the semester, against the rule."""
    b = (await db.execute(text("SELECT name FROM college_batches WHERE id = CAST(:b AS uuid)"), {"b": batch_id})).first()
    if b is None:
        raise NotFoundError("Batch not found")
    rule = await attendance_rule(db)
    regs = (await db.execute(text(
        "SELECT r.id::text AS rid, r.student_id::text AS sid, r.course_id::text AS cid, s.first_name, s.last_name, s.admission_no, cs.university_reg_no AS reg "
        "FROM college_registrations r JOIN students s ON s.id = r.student_id LEFT JOIN college_students cs ON cs.student_id = r.student_id "
        "WHERE r.batch_id = CAST(:b AS uuid) AND r.semester_no = :n AND r.status = 'registered' ORDER BY s.first_name, s.last_name"),
        {"b": batch_id, "n": semester_no})).all()
    courses = (await db.execute(text(
        "SELECT c.id::text AS id, c.code, c.title, count(cl.id) AS classes, COALESCE(sum(cl.hours), 0) AS hours FROM college_courses c "
        "LEFT JOIN college_classes cl ON cl.course_id = c.id AND cl.batch_id = CAST(:b AS uuid) "
        "WHERE c.id = ANY(CAST(:c AS uuid[])) GROUP BY c.id ORDER BY c.code"), {"b": batch_id, "c": list({r.cid for r in regs}) or []})).all()
    att = await attendance_for(db, [r.rid for r in regs], rule)
    students: dict[str, dict] = {}
    for r in regs:
        s = students.setdefault(r.sid, {"student_id": r.sid, "name": f"{r.first_name} {r.last_name or ''}".strip(), "admission_no": r.admission_no,
                                        "university_reg_no": r.reg, "courses": {}})
        s["courses"][r.cid] = {"registration_id": r.rid, **att.get(r.rid, {})}
    return {"batch": b.name, "semester_no": semester_no, "rule": rule,
            "courses": [{"id": c.id, "code": c.code, "title": c.title, "classes": c.classes, "hours": int(c.hours)} for c in courses],
            "students": list(students.values()),
            "short": sum(1 for s in students.values() for c in s["courses"].values() if c.get("status") in BLOCKING)}


class CondoneIn(BaseModel):
    reason: str = Field(min_length=3, max_length=300)


async def _registration_label(db: AsyncSession, registration_id: str) -> Any:
    row = (await db.execute(text(
        "SELECT c.code, s.first_name, s.last_name FROM college_registrations r JOIN college_courses c ON c.id = r.course_id "
        "JOIN students s ON s.id = r.student_id WHERE r.id = CAST(:r AS uuid)"), {"r": registration_id})).first()
    if row is None:
        raise NotFoundError("Registration not found")
    return row


@router.post("/registrations/{registration_id}/condone")
async def condone(registration_id: str, body: CondoneIn, principal: Principal = Depends(_edit),
                  db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Condone a shortage between the condonable floor and the minimum, so the student may sit the exam."""
    label = await _registration_label(db, registration_id)
    rule = await attendance_rule(db)
    a = (await attendance_for(db, [registration_id], rule))[registration_id]
    if a["status"] in ("ok", "none", "exempt", "condoned"):
        raise ValidationError("There is no shortage to condone")
    if a["status"] == "detained":
        raise ValidationError(f"Attendance is {a['percent']:g}%; only a shortage from {rule['condonable_from']:g}% up can be condoned")
    sid = active_school_id(principal)
    await db.execute(text("INSERT INTO college_condonations (registration_id, school_id, reason, condoned_by) VALUES (CAST(:r AS uuid), :s, :t, :u)"),
                     {"r": registration_id, "s": sid, "t": body.reason.strip(), "u": principal.user_id})
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.attendance_condoned", entity_type="college_registration",
                       entity_id=registration_id, summary=f"{label.first_name} {label.last_name or ''}: {label.code} shortage at {a['percent']:g}% condoned — {body.reason.strip()}")
    return (await attendance_for(db, [registration_id], rule))[registration_id]


@router.delete("/registrations/{registration_id}/condone")
async def revoke_condonation(registration_id: str, principal: Principal = Depends(_edit),
                             db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    label = await _registration_label(db, registration_id)
    res = await db.execute(text("DELETE FROM college_condonations WHERE registration_id = CAST(:r AS uuid)"), {"r": registration_id})
    if not res.rowcount:
        raise NotFoundError("This shortage was not condoned")
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="college.condonation_revoked",
                       entity_type="college_registration", entity_id=registration_id, summary=f"{label.first_name} {label.last_name or ''}: {label.code} condonation withdrawn")
    return (await attendance_for(db, [registration_id]))[registration_id]


# --------------------------------------------------------------------------- students and parents

async def _semester_attendance(db: AsyncSession, student_id: str) -> dict:
    """A student's attendance in each course of their batch's current semester."""
    rule = await attendance_rule(db)
    sem = (await db.execute(text(
        "SELECT b.current_semester FROM college_students cs JOIN college_batches b ON b.id = cs.batch_id WHERE cs.student_id = CAST(:s AS uuid)"),
        {"s": student_id})).scalar_one_or_none()
    if sem is None:
        return {"semester_no": None, "rule": rule, "courses": []}
    regs = (await db.execute(text(
        "SELECT r.id::text AS rid, c.code, c.title FROM college_registrations r JOIN college_courses c ON c.id = r.course_id "
        "WHERE r.student_id = CAST(:s AS uuid) AND r.semester_no = :n AND r.status = 'registered' ORDER BY c.code"), {"s": student_id, "n": sem})).all()
    att = await attendance_for(db, [r.rid for r in regs], rule)
    return {"semester_no": sem, "rule": rule,
            "courses": [{"code": r.code, "title": r.title, **{k: v for k, v in att.get(r.rid, {}).items() if k != "condoned_reason"}} for r in regs]}


@router.get("/attendance/mine")
async def my_attendance(principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    sid = (await db.execute(text("SELECT id::text FROM students WHERE user_id = CAST(:u AS uuid) LIMIT 1"), {"u": str(principal.user_id)})).scalar_one_or_none() \
        if principal.user_id else None
    if sid is None:
        raise ForbiddenError("No student record is linked to this account")
    return await _semester_attendance(db, sid)


@router.get("/attendance/child/{child_id}")
async def child_attendance(child_id: str, principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    c = await _owned_child(db, principal, child_id)
    return await _semester_attendance(db, str(c.id))
