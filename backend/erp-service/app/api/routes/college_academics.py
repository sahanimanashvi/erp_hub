"""College courses, registration, marks and results (SGPA / CGPA).

Courses. Each programme has its courses per semester, with credits and how they are
assessed: an internal part (tests, assignments) and an external part (the
end-semester exam), each with its maximum and the minimum needed to pass, and a
minimum total percentage. A course's components say what each assessment is out of
and how many of the course's marks it is worth; the internal components add up to
the internal maximum, the external ones to the external maximum.

Registration. A batch's students are registered for the core courses of a semester
in one step (core courses of their branch, or of no branch); each picks one course
from every elective group. A student who fails a course can register for it again
(a backlog attempt).

Results. Processing works out each registration's internal, external and total, its
grade on the UGC ten-point scale (or the college's own, school_settings
"college_grading"), and whether it passed. SGPA is the credit-weighted grade points
of a semester; CGPA the same over every semester, counting each course's latest
attempt. Students and parents see results once they are published. A student kept
from the exam by the attendance rule (college_attendance.py) is recorded as detained
("DT"), not passed, whatever marks were entered.
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from skolar_common import system_sms
from skolar_common.audit import record_audit
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError, ValidationError
from skolar_common.notify import guardians_of_student, notify_users
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.routes.college_attendance import attendance_for
from app.api.routes.college_teaching import assert_course_in_scope, batches_in_scope
from app.api.routes.people import _owned_child

router = APIRouter(prefix="/api/erp/college", tags=["college-academics"])

_view = require(Permission.ERP_READ)
_edit = require(Permission.ERP_MANAGE)
_marks = require(Permission.GRADE_WRITE)

# UGC CBCS absolute grading: (minimum %, grade, grade point), highest first.
UGC_BANDS = [(90, "O", 10), (80, "A+", 9), (70, "A", 8), (60, "B+", 7), (50, "B", 6), (45, "C", 5), (40, "P", 4), (0, "F", 0)]


def _d(v: Any) -> float:
    return float(v or 0)


def _r2(x: float) -> float:
    return float(Decimal(str(x)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


async def _bands(db: AsyncSession) -> list[tuple[float, str, float]]:
    v = (await db.execute(text("SELECT value FROM school_settings WHERE key = 'college_grading' LIMIT 1"))).scalar_one_or_none()
    if isinstance(v, dict) and isinstance(v.get("bands"), list) and v["bands"]:
        try:
            return sorted([(float(b["min"]), str(b["grade"]), float(b["points"])) for b in v["bands"]], key=lambda b: -b[0])
        except (KeyError, TypeError, ValueError):
            pass
    return [(float(m), g, float(p)) for m, g, p in UGC_BANDS]


# --------------------------------------------------------------------------- courses

class CourseIn(BaseModel):
    programme_id: str
    semester_no: int = Field(ge=1, le=14)
    code: str = Field(min_length=1, max_length=20)
    title: str = Field(min_length=2, max_length=200)
    kind: str = Field(default="core", pattern=r"^(core|elective|lab|project|audit)$")
    elective_group: str | None = Field(default=None, max_length=60)
    branch_id: str | None = None
    department_id: str | None = None
    credits: float = Field(default=4, ge=0, le=40)
    lecture_hours: int = Field(default=3, ge=0, le=40)
    tutorial_hours: int = Field(default=1, ge=0, le=40)
    practical_hours: int = Field(default=0, ge=0, le=40)
    internal_max: int = Field(default=40, ge=0, le=1000)
    external_max: int = Field(default=60, ge=0, le=1000)
    internal_pass: int = Field(default=0, ge=0, le=1000)
    external_pass: int = Field(default=24, ge=0, le=1000)
    total_pass_pct: float = Field(default=40, ge=0, le=100)
    active: bool = True


_COURSE_COLS = ("c.id::text AS id, c.programme_id::text AS programme_id, c.branch_id::text AS branch_id, c.department_id::text AS department_id, "
                "c.semester_no, c.code, c.title, c.kind, c.elective_group, c.credits, c.lecture_hours, c.tutorial_hours, c.practical_hours, "
                "c.internal_max, c.external_max, c.internal_pass, c.external_pass, c.total_pass_pct, c.active, br.code AS branch, p.name AS programme")


def _course_out(r: Any, comps: list[dict] | None = None) -> dict:
    return {"id": r.id, "programme_id": r.programme_id, "programme": r.programme, "branch_id": r.branch_id, "branch": r.branch,
            "department_id": r.department_id, "semester_no": r.semester_no, "code": r.code, "title": r.title, "kind": r.kind,
            "elective_group": r.elective_group, "credits": _d(r.credits), "lecture_hours": r.lecture_hours, "tutorial_hours": r.tutorial_hours,
            "practical_hours": r.practical_hours, "internal_max": r.internal_max, "external_max": r.external_max,
            "internal_pass": r.internal_pass, "external_pass": r.external_pass, "total_pass_pct": _d(r.total_pass_pct), "active": r.active,
            "components": comps or []}


async def _components(db: AsyncSession, course_ids: list[str]) -> dict[str, list[dict]]:
    if not course_ids:
        return {}
    rows = (await db.execute(text(
        "SELECT id::text AS id, course_id::text AS cid, name, part, max_marks, weightage, position FROM college_components "
        "WHERE course_id = ANY(CAST(:i AS uuid[])) ORDER BY part DESC, position, name"), {"i": course_ids})).all()
    out: dict[str, list[dict]] = {}
    for r in rows:
        out.setdefault(r.cid, []).append({"id": r.id, "name": r.name, "part": r.part, "max_marks": _d(r.max_marks), "weightage": _d(r.weightage), "position": r.position})
    return out


@router.get("/courses")
async def list_courses(programme_id: str | None = None, semester_no: int | None = None, _: Principal = Depends(_view),
                       db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    rows = (await db.execute(text(
        f"SELECT {_COURSE_COLS} FROM college_courses c JOIN college_programmes p ON p.id = c.programme_id LEFT JOIN college_branches br ON br.id = c.branch_id "
        "WHERE (CAST(:p AS uuid) IS NULL OR c.programme_id = CAST(:p AS uuid)) AND (CAST(:s AS integer) IS NULL OR c.semester_no = CAST(:s AS integer)) "
        "ORDER BY p.name, c.semester_no, c.kind, c.code"), {"p": programme_id, "s": semester_no})).all()
    comps = await _components(db, [r.id for r in rows])
    return [_course_out(r, comps.get(r.id)) for r in rows]


def _check_course(body: CourseIn, total_sems: int) -> None:
    if body.semester_no > total_sems:
        raise ValidationError(f"The programme has {total_sems} semesters")
    if body.internal_pass > body.internal_max or body.external_pass > body.external_max:
        raise ValidationError("A pass mark is above its maximum")
    if body.internal_max + body.external_max <= 0:
        raise ValidationError("The course needs marks to be out of")
    if body.kind == "elective" and not (body.elective_group or "").strip():
        raise ValidationError("Name the elective group (e.g. Open Elective I); a student picks one course from each group")


async def _programme(db: AsyncSession, pid: str) -> Any:
    p = (await db.execute(text("SELECT id::text AS id, total_semesters FROM college_programmes WHERE id = CAST(:i AS uuid)"), {"i": pid})).first()
    if p is None:
        raise NotFoundError("Programme not found")
    return p


def _course_params(body: CourseIn) -> dict:
    return {"p": body.programme_id, "b": body.branch_id, "dep": body.department_id, "sem": body.semester_no, "code": body.code.strip().upper(),
            "title": body.title.strip(), "kind": body.kind, "eg": (body.elective_group or "").strip() or None, "cr": body.credits,
            "l": body.lecture_hours, "t": body.tutorial_hours, "pr": body.practical_hours, "im": body.internal_max, "em": body.external_max,
            "ip": body.internal_pass, "ep": body.external_pass, "tp": body.total_pass_pct, "a": body.active}


@router.post("/courses", status_code=status.HTTP_201_CREATED)
async def create_course(body: CourseIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    prog = await _programme(db, body.programme_id)
    _check_course(body, prog.total_semesters)
    p = _course_params(body)
    if (await db.execute(text("SELECT 1 FROM college_courses WHERE programme_id = CAST(:p AS uuid) AND upper(code) = :c"), {"p": body.programme_id, "c": p["code"]})).first():
        raise ConflictError(f"Course code {p['code']} is already used in this programme")
    sid = active_school_id(principal)
    cid = (await db.execute(text(
        "INSERT INTO college_courses (school_id, programme_id, branch_id, department_id, semester_no, code, title, kind, elective_group, credits, "
        "lecture_hours, tutorial_hours, practical_hours, internal_max, external_max, internal_pass, external_pass, total_pass_pct, active) "
        "VALUES (:s, CAST(:p AS uuid), CAST(:b AS uuid), CAST(:dep AS uuid), :sem, :code, :title, :kind, :eg, :cr, :l, :t, :pr, :im, :em, :ip, :ep, :tp, :a) RETURNING id::text"
    ), {**p, "s": sid})).scalar_one()
    # Start with one component per part, which the college can split further (tests, assignments, practicals).
    pos = 0
    for name, part, mx in (("Internal assessment", "internal", body.internal_max), ("End-semester exam", "external", body.external_max)):
        if mx > 0:
            await db.execute(text(
                "INSERT INTO college_components (school_id, course_id, name, part, max_marks, weightage, position) VALUES (:s, CAST(:c AS uuid), :n, :p, :m, :m, :pos)"
            ), {"s": sid, "c": cid, "n": name, "p": part, "m": mx, "pos": pos})
            pos += 1
    return {"id": cid}


@router.put("/courses/{course_id}")
async def update_course(course_id: str, body: CourseIn, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    prog = await _programme(db, body.programme_id)
    _check_course(body, prog.total_semesters)
    cur = (await db.execute(text("SELECT internal_max, external_max FROM college_courses WHERE id = CAST(:i AS uuid)"), {"i": course_id})).first()
    if cur is None:
        raise NotFoundError("Course not found")
    p = _course_params(body)
    if (await db.execute(text("SELECT 1 FROM college_courses WHERE programme_id = CAST(:p AS uuid) AND upper(code) = :c AND id <> CAST(:i AS uuid)"),
                         {"p": body.programme_id, "c": p["code"], "i": course_id})).first():
        raise ConflictError(f"Course code {p['code']} is already used in this programme")
    if (cur.internal_max, cur.external_max) != (body.internal_max, body.external_max):
        if (await db.execute(text("SELECT 1 FROM college_marks m JOIN college_components cc ON cc.id = m.component_id WHERE cc.course_id = CAST(:i AS uuid) LIMIT 1"),
                             {"i": course_id})).first():
            raise ConflictError("Marks have been entered for this course; its maximum marks can no longer change")
    await db.execute(text(
        "UPDATE college_courses SET branch_id = CAST(:b AS uuid), department_id = CAST(:dep AS uuid), semester_no = :sem, code = :code, title = :title, kind = :kind, "
        "elective_group = :eg, credits = :cr, lecture_hours = :l, tutorial_hours = :t, practical_hours = :pr, internal_max = :im, external_max = :em, "
        "internal_pass = :ip, external_pass = :ep, total_pass_pct = :tp, active = :a, updated_at = now() WHERE id = CAST(:i AS uuid)"), {**p, "i": course_id})
    return {"id": course_id}


class ComponentIn(BaseModel):
    id: str | None = None
    name: str = Field(min_length=1, max_length=80)
    part: str = Field(pattern=r"^(internal|external)$")
    max_marks: float = Field(gt=0, le=1000)
    weightage: float = Field(ge=0, le=1000)


class ComponentsIn(BaseModel):
    components: list[ComponentIn] = Field(min_length=1, max_length=20)


@router.put("/courses/{course_id}/components")
async def save_components(course_id: str, body: ComponentsIn, principal: Principal = Depends(_edit),
                          db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    """Replace how a course is assessed. Each part's components must be worth exactly that part's maximum."""
    c = (await db.execute(text("SELECT internal_max, external_max FROM college_courses WHERE id = CAST(:i AS uuid)"), {"i": course_id})).first()
    if c is None:
        raise NotFoundError("Course not found")
    for part, mx in (("internal", c.internal_max), ("external", c.external_max)):
        got = round(sum(x.weightage for x in body.components if x.part == part), 2)
        if abs(got - mx) > 0.01:
            raise ValidationError(f"The {part} components are worth {got:g} marks; they must add up to the {part} maximum of {mx}")
    keep = [x.id for x in body.components if x.id]
    gone = (await db.execute(text(
        "SELECT cc.name FROM college_components cc WHERE cc.course_id = CAST(:c AS uuid) AND NOT (cc.id = ANY(CAST(:k AS uuid[]))) "
        "AND EXISTS (SELECT 1 FROM college_marks m WHERE m.component_id = cc.id)"), {"c": course_id, "k": keep or ["00000000-0000-0000-0000-000000000000"]})).all()
    if gone:
        raise ConflictError(f"Marks have been entered for {', '.join(r.name for r in gone)}; it cannot be removed")
    await db.execute(text("DELETE FROM college_components WHERE course_id = CAST(:c AS uuid) AND NOT (id = ANY(CAST(:k AS uuid[])))"),
                     {"c": course_id, "k": keep or ["00000000-0000-0000-0000-000000000000"]})
    sid = active_school_id(principal)
    for i, x in enumerate(body.components):
        if x.id:
            await db.execute(text("UPDATE college_components SET name = :n, part = :p, max_marks = :m, weightage = :w, position = :pos, updated_at = now() "
                                  "WHERE id = CAST(:i AS uuid) AND course_id = CAST(:c AS uuid)"),
                             {"n": x.name.strip(), "p": x.part, "m": x.max_marks, "w": x.weightage, "pos": i, "i": x.id, "c": course_id})
        else:
            await db.execute(text("INSERT INTO college_components (school_id, course_id, name, part, max_marks, weightage, position) VALUES (:s, CAST(:c AS uuid), :n, :p, :m, :w, :pos)"),
                             {"s": sid, "c": course_id, "n": x.name.strip(), "p": x.part, "m": x.max_marks, "w": x.weightage, "pos": i})
    return (await _components(db, [course_id])).get(course_id, [])


# --------------------------------------------------------------------------- registration

async def _batch(db: AsyncSession, batch_id: str) -> Any:
    b = (await db.execute(text(
        "SELECT b.id::text AS id, b.programme_id::text AS programme_id, b.name, b.current_semester, b.status, p.total_semesters "
        "FROM college_batches b JOIN college_programmes p ON p.id = b.programme_id WHERE b.id = CAST(:i AS uuid)"), {"i": batch_id})).first()
    if b is None:
        raise NotFoundError("Batch not found")
    return b


class RegisterIn(BaseModel):
    semester_no: int | None = Field(default=None, ge=1, le=14)


@router.post("/batches/{batch_id}/register")
async def register_semester(batch_id: str, body: RegisterIn, principal: Principal = Depends(_edit),
                            db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Register every studying student of the batch for the semester's core courses (not electives)."""
    b = await _batch(db, batch_id)
    n = body.semester_no or b.current_semester
    courses = (await db.execute(text(
        "SELECT id::text AS id, branch_id::text AS branch_id FROM college_courses WHERE programme_id = CAST(:p AS uuid) AND semester_no = :n "
        "AND active AND kind <> 'elective'"), {"p": b.programme_id, "n": n})).all()
    if not courses:
        raise ValidationError(f"Semester {n} has no core courses yet; add them in Courses")
    students = (await db.execute(text(
        "SELECT student_id::text AS sid, branch_id::text AS branch_id FROM college_students WHERE batch_id = CAST(:b AS uuid) AND status = 'studying'"),
        {"b": batch_id})).all()
    sid = active_school_id(principal)
    made = 0
    for s in students:
        for c in courses:
            if c.branch_id and c.branch_id != s.branch_id:
                continue
            res = await db.execute(text(
                "INSERT INTO college_registrations (school_id, student_id, course_id, batch_id, semester_no) VALUES (:sc, CAST(:s AS uuid), CAST(:c AS uuid), CAST(:b AS uuid), :n) "
                "ON CONFLICT (student_id, course_id, attempt) DO NOTHING"), {"sc": sid, "s": s.sid, "c": c.id, "b": batch_id, "n": n})
            made += res.rowcount or 0
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.registered", entity_type="college_batch",
                       entity_id=batch_id, summary=f"{b.name} semester {n}: {made} course registrations")
    return {"semester_no": n, "students": len(students), "registrations": made}


