"""Outcome-based education: what a programme and its courses set out to achieve, and how far they did.

Each programme states its outcomes (POs, and programme-specific PSOs); each course states
its own (CO1, CO2…) with their Bloom level, and how strongly each serves the programme's
(the CO-PO matrix, 1 to 3). Each assessment component says which course outcomes it tests.

Attainment comes from the marks already entered. For a course outcome, a student's score is
what they got on the components that test it, out of what those components are out of; the
outcome is attained by the share of students who reach the target (school_settings
"college_obe", default 60%), turned into a level: 3 when at least 70% of students reach it,
2 at 60%, 1 at 50%, else 0. A programme outcome's attainment is, for each course that maps
to it, the CO levels weighted by mapping strength, averaged over those courses.
"""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require

router = APIRouter(prefix="/api/erp/college/obe", tags=["college-obe"])

_view = require(Permission.ERP_READ)
_edit = require(Permission.ERP_MANAGE)

BLOOM = ("remember", "understand", "apply", "analyse", "evaluate", "create")
DEFAULTS = {"target_pct": 60.0, "levels": [50.0, 60.0, 70.0]}


async def obe_settings(db: AsyncSession) -> dict:
    v = (await db.execute(text("SELECT value FROM school_settings WHERE key = 'college_obe' LIMIT 1"))).scalar_one_or_none()
    out = {"target_pct": DEFAULTS["target_pct"], "levels": list(DEFAULTS["levels"])}
    if isinstance(v, dict):
        if isinstance(v.get("target_pct"), (int, float)):
            out["target_pct"] = float(v["target_pct"])
        if isinstance(v.get("levels"), list) and len(v["levels"]) == 3:
            out["levels"] = [float(x) for x in v["levels"]]
    return out


class SettingsIn(BaseModel):
    target_pct: float = Field(ge=1, le=100)
    levels: list[float] = Field(min_length=3, max_length=3)


