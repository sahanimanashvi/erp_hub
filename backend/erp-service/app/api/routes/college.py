"""The college's academic structure: departments, programmes and branches, batches and
their semesters, and which batch each student is in.

A batch is a programme's intake of one year. When it is created its semesters are
laid out (odd ones from July, even ones from January, as Indian universities run
them); the office corrects the dates to the university's calendar. "Move to next
semester" closes the current one and opens the next; after the last, the batch has
graduated. A student belongs to one batch at a time (and optionally a branch), with
the university registration number.
"""

from __future__ import annotations

from datetime import date as date_cls
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import ConflictError, NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require

router = APIRouter(prefix="/api/erp/college", tags=["college"])

_view = require(Permission.ERP_READ)
_edit = require(Permission.ERP_MANAGE)

LEVELS = ("ug", "pg", "diploma", "certificate", "phd")


def _iso(v: Any) -> str | None:
    return v.isoformat() if v is not None else None


async def _unique(db: AsyncSession, sql: str, params: dict, msg: str) -> None:
    if (await db.execute(text(sql), params)).first():
        raise ConflictError(msg)


# --------------------------------------------------------------------------- departments

class DepartmentIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    code: str = Field(min_length=1, max_length=20)
    hod_staff_id: str | None = None
    description: str | None = Field(default=None, max_length=1000)
    active: bool = True