@router.get("/batches/{batch_id}/registrations")
async def batch_registrations(batch_id: str, semester_no: int | None = None, _: Principal = Depends(_view),
                              db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    b = await _batch(db, batch_id)
    n = semester_no or b.current_semester
    courses = await list_courses(b.programme_id, n, _, db)
    regs = (await db.execute(text(
        "SELECT r.id::text AS id, r.student_id::text AS sid, r.course_id::text AS cid, r.attempt, r.kind, r.status, "
        "EXISTS (SELECT 1 FROM college_marks m WHERE m.registration_id = r.id) AS has_marks "
        "FROM college_registrations r WHERE r.batch_id = CAST(:b AS uuid) AND r.semester_no = :n"), {"b": batch_id, "n": n})).all()
    students = (await db.execute(text(
        "SELECT cs.student_id::text AS sid, s.first_name, s.last_name, s.admission_no, cs.university_reg_no AS reg, br.code AS branch "
        "FROM college_students cs JOIN students s ON s.id = cs.student_id LEFT JOIN college_branches br ON br.id = cs.branch_id "
        "WHERE cs.batch_id = CAST(:b AS uuid) AND cs.status = 'studying' ORDER BY s.first_name"), {"b": batch_id})).all()
    by_student: dict[str, dict] = {}
    for r in regs:
        by_student.setdefault(r.sid, {})[r.cid] = {"id": r.id, "attempt": r.attempt, "kind": r.kind, "status": r.status, "has_marks": r.has_marks}
    return {"batch": b.name, "semester_no": n, "courses": courses,
            "students": [{"student_id": s.sid, "name": f"{s.first_name} {s.last_name or ''}".strip(), "admission_no": s.admission_no,
                          "university_reg_no": s.reg, "branch": s.branch, "registrations": by_student.get(s.sid, {})} for s in students]}


class ElectiveIn(BaseModel):
    student_id: str
    course_id: str


@router.post("/registrations", status_code=status.HTTP_201_CREATED)
async def choose_elective(body: ElectiveIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """A student's choice of an elective: one course from each elective group of the semester."""
    c = (await db.execute(text(
        "SELECT id::text AS id, programme_id::text AS pid, semester_no, kind, elective_group, active FROM college_courses WHERE id = CAST(:i AS uuid)"),
        {"i": body.course_id})).first()
    if c is None or not c.active:
        raise NotFoundError("Course not found")
    if c.kind != "elective":
        raise ValidationError("Core courses are registered for the whole batch at once")
    st = (await db.execute(text(
        "SELECT cs.batch_id::text AS bid, b.programme_id::text AS pid FROM college_students cs JOIN college_batches b ON b.id = cs.batch_id "
        "WHERE cs.student_id = CAST(:s AS uuid) AND cs.status = 'studying'"), {"s": body.student_id})).first()
    if st is None or st.pid != c.pid:
        raise ValidationError("This student is not studying in this course's programme")
    taken = (await db.execute(text(
        "SELECT cc.code FROM college_registrations r JOIN college_courses cc ON cc.id = r.course_id WHERE r.student_id = CAST(:s AS uuid) "
        "AND r.status = 'registered' AND cc.semester_no = :n AND cc.elective_group = :g AND cc.programme_id = CAST(:p AS uuid)"),
        {"s": body.student_id, "n": c.semester_no, "g": c.elective_group, "p": c.pid})).first()
    if taken:
        raise ConflictError(f"Already chose {taken.code} in {c.elective_group}; drop it first")
    rid = (await db.execute(text(
        "INSERT INTO college_registrations (school_id, student_id, course_id, batch_id, semester_no) VALUES (:sc, CAST(:s AS uuid), CAST(:c AS uuid), CAST(:b AS uuid), :n) "
        "ON CONFLICT (student_id, course_id, attempt) DO UPDATE SET status = 'registered', updated_at = now() RETURNING id::text"),
        {"sc": active_school_id(principal), "s": body.student_id, "c": body.course_id, "b": st.bid, "n": c.semester_no})).scalar_one()
    return {"id": rid}


@router.post("/registrations/{registration_id}/drop")
async def drop_registration(registration_id: str, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    if (await db.execute(text("SELECT 1 FROM college_marks WHERE registration_id = CAST(:r AS uuid) LIMIT 1"), {"r": registration_id})).first():
        raise ConflictError("Marks have been entered for this registration; it cannot be dropped")
    res = await db.execute(text("UPDATE college_registrations SET status = 'dropped', updated_at = now() WHERE id = CAST(:r AS uuid) AND status = 'registered'"),
                           {"r": registration_id})
    if not res.rowcount:
        raise NotFoundError("No such registration")
    return {"id": registration_id}


class BacklogIn(BaseModel):
    student_id: str
    course_id: str


@router.post("/registrations/backlog", status_code=status.HTTP_201_CREATED)
async def register_backlog(body: BacklogIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Another attempt at a course the student has failed."""
    last = (await db.execute(text(
        "SELECT r.attempt, r.batch_id::text AS bid, r.semester_no, res.passed FROM college_registrations r LEFT JOIN college_results res ON res.registration_id = r.id "
        "WHERE r.student_id = CAST(:s AS uuid) AND r.course_id = CAST(:c AS uuid) AND r.status = 'registered' ORDER BY r.attempt DESC LIMIT 1"),
        {"s": body.student_id, "c": body.course_id})).first()
    if last is None:
        raise ValidationError("The student has never taken this course")
    if last.passed is None:
        raise ValidationError("The last attempt has no result yet")
    if last.passed:
        raise ValidationError("The student has passed this course")
    rid = (await db.execute(text(
        "INSERT INTO college_registrations (school_id, student_id, course_id, batch_id, semester_no, attempt, kind) "
        "VALUES (:sc, CAST(:s AS uuid), CAST(:c AS uuid), CAST(:b AS uuid), :n, :a, 'backlog') RETURNING id::text"),
        {"sc": active_school_id(principal), "s": body.student_id, "c": body.course_id, "b": last.bid, "n": last.semester_no, "a": last.attempt + 1})).scalar_one()
    return {"id": rid, "attempt": last.attempt + 1}


# --------------------------------------------------------------------------- marks

@router.get("/courses/{course_id}/marks")
async def course_marks(course_id: str, batch_id: str, principal: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """The course's mark sheet for a batch: each registered student against each component (latest attempt)."""
    await assert_course_in_scope(principal, db, course_id, batch_id)
    course = (await list_courses_by_id(db, course_id))
    rows = (await db.execute(text(
        "SELECT r.id::text AS rid, r.student_id::text AS sid, r.attempt, r.kind, s.first_name, s.last_name, s.admission_no, cs.university_reg_no AS reg, "
        "res.published_at "
        "FROM college_registrations r JOIN students s ON s.id = r.student_id LEFT JOIN college_students cs ON cs.student_id = r.student_id "
        "LEFT JOIN college_results res ON res.registration_id = r.id "
        "WHERE r.course_id = CAST(:c AS uuid) AND r.batch_id = CAST(:b AS uuid) AND r.status = 'registered' "
        "AND r.attempt = (SELECT max(r2.attempt) FROM college_registrations r2 WHERE r2.student_id = r.student_id AND r2.course_id = r.course_id AND r2.status = 'registered') "
        "ORDER BY s.first_name"), {"c": course_id, "b": batch_id})).all()
    marks = (await db.execute(text(
        "SELECT m.registration_id::text AS rid, m.component_id::text AS cid, m.marks, m.absent FROM college_marks m "
        "WHERE m.registration_id = ANY(CAST(:r AS uuid[]))"), {"r": [r.rid for r in rows] or ["00000000-0000-0000-0000-000000000000"]})).all()
    by: dict[str, dict] = {}
    for m in marks:
        by.setdefault(m.rid, {})[m.cid] = {"marks": None if m.marks is None else _d(m.marks), "absent": m.absent}
    att = await attendance_for(db, [r.rid for r in rows])
    return {"course": course, "students": [{"registration_id": r.rid, "student_id": r.sid, "name": f"{r.first_name} {r.last_name or ''}".strip(),
                                            "admission_no": r.admission_no, "university_reg_no": r.reg, "attempt": r.attempt, "kind": r.kind,
                                            "marks": by.get(r.rid, {}), "attendance": att.get(r.rid),
                                            # Published: the marks are locked (see save_marks).
                                            "result_published_at": r.published_at.isoformat() if r.published_at else None} for r in rows]}


async def list_courses_by_id(db: AsyncSession, course_id: str) -> dict:
    r = (await db.execute(text(
        f"SELECT {_COURSE_COLS} FROM college_courses c JOIN college_programmes p ON p.id = c.programme_id LEFT JOIN college_branches br ON br.id = c.branch_id "
        "WHERE c.id = CAST(:i AS uuid)"), {"i": course_id})).first()
    if r is None:
        raise NotFoundError("Course not found")
    return _course_out(r, (await _components(db, [course_id])).get(course_id))


class MarkIn(BaseModel):
    registration_id: str
    component_id: str
    marks: float | None = Field(default=None, ge=0)
    absent: bool = False


class MarksIn(BaseModel):
    entries: list[MarkIn] = Field(min_length=1, max_length=5000)


@router.put("/courses/{course_id}/marks")
async def save_marks(course_id: str, body: MarksIn, principal: Principal = Depends(_marks), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Save marks. A registration whose result is published is locked: students and parents already hold that
    grade. To correct one, process the semester's results again (which takes them off release), fix the mark,
    then process and publish."""
    comps = {c["id"]: c for c in (await _components(db, [course_id])).get(course_id, [])}
    rows = (await db.execute(text("SELECT id::text AS id, batch_id::text AS b FROM college_registrations WHERE course_id = CAST(:c AS uuid) AND status = 'registered'"),
                             {"c": course_id})).all()
    mine = await batches_in_scope(principal, db, course_id)
    if mine is not None:
        # A teacher marks only the batches they teach this course to.
        await assert_course_in_scope(principal, db, course_id)
        if any(e.registration_id in {r.id for r in rows if r.b not in mine} for e in body.entries):
            raise ForbiddenError("Some of these students are in a batch you do not teach this course to")
    regs = {r.id for r in rows}
    locked = set((await db.execute(text(
        "SELECT registration_id::text FROM college_results WHERE registration_id = ANY(CAST(:r AS uuid[])) AND published_at IS NOT NULL"),
        {"r": list({e.registration_id for e in body.entries} & regs) or ["00000000-0000-0000-0000-000000000000"]})).scalars())
    if locked:
        raise ConflictError(f"{len(locked)} of these students' results are published, so their marks are locked. "
                            "To correct a mark, process the semester's results again (that takes them off release), "
                            "fix the mark, then process and publish.")
    bad = []
    for e in body.entries:
        c = comps.get(e.component_id)
        if c is None or e.registration_id not in regs:
            raise ValidationError("A mark is for a component or registration that is not part of this course")
        if e.marks is not None and e.marks > c["max_marks"]:
            bad.append(f"{c['name']}: {e.marks:g} is above {c['max_marks']:g}")
    if bad:
        raise ValidationError("; ".join(bad[:5]))
    sid = active_school_id(principal)
    saved = cleared = 0
    for e in body.entries:
        if e.marks is None and not e.absent:
            res = await db.execute(text("DELETE FROM college_marks WHERE registration_id = CAST(:r AS uuid) AND component_id = CAST(:c AS uuid)"),
                                   {"r": e.registration_id, "c": e.component_id})
            cleared += res.rowcount or 0
            continue
        await db.execute(text(
            "INSERT INTO college_marks (school_id, registration_id, component_id, marks, absent, entered_by) VALUES (:s, CAST(:r AS uuid), CAST(:c AS uuid), :m, :a, :by) "
            "ON CONFLICT (registration_id, component_id) DO UPDATE SET marks = EXCLUDED.marks, absent = EXCLUDED.absent, entered_by = EXCLUDED.entered_by, updated_at = now()"),
            {"s": sid, "r": e.registration_id, "c": e.component_id, "m": None if e.absent else e.marks, "a": e.absent, "by": principal.user_id})
        saved += 1
    return {"saved": saved, "cleared": cleared}


# --------------------------------------------------------------------------- results

def _grade(pct: float, bands: list[tuple[float, str, float]]) -> tuple[str, float]:
    for mn, g, pts in bands:
        if pct >= mn:
            return g, pts
    return bands[-1][1], bands[-1][2]


async def _work_out(db: AsyncSession, regs: list[Any], bands: list, att: dict[str, dict] | None = None) -> tuple[list[dict], list[dict]]:
    """Results for registrations whose every component has a mark (or is marked absent). A registration the
    attendance rule blocks from the exam (``att``) is detained, with or without marks."""
    if not regs:
        return [], []
    att = att or {}
    course_ids = list({r.cid for r in regs})
    comps = await _components(db, course_ids)
    marks = (await db.execute(text(
        "SELECT registration_id::text AS rid, component_id::text AS cid, marks, absent FROM college_marks WHERE registration_id = ANY(CAST(:r AS uuid[]))"),
        {"r": [r.rid for r in regs]})).all()
    by: dict[str, dict] = {}
    for m in marks:
        by.setdefault(m.rid, {})[m.cid] = m
    done, missing = [], []
    for r in regs:
        a = att.get(r.rid)
        if a and a.get("blocked"):
            why = "not condoned" if a["status"] == "condonable" else "too low to condone"
            done.append({"registration_id": r.rid, "internal": 0.0, "external": 0.0, "total": 0.0, "percent": 0.0, "grade": "DT", "grade_point": 0.0,
                         "credits": _d(r.credits), "passed": False, "reason": f"Detained: attendance {a['percent']:g}%, {why}"})
            continue
        cs = comps.get(r.cid, [])
        got = by.get(r.rid, {})
        lacking = [c["name"] for c in cs if c["id"] not in got]
        if not cs or lacking:
            missing.append({"registration_id": r.rid, "student_id": r.sid, "course": r.code, "missing": lacking or ["no components"]})
            continue
        part = {"internal": 0.0, "external": 0.0}
        ext_all_absent = True
        has_ext = False
        for c in cs:
            m = got[c["id"]]
            if c["part"] == "external":
                has_ext = True
                ext_all_absent = ext_all_absent and bool(m.absent)
            if not m.absent and m.marks is not None:
                part[c["part"]] += _d(m.marks) / c["max_marks"] * c["weightage"]
        internal, external = _r2(part["internal"]), _r2(part["external"])
        total = _r2(internal + external)
        out_of = r.internal_max + r.external_max
        pct = _r2(total / out_of * 100) if out_of else 0.0
        reasons = []
        if has_ext and ext_all_absent:
            reasons.append("absent from the end-semester exam")
        if internal < r.internal_pass:
            reasons.append(f"internal {internal:g} below {r.internal_pass}")
        if external < r.external_pass and not (has_ext and ext_all_absent):
            reasons.append(f"external {external:g} below {r.external_pass}")
        if pct < _d(r.total_pass_pct):
            reasons.append(f"total {pct:g}% below {_d(r.total_pass_pct):g}%")
        passed = not reasons
        if has_ext and ext_all_absent:
            grade, gp = "Ab", 0.0
        elif passed:
            grade, gp = _grade(pct, bands)
            if gp == 0:  # passed the course's own minimums but below the scale's pass band
                grade, gp = bands[-2][1], bands[-2][2]
        else:
            grade, gp = "F", 0.0
        done.append({"registration_id": r.rid, "internal": internal, "external": external, "total": total, "percent": pct, "grade": grade,
                     "grade_point": gp, "credits": _d(r.credits), "passed": passed, "reason": "; ".join(reasons)[:120] or None})
    return done, missing


class ProcessIn(BaseModel):
    semester_no: int = Field(ge=1, le=14)


_REG_SQL = ("SELECT r.id::text AS rid, r.student_id::text AS sid, r.course_id::text AS cid, c.code, c.credits, c.internal_max, c.external_max, "
            "c.internal_pass, c.external_pass, c.total_pass_pct FROM college_registrations r JOIN college_courses c ON c.id = r.course_id "
            "WHERE r.batch_id = CAST(:b AS uuid) AND r.semester_no = :n AND r.status = 'registered'")


@router.post("/batches/{batch_id}/results/process")
async def process_results(batch_id: str, body: ProcessIn, principal: Principal = Depends(_edit),
                          db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Work out the semester's results from the marks. Re-processing replaces them and takes them off release
    until they are published again, so a corrected mark never reaches students unseen."""
    b = await _batch(db, batch_id)
    regs = (await db.execute(text(_REG_SQL), {"b": batch_id, "n": body.semester_no})).all()
    if not regs:
        raise ValidationError(f"Nobody in {b.name} is registered for semester {body.semester_no}")
    done, missing = await _work_out(db, regs, await _bands(db), await attendance_for(db, [r.rid for r in regs]))
    sid = active_school_id(principal)
    for d in done:
        await db.execute(text(
            "INSERT INTO college_results (registration_id, school_id, internal, external, total, percent, grade, grade_point, credits, passed, reason, processed_at, published_at) "
            "VALUES (CAST(:registration_id AS uuid), :s, :internal, :external, :total, :percent, :grade, :grade_point, :credits, :passed, :reason, now(), NULL) "
            "ON CONFLICT (registration_id) DO UPDATE SET internal = EXCLUDED.internal, external = EXCLUDED.external, total = EXCLUDED.total, percent = EXCLUDED.percent, "
            "grade = EXCLUDED.grade, grade_point = EXCLUDED.grade_point, credits = EXCLUDED.credits, passed = EXCLUDED.passed, reason = EXCLUDED.reason, "
            "processed_at = now(), published_at = NULL, updated_at = now()"), {**d, "s": sid})
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.results_processed", entity_type="college_batch",
                       entity_id=batch_id, summary=f"{b.name} semester {body.semester_no}: {len(done)} results, {len(missing)} still missing marks")
    return {"processed": len(done), "failed": sum(1 for d in done if not d["passed"]), "missing_marks": missing[:200]}


@router.post("/batches/{batch_id}/results/publish")
async def publish_results(batch_id: str, body: ProcessIn, principal: Principal = Depends(_edit),
                          db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    b = await _batch(db, batch_id)
    res = await db.execute(text(
        "UPDATE college_results res SET published_at = now(), updated_at = now() FROM college_registrations r "
        "WHERE r.id = res.registration_id AND r.batch_id = CAST(:b AS uuid) AND r.semester_no = :n AND res.published_at IS NULL "
        "RETURNING r.student_id::text AS sid"),
        {"b": batch_id, "n": body.semester_no})
    rows = res.all()
    sids = sorted({r.sid for r in rows})
    published = len(rows)
    if not published:
        raise ValidationError("Nothing to publish: process the results first")
    school_id = active_school_id(principal)
    await record_audit(db, school_id=school_id, actor_user_id=principal.user_id, action="college.results_published",
                       entity_type="college_batch", entity_id=batch_id, summary=f"{b.name} semester {body.semester_no}: {published} results published")
    # Each student and their parents hear about their own result only.
    users = (await db.execute(text("SELECT user_id::text FROM students WHERE id = ANY(CAST(:s AS uuid[])) AND user_id IS NOT NULL"), {"s": sids})).scalars().all()
    audience = list(users)
    for sid in sids:
        audience += await guardians_of_student(db, sid)
    await notify_users(db, school_id=school_id, user_ids=audience, kind="result", title=f"Semester {body.semester_no} results are out",
                       body=f"{b.name}: grades, SGPA and CGPA are now on the results page.", reference_id=batch_id, exclude=principal.user_id,
                       sms_event=system_sms.RESULT_PUBLISH, sms_values={"exam_name": f"Semester {body.semester_no} ({b.name})"})
    return {"published": published}


async def _student_record(db: AsyncSession, student_id: str, *, published_only: bool, upto: int | None = None) -> dict:
    """Every course a student has taken, semester by semester, with SGPA, CGPA, credits and backlogs."""
    rows = (await db.execute(text(
        "SELECT r.id::text AS rid, r.course_id::text AS cid, r.semester_no, r.attempt, r.kind, c.code, c.title, c.credits, c.kind AS ckind, "
        "res.internal, res.external, res.total, res.percent, res.grade, res.grade_point, res.passed, res.reason, res.published_at "
        "FROM college_registrations r JOIN college_courses c ON c.id = r.course_id LEFT JOIN college_results res ON res.registration_id = r.id "
        "WHERE r.student_id = CAST(:s AS uuid) AND r.status = 'registered' ORDER BY r.semester_no, c.code, r.attempt"), {"s": student_id})).all()
    latest: dict[str, Any] = {}
    sems: dict[int, list[dict]] = {}
    for r in rows:
        if upto and r.semester_no > upto:
            continue
        has = r.grade is not None and (r.published_at is not None or not published_only)
        item = {"registration_id": r.rid, "course_id": r.cid, "code": r.code, "title": r.title, "credits": _d(r.credits), "kind": r.ckind,
                "attempt": r.attempt, "attempt_kind": r.kind, "result": None}
        if has:
            item["result"] = {"internal": _d(r.internal), "external": _d(r.external), "total": _d(r.total), "percent": _d(r.percent),
                              "grade": r.grade, "grade_point": _d(r.grade_point), "passed": r.passed, "reason": r.reason,
                              "published": r.published_at is not None}
            latest[r.cid] = (r.semester_no, item)
        sems.setdefault(r.semester_no, []).append(item)

    def gpa(items: list[dict]) -> float | None:
        graded = [i for i in items if i["result"] and i["kind"] != "audit"]
        cr = sum(i["credits"] for i in graded)
        return _r2(sum(i["credits"] * i["result"]["grade_point"] for i in graded) / cr) if cr else None

    semesters = []
    for n in sorted(sems):
        # A semester's SGPA counts its own courses at their latest attempt so far.
        last: dict[str, dict] = {}
        for i in sems[n]:
            if i["result"]:
                last[i["course_id"]] = i
        items = list(last.values())
        semesters.append({"semester_no": n, "courses": sems[n], "sgpa": gpa(items),
                          "credits_registered": sum(i["credits"] for i in {x["course_id"]: x for x in sems[n]}.values()),
                          "credits_earned": sum(i["credits"] for i in items if i["result"]["passed"])})
    final = [it for _, it in latest.values()]
    backlogs = [{"course_id": it["course_id"], "code": it["code"], "title": it["title"], "semester_no": sem, "attempts": it["attempt"]}
                for sem, it in latest.values() if not it["result"]["passed"]]
    return {"semesters": semesters, "cgpa": gpa(final), "credits_earned": sum(i["credits"] for i in final if i["result"]["passed"]),
            "backlogs": backlogs}


@router.get("/batches/{batch_id}/results")
async def batch_results(batch_id: str, semester_no: int, _: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    b = await _batch(db, batch_id)
    students = (await db.execute(text(
        "SELECT cs.student_id::text AS sid, s.first_name, s.last_name, s.admission_no, cs.university_reg_no AS reg FROM college_students cs "
        "JOIN students s ON s.id = cs.student_id WHERE cs.batch_id = CAST(:b AS uuid) ORDER BY s.first_name"), {"b": batch_id})).all()
    out = []
    published = processed = 0
    for s in students:
        rec = await _student_record(db, s.sid, published_only=False, upto=semester_no)
        sem = next((x for x in rec["semesters"] if x["semester_no"] == semester_no), None)
        if sem is None:
            continue
        processed += sum(1 for c in sem["courses"] if c["result"])
        published += sum(1 for c in sem["courses"] if c["result"] and c["result"]["published"])
        out.append({"student_id": s.sid, "name": f"{s.first_name} {s.last_name or ''}".strip(), "admission_no": s.admission_no,
                    "university_reg_no": s.reg, "courses": sem["courses"], "sgpa": sem["sgpa"], "cgpa": rec["cgpa"],
                    "credits_registered": sem["credits_registered"], "credits_earned": sem["credits_earned"], "backlogs": rec["backlogs"]})
    sgpas = [x["sgpa"] for x in out if x["sgpa"] is not None]
    return {"batch": b.name, "semester_no": semester_no, "students": out, "processed": processed, "published": published,
            "average_sgpa": _r2(sum(sgpas) / len(sgpas)) if sgpas else None,
            "all_clear": sum(1 for x in out if x["sgpa"] is not None and not any(c["result"] and not c["result"]["passed"] for c in x["courses"]))}


async def _student_head(db: AsyncSession, student_id: str) -> dict:
    head = (await db.execute(text(
        "SELECT s.first_name, s.last_name, s.admission_no, cs.university_reg_no, b.name AS batch, p.name AS programme, br.name AS branch "
        "FROM students s LEFT JOIN college_students cs ON cs.student_id = s.id LEFT JOIN college_batches b ON b.id = cs.batch_id "
        "LEFT JOIN college_programmes p ON p.id = b.programme_id LEFT JOIN college_branches br ON br.id = cs.branch_id WHERE s.id = CAST(:s AS uuid)"),
        {"s": student_id})).first()
    if head is None:
        raise NotFoundError("Student not found")
    return {"name": f"{head.first_name} {head.last_name or ''}".strip(), "admission_no": head.admission_no,
            "university_reg_no": head.university_reg_no, "batch": head.batch, "programme": head.programme, "branch": head.branch}


@router.get("/students/{student_id}/record")
async def student_record(student_id: str, published_only: bool = False, _: Principal = Depends(_view),
                         db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """The office's view of a grade card. ``published_only`` gives the transcript as the student holds it: the
    office copy otherwise includes processed results not yet released (each marked ``published: false``)."""
    return {"student": await _student_head(db, student_id), **await _student_record(db, student_id, published_only=published_only)}


@router.get("/results/mine")
async def my_record(principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    sid = (await db.execute(text("SELECT id::text FROM students WHERE user_id = CAST(:u AS uuid) LIMIT 1"), {"u": str(principal.user_id)})).scalar_one_or_none() \
        if principal.user_id else None
    if sid is None:
        raise ForbiddenError("No student record is linked to this account")
    return {"student": await _student_head(db, sid), **await _student_record(db, sid, published_only=True)}


@router.get("/results/child/{child_id}")
async def child_record(child_id: str, principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    c = await _owned_child(db, principal, child_id)
    return {"student": await _student_head(db, str(c.id)), **await _student_record(db, str(c.id), published_only=True)}


@router.get("/grading")
async def grading(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    return [{"min_percent": m, "grade": g, "points": p} for m, g, p in await _bands(db)]