@router.get("/settings")
async def get_settings(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    return await obe_settings(db)


@router.put("/settings")
async def put_settings(body: SettingsIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    l1, l2, l3 = body.levels
    if not (0 < l1 < l2 < l3 <= 100):
        raise ValidationError("The three levels must rise: level 1 below level 2 below level 3")
    sid = active_school_id(principal)
    await db.execute(text(
        "INSERT INTO school_settings (school_id, key, value, updated_by) VALUES (:s, 'college_obe', CAST(:v AS jsonb), :u) "
        "ON CONFLICT (school_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()"),
        {"s": sid, "v": json.dumps(body.model_dump()), "u": principal.user_id})
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.obe_settings", entity_type="school_settings",
                       summary=f"Attainment target {body.target_pct:g}%, levels at {l1:g}/{l2:g}/{l3:g}% of students")
    return body.model_dump()


# --------------------------------------------------------------------------- programme outcomes

class OutcomeIn(BaseModel):
    id: str | None = None
    kind: str = Field(default="PO", pattern=r"^(PO|PSO)$")
    code: str = Field(min_length=1, max_length=12)
    statement: str = Field(min_length=5, max_length=600)


class OutcomesIn(BaseModel):
    outcomes: list[OutcomeIn] = Field(max_length=40)


async def _programme_outcomes(db: AsyncSession, programme_id: str) -> list[dict]:
    rows = (await db.execute(text(
        "SELECT id::text AS id, kind, code, statement FROM college_outcomes WHERE programme_id = CAST(:p AS uuid) ORDER BY kind, position, code"),
        {"p": programme_id})).all()
    return [{"id": r.id, "kind": r.kind, "code": r.code, "statement": r.statement} for r in rows]


@router.get("/programmes/{programme_id}/outcomes")
async def programme_outcomes(programme_id: str, _: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    return await _programme_outcomes(db, programme_id)


async def _replace(db: AsyncSession, table: str, owner_col: str, owner_id: str, items: list[dict], cols: list[str], school_id) -> None:
    """Keep the listed rows (by id), insert the new ones, drop the rest (their mappings go with them)."""
    codes = [i["code"].strip().upper() for i in items]
    if len(set(codes)) != len(codes):
        raise ValidationError("Each outcome needs its own code")
    keep = [i["id"] for i in items if i.get("id")]
    await db.execute(text(f"DELETE FROM {table} WHERE {owner_col} = CAST(:o AS uuid) AND NOT (id = ANY(CAST(:k AS uuid[])))"), {"o": owner_id, "k": keep})
    # Codes may swap between rows: park the kept ones on temporary codes first.
    await db.execute(text(f"UPDATE {table} SET code = '~' || left(id::text, 10) WHERE {owner_col} = CAST(:o AS uuid)"), {"o": owner_id})
    for pos, i in enumerate(items):
        vals = {c: (i[c].strip() if isinstance(i[c], str) else i[c]) for c in cols}
        vals["code"] = vals["code"].upper()
        if i.get("id"):
            sets = ", ".join(f"{c} = :{c}" for c in cols)
            res = await db.execute(text(f"UPDATE {table} SET {sets}, position = :pos, updated_at = now() WHERE id = CAST(:id AS uuid) AND {owner_col} = CAST(:o AS uuid)"),
                                   {**vals, "pos": pos, "id": i["id"], "o": owner_id})
            if not res.rowcount:
                raise NotFoundError("An outcome being edited no longer exists")
        else:
            names = ", ".join(cols)
            await db.execute(text(f"INSERT INTO {table} (school_id, {owner_col}, {names}, position) VALUES (:sc, CAST(:o AS uuid), {', '.join(':' + c for c in cols)}, :pos)"),
                             {**vals, "pos": pos, "o": owner_id, "sc": school_id})


@router.put("/programmes/{programme_id}/outcomes")
async def save_programme_outcomes(programme_id: str, body: OutcomesIn, principal: Principal = Depends(_edit),
                                  db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    p = (await db.execute(text("SELECT name FROM college_programmes WHERE id = CAST(:p AS uuid)"), {"p": programme_id})).first()
    if p is None:
        raise NotFoundError("Programme not found")
    sid = active_school_id(principal)
    await _replace(db, "college_outcomes", "programme_id", programme_id, [o.model_dump() for o in body.outcomes], ["kind", "code", "statement"], sid)
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.programme_outcomes", entity_type="college_programme",
                       entity_id=programme_id, summary=f"{p.name}: {len(body.outcomes)} programme outcomes")
    return await _programme_outcomes(db, programme_id)


# --------------------------------------------------------------------------- course outcomes and mapping

async def _course(db: AsyncSession, course_id: str) -> Any:
    c = (await db.execute(text("SELECT id::text AS id, code, title, programme_id::text AS programme_id, semester_no FROM college_courses WHERE id = CAST(:c AS uuid)"),
                          {"c": course_id})).first()
    if c is None:
        raise NotFoundError("Course not found")
    return c


@router.get("/courses/{course_id}")
async def course_obe(course_id: str, _: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """The course's outcomes, the programme's, the CO-PO matrix and which COs each component tests."""
    c = await _course(db, course_id)
    cos = (await db.execute(text("SELECT id::text AS id, code, statement, bloom FROM college_course_outcomes WHERE course_id = CAST(:c AS uuid) ORDER BY position, code"),
                            {"c": course_id})).all()
    matrix = (await db.execute(text(
        "SELECT m.co_id::text AS co, m.po_id::text AS po, m.strength FROM college_co_po m JOIN college_course_outcomes co ON co.id = m.co_id WHERE co.course_id = CAST(:c AS uuid)"),
        {"c": course_id})).all()
    comps = (await db.execute(text("SELECT id::text AS id, name, part, max_marks FROM college_components WHERE course_id = CAST(:c AS uuid) ORDER BY part DESC, position, name"),
                              {"c": course_id})).all()
    tests = (await db.execute(text(
        "SELECT cc.component_id::text AS comp, cc.co_id::text AS co FROM college_component_cos cc JOIN college_components x ON x.id = cc.component_id WHERE x.course_id = CAST(:c AS uuid)"),
        {"c": course_id})).all()
    return {"course": {"id": c.id, "code": c.code, "title": c.title, "programme_id": c.programme_id, "semester_no": c.semester_no},
            "outcomes": [{"id": r.id, "code": r.code, "statement": r.statement, "bloom": r.bloom} for r in cos],
            "programme_outcomes": await _programme_outcomes(db, c.programme_id),
            "matrix": [{"co_id": m.co, "po_id": m.po, "strength": m.strength} for m in matrix],
            "components": [{"id": x.id, "name": x.name, "part": x.part, "max_marks": float(x.max_marks), "co_ids": [t.co for t in tests if t.comp == x.id]} for x in comps]}


class CourseOutcomeIn(BaseModel):
    id: str | None = None
    code: str = Field(min_length=1, max_length=12)
    statement: str = Field(min_length=5, max_length=600)
    bloom: str | None = Field(default=None, pattern=r"^(remember|understand|apply|analyse|evaluate|create)$")


class CourseOutcomesIn(BaseModel):
    outcomes: list[CourseOutcomeIn] = Field(max_length=20)


@router.put("/courses/{course_id}/outcomes")
async def save_course_outcomes(course_id: str, body: CourseOutcomesIn, principal: Principal = Depends(_edit),
                               db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    c = await _course(db, course_id)
    sid = active_school_id(principal)
    await _replace(db, "college_course_outcomes", "course_id", course_id, [o.model_dump() for o in body.outcomes], ["code", "statement", "bloom"], sid)
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.course_outcomes", entity_type="college_course",
                       entity_id=course_id, summary=f"{c.code}: {len(body.outcomes)} course outcomes")
    return await course_obe(course_id, principal, db)


class MapCell(BaseModel):
    co_id: str
    po_id: str
    strength: int = Field(ge=0, le=3)


class ComponentMap(BaseModel):
    component_id: str
    co_ids: list[str] = Field(max_length=20)


class MappingIn(BaseModel):
    matrix: list[MapCell] = Field(max_length=800)
    components: list[ComponentMap] = Field(max_length=40)


@router.put("/courses/{course_id}/mapping")
async def save_mapping(course_id: str, body: MappingIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Replace the course's CO-PO matrix (strength 0 removes a cell) and which COs each component tests."""
    c = await _course(db, course_id)
    cos = {r[0] for r in (await db.execute(text("SELECT id::text FROM college_course_outcomes WHERE course_id = CAST(:c AS uuid)"), {"c": course_id})).all()}
    pos = {r[0] for r in (await db.execute(text("SELECT id::text FROM college_outcomes WHERE programme_id = CAST(:p AS uuid)"), {"p": c.programme_id})).all()}
    comps = {r[0] for r in (await db.execute(text("SELECT id::text FROM college_components WHERE course_id = CAST(:c AS uuid)"), {"c": course_id})).all()}
    if any(m.co_id not in cos or m.po_id not in pos for m in body.matrix):
        raise ValidationError("The matrix names an outcome that is not this course's or its programme's")
    if any(x.component_id not in comps or any(co not in cos for co in x.co_ids) for x in body.components):
        raise ValidationError("A component or outcome is not this course's")
    sid = active_school_id(principal)
    await db.execute(text("DELETE FROM college_co_po WHERE co_id = ANY(CAST(:c AS uuid[]))"), {"c": list(cos)})
    for m in body.matrix:
        if m.strength:
            await db.execute(text("INSERT INTO college_co_po (co_id, po_id, school_id, strength) VALUES (CAST(:c AS uuid), CAST(:p AS uuid), :s, :st)"),
                             {"c": m.co_id, "p": m.po_id, "s": sid, "st": m.strength})
    await db.execute(text("DELETE FROM college_component_cos WHERE component_id = ANY(CAST(:c AS uuid[]))"), {"c": list(comps)})
    for x in body.components:
        for co in dict.fromkeys(x.co_ids):
            await db.execute(text("INSERT INTO college_component_cos (component_id, co_id, school_id) VALUES (CAST(:x AS uuid), CAST(:c AS uuid), :s)"),
                             {"x": x.component_id, "c": co, "s": sid})
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.co_po_mapping", entity_type="college_course",
                       entity_id=course_id, summary=f"{c.code}: {sum(1 for m in body.matrix if m.strength)} CO-PO links")
    return await course_obe(course_id, principal, db)


# --------------------------------------------------------------------------- attainment

def _level(pct: float, levels: list[float]) -> int:
    return 3 if pct >= levels[2] else 2 if pct >= levels[1] else 1 if pct >= levels[0] else 0


@router.get("/attainment")
async def attainment(batch_id: str, semester_no: int | None = None, _: Principal = Depends(_view),
                     db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """CO attainment for each course the batch took (first attempts), and PO attainment from them."""
    b = (await db.execute(text("SELECT name, programme_id::text AS programme_id FROM college_batches WHERE id = CAST(:b AS uuid)"), {"b": batch_id})).first()
    if b is None:
        raise NotFoundError("Batch not found")
    s = await obe_settings(db)
    regs = (await db.execute(text(
        "SELECT r.id::text AS rid, r.course_id::text AS cid FROM college_registrations r WHERE r.batch_id = CAST(:b AS uuid) AND r.status = 'registered' "
        "AND r.attempt = 1 AND (CAST(:n AS integer) IS NULL OR r.semester_no = CAST(:n AS integer))"), {"b": batch_id, "n": semester_no})).all()
    by_course: dict[str, list[str]] = {}
    for r in regs:
        by_course.setdefault(r.cid, []).append(r.rid)
    courses = (await db.execute(text("SELECT id::text AS id, code, title, semester_no FROM college_courses WHERE id = ANY(CAST(:c AS uuid[])) ORDER BY semester_no, code"),
                                {"c": list(by_course)})).all()
    marks = (await db.execute(text(
        "SELECT registration_id::text AS rid, component_id::text AS comp, marks, absent FROM college_marks WHERE registration_id = ANY(CAST(:r AS uuid[]))"),
        {"r": [r.rid for r in regs]})).all()
    got: dict[tuple[str, str], float] = {(m.rid, m.comp): (0.0 if m.absent or m.marks is None else float(m.marks)) for m in marks}
    pos = await _programme_outcomes(db, b.programme_id)
    po_parts: dict[str, list[float]] = {p["id"]: [] for p in pos}
    out = []
    for c in courses:
        info = await course_obe(c.id, _, db)
        comp_max = {x["id"]: x["max_marks"] for x in info["components"]}
        tests: dict[str, list[str]] = {}
        for x in info["components"]:
            for co in x["co_ids"]:
                tests.setdefault(co, []).append(x["id"])
        co_rows = []
        levels: dict[str, int] = {}
        for co in info["outcomes"]:
            comps = tests.get(co["id"], [])
            if not comps:
                co_rows.append({**co, "assessed_by": [], "students": 0, "achieved": 0, "percent": None, "level": None})
                continue
            out_of = sum(comp_max[x] for x in comps)
            scores = [sum(got[(rid, x)] for x in comps) / out_of * 100 for rid in by_course[c.id] if all((rid, x) in got for x in comps)]
            reached = sum(1 for v in scores if v >= s["target_pct"])
            pct = round(reached / len(scores) * 100, 1) if scores else None
            lvl = _level(pct, s["levels"]) if pct is not None else None
            if lvl is not None:
                levels[co["id"]] = lvl
            names = [x["name"] for x in info["components"] if x["id"] in comps]
            co_rows.append({**co, "assessed_by": names, "students": len(scores), "achieved": reached, "percent": pct, "level": lvl})
        # This course's contribution to each PO: its CO levels weighted by mapping strength.
        for p in pos:
            cells = [(m["strength"], levels[m["co_id"]]) for m in info["matrix"] if m["po_id"] == p["id"] and m["co_id"] in levels]
            if cells:
                po_parts[p["id"]].append(sum(w * lv for w, lv in cells) / sum(w for w, _ in cells))
        lv = [x["level"] for x in co_rows if x["level"] is not None]
        out.append({"course_id": c.id, "code": c.code, "title": c.title, "semester_no": c.semester_no, "students": len(by_course[c.id]),
                    "outcomes": co_rows, "course_level": round(sum(lv) / len(lv), 2) if lv else None})
    return {"batch": b.name, "semester_no": semester_no, "settings": s, "courses": out,
            "programme_outcomes": [{**p, "attainment": round(sum(po_parts[p["id"]]) / len(po_parts[p["id"]]), 2) if po_parts[p["id"]] else None,
                                    "courses": len(po_parts[p["id"]])} for p in pos]}