@router.get("/departments")
async def list_departments(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    rows = (await db.execute(text(
        "SELECT d.id::text AS id, d.name, d.code, d.description, d.active, d.hod_staff_id::text AS hod_id, "
        "NULLIF(trim(concat(s.first_name, ' ', s.last_name)), '') AS hod, "
        "(SELECT count(*) FROM college_programmes p WHERE p.department_id = d.id) AS programmes "
        "FROM college_departments d LEFT JOIN staff s ON s.id = d.hod_staff_id ORDER BY d.name"))).all()
    return [{"id": r.id, "name": r.name, "code": r.code, "description": r.description, "active": r.active,
             "hod_staff_id": r.hod_id, "hod": r.hod, "programmes": int(r.programmes)} for r in rows]


async def _check_hod(db: AsyncSession, staff_id: str | None) -> None:
    if staff_id and not (await db.execute(text("SELECT 1 FROM staff WHERE id = CAST(:s AS uuid)"), {"s": staff_id})).first():
        raise NotFoundError("That staff member does not exist")


@router.post("/departments", status_code=status.HTTP_201_CREATED)
async def create_department(body: DepartmentIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    code = body.code.strip().upper()
    await _unique(db, "SELECT 1 FROM college_departments WHERE upper(code) = :c", {"c": code}, f"Department code {code} is already used")
    await _check_hod(db, body.hod_staff_id)
    did = (await db.execute(text(
        "INSERT INTO college_departments (school_id, name, code, hod_staff_id, description, active) "
        "VALUES (:s, :n, :c, CAST(:h AS uuid), :d, :a) RETURNING id::text"
    ), {"s": active_school_id(principal), "n": body.name.strip(), "c": code, "h": body.hod_staff_id,
        "d": (body.description or "").strip() or None, "a": body.active})).scalar_one()
    return {"id": did}


@router.put("/departments/{department_id}")
async def update_department(department_id: str, body: DepartmentIn, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    code = body.code.strip().upper()
    await _unique(db, "SELECT 1 FROM college_departments WHERE upper(code) = :c AND id <> CAST(:i AS uuid)", {"c": code, "i": department_id},
                  f"Department code {code} is already used")
    await _check_hod(db, body.hod_staff_id)
    res = await db.execute(text(
        "UPDATE college_departments SET name = :n, code = :c, hod_staff_id = CAST(:h AS uuid), description = :d, active = :a, updated_at = now() "
        "WHERE id = CAST(:i AS uuid)"), {"n": body.name.strip(), "c": code, "h": body.hod_staff_id,
                                        "d": (body.description or "").strip() or None, "a": body.active, "i": department_id})
    if not res.rowcount:
        raise NotFoundError("Department not found")
    return {"id": department_id}


# --------------------------------------------------------------------------- programmes and branches

class ProgrammeIn(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    code: str = Field(min_length=1, max_length=20)
    department_id: str | None = None
    level: str = Field(default="ug", pattern=r"^(ug|pg|diploma|certificate|phd)$")
    degree: str | None = Field(default=None, max_length=40)
    duration_years: int = Field(default=3, ge=1, le=7)
    total_semesters: int | None = Field(default=None, ge=1, le=14)
    intake: int | None = Field(default=None, ge=0, le=100000)
    regulation: str | None = Field(default=None, max_length=60)
    active: bool = True


class BranchIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    code: str = Field(min_length=1, max_length=20)
    intake: int | None = Field(default=None, ge=0, le=100000)
    active: bool = True


@router.get("/programmes")
async def list_programmes(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    progs = (await db.execute(text(
        "SELECT p.id::text AS id, p.name, p.code, p.level, p.degree, p.duration_years, p.total_semesters, p.intake, p.regulation, p.active, "
        "p.department_id::text AS department_id, d.name AS department, "
        "(SELECT count(*) FROM college_batches b WHERE b.programme_id = p.id AND b.status = 'active') AS batches, "
        "(SELECT count(*) FROM college_students cs JOIN college_batches b ON b.id = cs.batch_id WHERE b.programme_id = p.id AND cs.status = 'studying') AS students "
        "FROM college_programmes p LEFT JOIN college_departments d ON d.id = p.department_id ORDER BY d.name NULLS LAST, p.name"))).all()
    branches = (await db.execute(text(
        "SELECT id::text AS id, programme_id::text AS pid, name, code, intake, active FROM college_branches ORDER BY name"))).all()
    by: dict[str, list] = {}
    for b in branches:
        by.setdefault(b.pid, []).append({"id": b.id, "name": b.name, "code": b.code, "intake": b.intake, "active": b.active})
    return [{"id": p.id, "name": p.name, "code": p.code, "level": p.level, "degree": p.degree, "duration_years": p.duration_years,
             "total_semesters": p.total_semesters, "intake": p.intake, "regulation": p.regulation, "active": p.active,
             "department_id": p.department_id, "department": p.department, "active_batches": int(p.batches),
             "students": int(p.students), "branches": by.get(p.id, [])} for p in progs]


def _prog_params(body: ProgrammeIn) -> dict:
    return {"n": body.name.strip(), "c": body.code.strip().upper(), "d": body.department_id, "l": body.level,
            "deg": (body.degree or "").strip() or None, "y": body.duration_years,
            "sem": body.total_semesters or body.duration_years * 2, "in": body.intake,
            "r": (body.regulation or "").strip() or None, "a": body.active}


@router.post("/programmes", status_code=status.HTTP_201_CREATED)
async def create_programme(body: ProgrammeIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    p = _prog_params(body)
    await _unique(db, "SELECT 1 FROM college_programmes WHERE upper(code) = :c", {"c": p["c"]}, f"Programme code {p['c']} is already used")
    pid = (await db.execute(text(
        "INSERT INTO college_programmes (school_id, department_id, name, code, level, degree, duration_years, total_semesters, intake, regulation, active) "
        "VALUES (:s, CAST(:d AS uuid), :n, :c, :l, :deg, :y, :sem, :in, :r, :a) RETURNING id::text"
    ), {**p, "s": active_school_id(principal)})).scalar_one()
    return {"id": pid}


@router.put("/programmes/{programme_id}")
async def update_programme(programme_id: str, body: ProgrammeIn, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    p = _prog_params(body)
    await _unique(db, "SELECT 1 FROM college_programmes WHERE upper(code) = :c AND id <> CAST(:i AS uuid)", {"c": p["c"], "i": programme_id},
                  f"Programme code {p['c']} is already used")
    # A batch already running keeps its semesters; fewer semesters than one has reached would strand it.
    reached = (await db.execute(text("SELECT max(current_semester) FROM college_batches WHERE programme_id = CAST(:i AS uuid)"), {"i": programme_id})).scalar_one()
    if reached and p["sem"] < reached:
        raise ValidationError(f"A batch of this programme is already in semester {reached}")
    res = await db.execute(text(
        "UPDATE college_programmes SET department_id = CAST(:d AS uuid), name = :n, code = :c, level = :l, degree = :deg, duration_years = :y, "
        "total_semesters = :sem, intake = :in, regulation = :r, active = :a, updated_at = now() WHERE id = CAST(:i AS uuid)"), {**p, "i": programme_id})
    if not res.rowcount:
        raise NotFoundError("Programme not found")
    return {"id": programme_id}


@router.post("/programmes/{programme_id}/branches", status_code=status.HTTP_201_CREATED)
async def create_branch(programme_id: str, body: BranchIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    if not (await db.execute(text("SELECT 1 FROM college_programmes WHERE id = CAST(:i AS uuid)"), {"i": programme_id})).first():
        raise NotFoundError("Programme not found")
    code = body.code.strip().upper()
    await _unique(db, "SELECT 1 FROM college_branches WHERE programme_id = CAST(:p AS uuid) AND upper(code) = :c", {"p": programme_id, "c": code},
                  f"Branch code {code} is already used in this programme")
    bid = (await db.execute(text(
        "INSERT INTO college_branches (school_id, programme_id, name, code, intake, active) VALUES (:s, CAST(:p AS uuid), :n, :c, :in, :a) RETURNING id::text"
    ), {"s": active_school_id(principal), "p": programme_id, "n": body.name.strip(), "c": code, "in": body.intake, "a": body.active})).scalar_one()
    return {"id": bid}


@router.put("/branches/{branch_id}")
async def update_branch(branch_id: str, body: BranchIn, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    code = body.code.strip().upper()
    res = await db.execute(text(
        "UPDATE college_branches SET name = :n, code = :c, intake = :in, active = :a, updated_at = now() WHERE id = CAST(:i AS uuid)"
    ), {"n": body.name.strip(), "c": code, "in": body.intake, "a": body.active, "i": branch_id})
    if not res.rowcount:
        raise NotFoundError("Branch not found")
    return {"id": branch_id}


# --------------------------------------------------------------------------- batches and semesters

class BatchIn(BaseModel):
    programme_id: str
    start_year: int = Field(ge=2000, le=2100)
    name: str | None = Field(default=None, max_length=60)


def _semester_dates(start_year: int, n: int) -> tuple[date_cls, date_cls, str]:
    """Semester n of a batch that started in July of start_year: odd semesters run
    July to December, even ones January to May."""
    year = start_year + (n - 1) // 2
    if n % 2:
        return date_cls(year, 7, 1), date_cls(year, 12, 15), "odd"
    return date_cls(year + 1, 1, 2), date_cls(year + 1, 5, 31), "even"


def _batch_out(r: Any) -> dict:
    return {"id": r.id, "programme_id": r.programme_id, "programme": r.programme, "programme_code": r.programme_code, "name": r.name,
            "start_year": r.start_year, "end_year": r.end_year, "current_semester": r.current_semester,
            "total_semesters": r.total_semesters, "status": r.status, "students": int(r.students)}


_BATCH_SQL = (
    "SELECT b.id::text AS id, b.programme_id::text AS programme_id, p.name AS programme, p.code AS programme_code, b.name, b.start_year, "
    "b.end_year, b.current_semester, p.total_semesters, b.status, "
    "(SELECT count(*) FROM college_students cs WHERE cs.batch_id = b.id AND cs.status = 'studying') AS students "
    "FROM college_batches b JOIN college_programmes p ON p.id = b.programme_id "
)


@router.get("/batches")
async def list_batches(programme_id: str | None = None, include_closed: bool = False, _: Principal = Depends(_view),
                       db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    where = ["TRUE"]
    if programme_id:
        where.append("b.programme_id = CAST(:p AS uuid)")
    if not include_closed:
        where.append("b.status = 'active'")
    rows = (await db.execute(text(_BATCH_SQL + f"WHERE {' AND '.join(where)} ORDER BY p.name, b.start_year DESC"), {"p": programme_id})).all()
    return [_batch_out(r) for r in rows]


@router.post("/batches", status_code=status.HTTP_201_CREATED)
async def create_batch(body: BatchIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    prog = (await db.execute(text(
        "SELECT id::text AS id, code, duration_years, total_semesters FROM college_programmes WHERE id = CAST(:i AS uuid)"), {"i": body.programme_id})).first()
    if prog is None:
        raise NotFoundError("Programme not found")
    await _unique(db, "SELECT 1 FROM college_batches WHERE programme_id = CAST(:p AS uuid) AND start_year = :y", {"p": body.programme_id, "y": body.start_year},
                  f"This programme already has a {body.start_year} batch")
    end = body.start_year + prog.duration_years
    sid = active_school_id(principal)
    bid = (await db.execute(text(
        "INSERT INTO college_batches (school_id, programme_id, name, start_year, end_year) VALUES (:s, CAST(:p AS uuid), :n, :y, :e) RETURNING id::text"
    ), {"s": sid, "p": body.programme_id, "n": (body.name or "").strip() or f"{prog.code} {body.start_year}-{str(end)[2:]}", "y": body.start_year, "e": end})).scalar_one()
    for n in range(1, prog.total_semesters + 1):
        start, finish, term = _semester_dates(body.start_year, n)
        await db.execute(text(
            "INSERT INTO college_semesters (school_id, batch_id, number, term, start_date, end_date, status) VALUES (:s, CAST(:b AS uuid), :n, :t, :f, :e, :st)"
        ), {"s": sid, "b": bid, "n": n, "t": term, "f": start, "e": finish, "st": "current" if n == 1 else "upcoming"})
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.batch_created", entity_type="college_batch",
                       entity_id=bid, summary=f"{prog.code} batch {body.start_year} with {prog.total_semesters} semesters")
    return {"id": bid}


async def _batch(db: AsyncSession, batch_id: str) -> Any:
    r = (await db.execute(text(_BATCH_SQL + "WHERE b.id = CAST(:i AS uuid)"), {"i": batch_id})).first()
    if r is None:
        raise NotFoundError("Batch not found")
    return r


@router.get("/batches/{batch_id}")
async def get_batch(batch_id: str, _: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    out = _batch_out(await _batch(db, batch_id))
    out["semesters"] = [{"id": r.id, "number": r.number, "term": r.term, "start_date": _iso(r.start_date), "end_date": _iso(r.end_date), "status": r.status}
                        for r in (await db.execute(text(
                            "SELECT id::text AS id, number, term, start_date, end_date, status FROM college_semesters WHERE batch_id = CAST(:i AS uuid) ORDER BY number"
                        ), {"i": batch_id})).all()]
    out["students"] = [{"student_id": r.sid, "name": f"{r.first_name} {r.last_name or ''}".strip(), "admission_no": r.admission_no,
                        "university_reg_no": r.reg, "branch_id": r.branch_id, "branch": r.branch, "status": r.status}
                       for r in (await db.execute(text(
                           "SELECT cs.student_id::text AS sid, s.first_name, s.last_name, s.admission_no, cs.university_reg_no AS reg, "
                           "cs.branch_id::text AS branch_id, br.code AS branch, cs.status FROM college_students cs JOIN students s ON s.id = cs.student_id "
                           "LEFT JOIN college_branches br ON br.id = cs.branch_id WHERE cs.batch_id = CAST(:i AS uuid) ORDER BY s.first_name"
                       ), {"i": batch_id})).all()]
    return out


class AdvanceIn(BaseModel):
    # The semester the caller saw the batch in. Sent, a second click (or a
    # second tab) finds the batch already moved and is refused instead of
    # promoting it again; omitted by older clients, the row lock still stops
    # two requests interleaving.
    from_semester: int | None = None


@router.post("/batches/{batch_id}/advance")
async def advance_batch(batch_id: str, body: AdvanceIn | None = None, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Close the current semester and open the next; after the last one, the batch graduates."""
    await db.execute(text("SELECT id FROM college_batches WHERE id = CAST(:i AS uuid) FOR UPDATE"), {"i": batch_id})
    b = await _batch(db, batch_id)
    if b.status != "active":
        raise ConflictError(f"This batch has {b.status}")
    if body is not None and body.from_semester is not None and body.from_semester != b.current_semester:
        raise ConflictError(
            f"{b.name} is already in semester {b.current_semester} — it was moved on a moment ago. Reload to see it."
        )
    await db.execute(text("UPDATE college_semesters SET status = 'completed', updated_at = now() WHERE batch_id = CAST(:i AS uuid) AND number = :n"),
                     {"i": batch_id, "n": b.current_semester})
    if b.current_semester >= b.total_semesters:
        await db.execute(text("UPDATE college_batches SET status = 'graduated', updated_at = now() WHERE id = CAST(:i AS uuid)"), {"i": batch_id})
        await db.execute(text("UPDATE college_students SET status = 'graduated', updated_at = now() WHERE batch_id = CAST(:i AS uuid) AND status = 'studying'"),
                         {"i": batch_id})
        msg = f"{b.name} has graduated"
    else:
        nxt = b.current_semester + 1
        await db.execute(text("UPDATE college_batches SET current_semester = :n, updated_at = now() WHERE id = CAST(:i AS uuid)"), {"n": nxt, "i": batch_id})
        await db.execute(text("UPDATE college_semesters SET status = 'current', updated_at = now() WHERE batch_id = CAST(:i AS uuid) AND number = :n"),
                         {"i": batch_id, "n": nxt})
        msg = f"{b.name} moved to semester {nxt}"
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id, action="college.batch_advanced",
                       entity_type="college_batch", entity_id=batch_id, summary=msg)
    return {"id": batch_id, "message": msg}


class SemesterIn(BaseModel):
    start_date: date_cls
    end_date: date_cls


@router.put("/semesters/{semester_id}")
async def update_semester(semester_id: str, body: SemesterIn, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    if body.end_date <= body.start_date:
        raise ValidationError("A semester ends after it starts")
    res = await db.execute(text("UPDATE college_semesters SET start_date = :f, end_date = :e, updated_at = now() WHERE id = CAST(:i AS uuid)"),
                           {"f": body.start_date, "e": body.end_date, "i": semester_id})
    if not res.rowcount:
        raise NotFoundError("Semester not found")
    return {"id": semester_id}


# --------------------------------------------------------------------------- students

class AssignIn(BaseModel):
    student_ids: list[str] = Field(min_length=1, max_length=2000)
    branch_id: str | None = None


class CollegeStudentPatch(BaseModel):
    university_reg_no: str | None = Field(default=None, max_length=40)
    branch_id: str | None = None
    status: str | None = Field(default=None, pattern=r"^(studying|left|detained)$")


@router.post("/batches/{batch_id}/students")
async def assign_students(batch_id: str, body: AssignIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Put students in this batch. A student already in another batch is moved."""
    b = await _batch(db, batch_id)
    if body.branch_id and not (await db.execute(text(
            "SELECT 1 FROM college_branches WHERE id = CAST(:i AS uuid) AND programme_id = CAST(:p AS uuid)"), {"i": body.branch_id, "p": b.programme_id})).first():
        raise ValidationError("That branch is not part of this programme")
    ids = list(dict.fromkeys(body.student_ids))
    found = {r[0] for r in (await db.execute(text("SELECT id::text FROM students WHERE id = ANY(CAST(:i AS uuid[]))"), {"i": ids})).all()}
    if len(found) != len(ids):
        raise NotFoundError("Some of these students do not exist")
    moved = int((await db.execute(text(
        "SELECT count(*) FROM college_students WHERE student_id = ANY(CAST(:i AS uuid[])) AND batch_id <> CAST(:b AS uuid)"), {"i": ids, "b": batch_id})).scalar_one())
    sid = active_school_id(principal)
    for s in ids:
        await db.execute(text(
            "INSERT INTO college_students (student_id, school_id, batch_id, branch_id, admitted_on) VALUES (CAST(:s AS uuid), :sc, CAST(:b AS uuid), CAST(:br AS uuid), :d) "
            "ON CONFLICT (student_id) DO UPDATE SET batch_id = EXCLUDED.batch_id, branch_id = COALESCE(EXCLUDED.branch_id, college_students.branch_id), "
            "status = 'studying', updated_at = now()"
        ), {"s": s, "sc": sid, "b": batch_id, "br": body.branch_id, "d": date_cls.today()})
    return {"assigned": len(ids), "moved_from_another_batch": moved}


@router.patch("/students/{student_id}")
async def update_college_student(student_id: str, body: CollegeStudentPatch, _: Principal = Depends(_edit),
                                 db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    vals = body.model_dump(exclude_unset=True)
    if not vals:
        raise ValidationError("Nothing to change")
    if "university_reg_no" in vals:
        reg = (vals["university_reg_no"] or "").strip() or None
        vals["university_reg_no"] = reg
        if reg:
            await _unique(db, "SELECT 1 FROM college_students WHERE university_reg_no = :r AND student_id <> CAST(:s AS uuid)", {"r": reg, "s": student_id},
                          f"Registration number {reg} belongs to another student")
    sets = ", ".join(f"{k} = CAST(:{k} AS uuid)" if k == "branch_id" else f"{k} = :{k}" for k in vals)
    res = await db.execute(text(f"UPDATE college_students SET {sets}, updated_at = now() WHERE student_id = CAST(:sid AS uuid)"), {**vals, "sid": student_id})
    if not res.rowcount:
        raise NotFoundError("This student is not in a batch")
    return {"student_id": student_id}


@router.delete("/students/{student_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_from_batch(student_id: str, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> None:
    """Take a student out of their batch (put in the wrong one). The student record is untouched."""
    res = await db.execute(text("DELETE FROM college_students WHERE student_id = CAST(:s AS uuid)"), {"s": student_id})
    if not res.rowcount:
        raise NotFoundError("This student is not in a batch")


@router.get("/students/unassigned")
async def unassigned(q: str | None = Query(default=None, max_length=80), _: Principal = Depends(_view),
                     db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    """Active students who are in no batch yet."""
    rows = (await db.execute(text(
        "SELECT s.id::text AS id, s.first_name, s.last_name, s.admission_no FROM students s "
        "WHERE s.status = 'active' AND NOT EXISTS (SELECT 1 FROM college_students cs WHERE cs.student_id = s.id) "
        "AND (CAST(:q AS text) IS NULL OR s.first_name ILIKE :like OR s.last_name ILIKE :like OR s.admission_no ILIKE :like) "
        "ORDER BY s.first_name LIMIT 300"), {"q": q, "like": f"%{(q or '').strip()}%"})).all()
    return [{"id": r.id, "name": f"{r.first_name} {r.last_name or ''}".strip(), "admission_no": r.admission_no} for r in rows]


@router.get("/overview")
async def overview(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    r = (await db.execute(text(
        "SELECT (SELECT count(*) FROM college_departments WHERE active) AS departments, "
        "(SELECT count(*) FROM college_programmes WHERE active) AS programmes, "
        "(SELECT count(*) FROM college_batches WHERE status = 'active') AS batches, "
        "(SELECT count(*) FROM college_students WHERE status = 'studying') AS students, "
        "(SELECT count(*) FROM students s WHERE s.status = 'active' AND NOT EXISTS (SELECT 1 FROM college_students cs WHERE cs.student_id = s.id)) AS unassigned"
    ))).one()
    return {k: int(getattr(r, k)) for k in ("departments", "programmes", "batches", "students", "unassigned")}
