"""College progression (ATKT) and supplementary exams.

ATKT, "allowed to keep terms": a student may move into the next year carrying some
failed courses, up to the college's limit (school_settings "college_progression":
``max_backlogs``, checked at the change of year or every semester). The progression
report shows each student as clear, ATKT (carrying backlogs within the limit) or over
the limit; the principal then detains those over it (college_students.status
'detained', so they leave the batch's billing and registration) and can reinstate a
student once they have cleared enough.

Supplementary exams: a re-exam sitting for a course in a supplementary session.
Scheduling one registers every student with that course outstanding (their latest
attempt failed) for their next attempt, carrying their internal marks forward, so only
the end-semester part is entered again. Students and parents see the sittings for
their own outstanding courses.
"""

from __future__ import annotations

import datetime as dt
import json
from typing import Any

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError, ValidationError
from skolar_common.notify import guardians_of_student, notify_users
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.routes.college_academics import _student_record
from app.api.routes.people import _owned_child

router = APIRouter(prefix="/api/erp/college", tags=["college-progression"])

_view = require(Permission.ERP_READ)
_edit = require(Permission.ERP_MANAGE)

DEFAULT_RULE = {"max_backlogs": 4, "check": "year"}


async def progression_rule(db: AsyncSession) -> dict:
    v = (await db.execute(text("SELECT value FROM school_settings WHERE key = 'college_progression' LIMIT 1"))).scalar_one_or_none()
    rule = dict(DEFAULT_RULE)
    if isinstance(v, dict):
        if isinstance(v.get("max_backlogs"), int):
            rule["max_backlogs"] = v["max_backlogs"]
        if v.get("check") in ("year", "semester"):
            rule["check"] = v["check"]
    return rule


class RuleIn(BaseModel):
    max_backlogs: int = Field(ge=0, le=40)
    check: str = Field(default="year", pattern=r"^(year|semester)$")


@router.get("/progression/rule")
async def get_rule(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    return await progression_rule(db)


@router.put("/progression/rule")
async def put_rule(body: RuleIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    sid = active_school_id(principal)
    await db.execute(text(
        "INSERT INTO school_settings (school_id, key, value, updated_by) VALUES (:s, 'college_progression', CAST(:v AS jsonb), :u) "
        "ON CONFLICT (school_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()"),
        {"s": sid, "v": json.dumps(body.model_dump()), "u": principal.user_id})
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.progression_rule", entity_type="school_settings",
                       summary=f"ATKT: up to {body.max_backlogs} backlogs, checked every {body.check}")
    return body.model_dump()


# --------------------------------------------------------------------------- progression

async def _batch(db: AsyncSession, batch_id: str) -> Any:
    b = (await db.execute(text(
        "SELECT b.id::text AS id, b.name, b.current_semester, b.status, p.total_semesters FROM college_batches b "
        "JOIN college_programmes p ON p.id = b.programme_id WHERE b.id = CAST(:b AS uuid)"), {"b": batch_id})).first()
    if b is None:
        raise NotFoundError("Batch not found")
    return b


async def _standing(db: AsyncSession, batch_id: str) -> tuple[Any, dict, list[dict]]:
    b = await _batch(db, batch_id)
    rule = await progression_rule(db)
    rows = (await db.execute(text(
        "SELECT cs.student_id::text AS sid, cs.status, cs.university_reg_no AS reg, s.first_name, s.last_name, s.admission_no "
        "FROM college_students cs JOIN students s ON s.id = cs.student_id WHERE cs.batch_id = CAST(:b AS uuid) AND cs.status IN ('studying','detained') "
        "ORDER BY s.first_name, s.last_name"), {"b": batch_id})).all()
    out = []
    for r in rows:
        # Published results only: the same record the student and their parents see, so nobody is detained
        # for a backlog their own results page does not show yet.
        rec = await _student_record(db, r.sid, published_only=True)
        n = len(rec["backlogs"])
        if r.status == "detained":
            st = "detained"
        elif n == 0:
            st = "clear"
        elif n <= rule["max_backlogs"]:
            st = "atkt"
        else:
            st = "over_limit"
        out.append({"student_id": r.sid, "name": f"{r.first_name} {r.last_name or ''}".strip(), "admission_no": r.admission_no, "university_reg_no": r.reg,
                    "status": st, "cgpa": rec["cgpa"], "backlogs": [{"code": x["code"], "title": x["title"], "semester_no": x["semester_no"]} for x in rec["backlogs"]]})
    return b, rule, out


async def _unpublished(db: AsyncSession, batch_id: str) -> int:
    """Processed results of this batch's students not yet released (a supplementary pass among them would clear a backlog)."""
    return int((await db.execute(text(
        "SELECT count(*) FROM college_results res JOIN college_registrations r ON r.id = res.registration_id "
        "JOIN college_students cs ON cs.student_id = r.student_id "
        "WHERE cs.batch_id = CAST(:b AS uuid) AND res.published_at IS NULL"), {"b": batch_id})).scalar_one())


@router.get("/batches/{batch_id}/progression")
async def batch_progression(batch_id: str, _: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Who may move on: clear, ATKT (backlogs within the limit), over the limit, or already detained."""
    b, rule, out = await _standing(db, batch_id)
    year_change = b.current_semester % 2 == 0
    return {"batch": b.name, "current_semester": b.current_semester, "total_semesters": b.total_semesters, "rule": rule,
            # Whether the rule bites at the batch's next move: always, or only into a new year.
            "applies_now": rule["check"] == "semester" or year_change,
            "students": out, "counts": {k: sum(1 for s in out if s["status"] == k) for k in ("clear", "atkt", "over_limit", "detained")},
            "unpublished": await _unpublished(db, batch_id)}


async def _tell(db: AsyncSession, school_id, student_id: str, title: str, body: str, actor) -> None:
    users = list((await db.execute(text("SELECT user_id::text FROM students WHERE id = CAST(:s AS uuid) AND user_id IS NOT NULL"), {"s": student_id})).scalars().all())
    users += await guardians_of_student(db, student_id)
    await notify_users(db, school_id=school_id, user_ids=users, kind="progression", title=title, body=body, reference_id=student_id, exclude=actor)


@router.post("/batches/{batch_id}/progression/apply")
async def apply_progression(batch_id: str, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Detain every studying student over the ATKT limit. They leave the batch's billing and registration until reinstated."""
    b, rule, out = await _standing(db, batch_id)
    pending = await _unpublished(db, batch_id)
    if pending:
        raise ValidationError(f"{pending} processed results in {b.name} are not published yet. Publish them first: "
                              "standing is worked out from published results only.")
    over = [s for s in out if s["status"] == "over_limit"]
    if not over:
        raise ValidationError(f"Nobody in {b.name} is over the limit of {rule['max_backlogs']} backlogs")
    sid = active_school_id(principal)
    for s in over:
        await db.execute(text("UPDATE college_students SET status = 'detained', updated_at = now() WHERE student_id = CAST(:s AS uuid)"), {"s": s["student_id"]})
        await _tell(db, sid, s["student_id"], "Not promoted: too many backlogs",
                    f"{len(s['backlogs'])} courses are still to clear ({', '.join(x['code'] for x in s['backlogs'])}); the limit is {rule['max_backlogs']}. "
                    "Please see the college office.", principal.user_id)
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.progression_applied", entity_type="college_batch",
                       entity_id=batch_id, summary=f"{b.name}: {len(over)} detained over the ATKT limit of {rule['max_backlogs']}")
    return {"detained": len(over), "students": [s["name"] for s in over]}


@router.post("/students/{student_id}/reinstate")
async def reinstate(student_id: str, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    row = (await db.execute(text(
        "UPDATE college_students cs SET status = 'studying', updated_at = now() FROM students s WHERE cs.student_id = CAST(:s AS uuid) "
        "AND s.id = cs.student_id AND cs.status = 'detained' RETURNING s.first_name, s.last_name"), {"s": student_id})).first()
    if row is None:
        raise ConflictError("This student is not detained")
    sid = active_school_id(principal)
    await _tell(db, sid, student_id, "Back in your batch", "You have been reinstated and are studying with your batch again.", principal.user_id)
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.student_reinstated", entity_type="student",
                       entity_id=student_id, summary=f"{row.first_name} {row.last_name or ''} reinstated after detention")
    return {"status": "studying"}


# --------------------------------------------------------------------------- supplementary exams

_LATEST = ("WITH latest AS (SELECT DISTINCT ON (r.student_id, r.course_id) r.id, r.student_id, r.course_id, r.attempt, r.batch_id, r.semester_no, r.kind "
           "FROM college_registrations r WHERE r.status = 'registered' ORDER BY r.student_id, r.course_id, r.attempt DESC) ")


@router.get("/supplementary/candidates")
async def candidates(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    """Courses with students who have failed them and are not yet registered for another attempt."""
    rows = (await db.execute(text(
        _LATEST + "SELECT c.id::text AS id, c.code, c.title, c.semester_no, p.name AS programme, "
        "count(*) FILTER (WHERE res.passed IS FALSE) AS outstanding, count(*) FILTER (WHERE res.passed IS NULL AND l.kind = 'backlog') AS registered "
        "FROM latest l JOIN college_courses c ON c.id = l.course_id JOIN college_programmes p ON p.id = c.programme_id "
        "LEFT JOIN college_results res ON res.registration_id = l.id GROUP BY c.id, c.code, c.title, c.semester_no, p.name "
        "HAVING count(*) FILTER (WHERE res.passed IS FALSE) > 0 OR count(*) FILTER (WHERE res.passed IS NULL AND l.kind = 'backlog') > 0 "
        "ORDER BY p.name, c.semester_no, c.code"))).all()
    return [{"course_id": r.id, "code": r.code, "title": r.title, "semester_no": r.semester_no, "programme": r.programme,
             "outstanding": r.outstanding, "registered": r.registered} for r in rows]


async def _register_outstanding(db: AsyncSession, school_id, course_id: str) -> int:
    """Register everyone whose latest attempt at the course failed for their next one, internal marks carried over."""
    rows = (await db.execute(text(
        _LATEST + "SELECT l.id::text AS rid, l.student_id::text AS sid, l.attempt, l.batch_id::text AS bid, l.semester_no FROM latest l "
        "JOIN college_results res ON res.registration_id = l.id WHERE l.course_id = CAST(:c AS uuid) AND res.passed IS FALSE"), {"c": course_id})).all()
    for r in rows:
        new = (await db.execute(text(
            "INSERT INTO college_registrations (school_id, student_id, course_id, batch_id, semester_no, attempt, kind) "
            "VALUES (:sc, CAST(:s AS uuid), CAST(:c AS uuid), CAST(:b AS uuid), :n, :a, 'backlog') RETURNING id::text"),
            {"sc": school_id, "s": r.sid, "c": course_id, "b": r.bid, "n": r.semester_no, "a": r.attempt + 1})).scalar_one()
        await db.execute(text(
            "INSERT INTO college_marks (school_id, registration_id, component_id, marks, absent) "
            "SELECT m.school_id, CAST(:new AS uuid), m.component_id, m.marks, m.absent FROM college_marks m "
            "JOIN college_components cc ON cc.id = m.component_id AND cc.part = 'internal' WHERE m.registration_id = CAST(:old AS uuid)"),
            {"new": new, "old": r.rid})
    return len(rows)


def _exam_out(r: Any) -> dict:
    return {"id": r.id, "session": r.session, "course_id": r.course_id, "code": r.code, "title": r.title, "programme": r.programme,
            "exam_date": r.exam_date.isoformat(), "start_time": r.start_time.strftime("%H:%M") if r.start_time else None,
            "end_time": r.end_time.strftime("%H:%M") if r.end_time else None, "venue": r.venue}


_EXAM_SQL = ("SELECT e.id::text AS id, e.session, e.course_id::text AS course_id, c.code, c.title, p.name AS programme, e.exam_date, e.start_time, e.end_time, e.venue "
             "FROM college_supplementary_exams e JOIN college_courses c ON c.id = e.course_id JOIN college_programmes p ON p.id = c.programme_id ")


@router.get("/supplementary")
async def list_supplementary(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    rows = (await db.execute(text(
        _LATEST + "SELECT e.id::text AS id, e.session, e.course_id::text AS course_id, c.code, c.title, p.name AS programme, e.exam_date, e.start_time, "
        "e.end_time, e.venue, (SELECT count(*) FROM latest l LEFT JOIN college_results res ON res.registration_id = l.id "
        "WHERE l.course_id = e.course_id AND l.kind = 'backlog' AND res.passed IS NULL) AS registered "
        "FROM college_supplementary_exams e JOIN college_courses c ON c.id = e.course_id JOIN college_programmes p ON p.id = c.programme_id "
        "ORDER BY e.exam_date DESC, e.start_time, c.code"))).all()
    return [{**_exam_out(r), "registered": r.registered} for r in rows]


class SupplementaryIn(BaseModel):
    session: str = Field(min_length=3, max_length=120)
    course_id: str
    exam_date: dt.date
    start_time: dt.time | None = None
    end_time: dt.time | None = None
    venue: str | None = Field(default=None, max_length=120)


@router.post("/supplementary", status_code=status.HTTP_201_CREATED)
async def schedule(body: SupplementaryIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Schedule a course's supplementary sitting and register everyone who has it outstanding."""
    course = (await db.execute(text("SELECT code FROM college_courses WHERE id = CAST(:c AS uuid)"), {"c": body.course_id})).first()
    if course is None:
        raise NotFoundError("Course not found")
    if body.start_time and body.end_time and body.end_time <= body.start_time:
        raise ValidationError("The exam must end after it starts")
    sid = active_school_id(principal)
    session = body.session.strip()
    dup = (await db.execute(text("SELECT 1 FROM college_supplementary_exams WHERE session = :s AND course_id = CAST(:c AS uuid)"),
                            {"s": session, "c": body.course_id})).first()
    if dup:
        raise ConflictError(f"{course.code} already has a sitting in {session}")
    eid = (await db.execute(text(
        "INSERT INTO college_supplementary_exams (school_id, session, course_id, exam_date, start_time, end_time, venue, created_by) "
        "VALUES (:sc, :s, CAST(:c AS uuid), :d, :st, :et, :v, :u) RETURNING id::text"),
        {"sc": sid, "s": session, "c": body.course_id, "d": body.exam_date, "st": body.start_time, "et": body.end_time,
         "v": (body.venue or "").strip() or None, "u": principal.user_id})).scalar_one()
    n = await _register_outstanding(db, sid, body.course_id)
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.supplementary_scheduled", entity_type="college_supplementary_exam",
                       entity_id=eid, summary=f"{course.code} supplementary on {body.exam_date} ({session}): {n} newly registered")
    return {"id": eid, "registered": n}


@router.post("/supplementary/{exam_id}/register")
async def register_more(exam_id: str, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Register students who failed the course since the sitting was scheduled."""
    course_id = (await db.execute(text("SELECT course_id::text FROM college_supplementary_exams WHERE id = CAST(:i AS uuid)"), {"i": exam_id})).scalar_one_or_none()
    if course_id is None:
        raise NotFoundError("Supplementary exam not found")
    return {"registered": await _register_outstanding(db, active_school_id(principal), course_id)}


@router.delete("/supplementary/{exam_id}", status_code=status.HTTP_204_NO_CONTENT)
async def unschedule(exam_id: str, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> None:
    """Take the sitting off the timetable. Registrations stay: the students still have the course to clear."""
    row = (await db.execute(text(
        "DELETE FROM college_supplementary_exams e USING college_courses c WHERE e.id = CAST(:i AS uuid) AND c.id = e.course_id RETURNING c.code, e.session"),
        {"i": exam_id})).first()
    if row is None:
        raise NotFoundError("Supplementary exam not found")
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="college.supplementary_removed",
                       entity_type="college_supplementary_exam", entity_id=exam_id, summary=f"{row.code} sitting in {row.session} removed")


async def _student_sittings(db: AsyncSession, student_id: str) -> list[dict]:
    rows = (await db.execute(text(
        _LATEST + _EXAM_SQL + "JOIN latest l ON l.course_id = e.course_id AND l.student_id = CAST(:s AS uuid) AND l.kind = 'backlog' "
        "LEFT JOIN college_results res ON res.registration_id = l.id WHERE res.passed IS NULL ORDER BY e.exam_date, e.start_time"), {"s": student_id})).all()
    return [_exam_out(r) for r in rows]


@router.get("/supplementary/mine")
async def my_sittings(principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    sid = (await db.execute(text("SELECT id::text FROM students WHERE user_id = CAST(:u AS uuid) LIMIT 1"), {"u": str(principal.user_id)})).scalar_one_or_none() \
        if principal.user_id else None
    if sid is None:
        raise ForbiddenError("No student record is linked to this account")
    return await _student_sittings(db, sid)


@router.get("/supplementary/child/{child_id}")
async def child_sittings(child_id: str, principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    c = await _owned_child(db, principal, child_id)
    return await _student_sittings(db, str(c.id))
