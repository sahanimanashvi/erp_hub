"""College placement cell: companies, drives, applications, offers and the placement report.

The placement office keeps the companies that recruit and posts each drive: the role,
the CTC, when it is held, the last day to apply, and who may apply (a minimum CGPA, at
most so many backlogs, chosen programmes). Eligible students are told of a new drive and
apply from the student portal; the office then shortlists, selects (recording the
offer) or rejects, and each student hears of every step. The report counts, per batch,
how many students were placed and at what CTC.
"""

from __future__ import annotations

import datetime as dt
from decimal import Decimal
from statistics import median
from typing import Any

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError, ValidationError
from skolar_common.notify import notify_users
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.routes.college_academics import _student_record

router = APIRouter(prefix="/api/erp/college/placement", tags=["college-placement"])

_view = require(Permission.ERP_READ)
_edit = require(Permission.ERP_MANAGE)


def _f(v: Any) -> float | None:
    return float(v) if v is not None else None


# --------------------------------------------------------------------------- companies

class CompanyIn(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    sector: str | None = Field(default=None, max_length=80)
    website: str | None = Field(default=None, max_length=200)
    contact_name: str | None = Field(default=None, max_length=120)
    contact_email: str | None = Field(default=None, max_length=160)
    contact_phone: str | None = Field(default=None, max_length=30)
    notes: str | None = Field(default=None, max_length=500)


_COMPANY = ("SELECT c.id::text AS id, c.name, c.sector, c.website, c.contact_name, c.contact_email, c.contact_phone, c.notes, "
            "(SELECT count(*) FROM college_placement_drives d WHERE d.company_id = c.id) AS drives, "
            "(SELECT count(*) FROM college_placement_apps a JOIN college_placement_drives d ON d.id = a.drive_id WHERE d.company_id = c.id AND a.status = 'selected') AS hires "
            "FROM college_companies c ")


def _company(r: Any) -> dict:
    return {"id": r.id, "name": r.name, "sector": r.sector, "website": r.website, "contact_name": r.contact_name, "contact_email": r.contact_email,
            "contact_phone": r.contact_phone, "notes": r.notes, "drives": r.drives, "hires": r.hires}


@router.get("/companies")
async def companies(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    return [_company(r) for r in (await db.execute(text(_COMPANY + "ORDER BY c.name"))).all()]


def _clean(body: BaseModel) -> dict:
    return {k: (v.strip() or None) if isinstance(v, str) else v for k, v in body.model_dump().items()}


@router.post("/companies", status_code=status.HTTP_201_CREATED)
async def add_company(body: CompanyIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    d = _clean(body)
    if (await db.execute(text("SELECT 1 FROM college_companies WHERE lower(name) = lower(:n)"), {"n": d["name"]})).first():
        raise ConflictError(f"{d['name']} is already listed")
    cid = (await db.execute(text(
        "INSERT INTO college_companies (school_id, name, sector, website, contact_name, contact_email, contact_phone, notes) "
        "VALUES (:s, :name, :sector, :website, :contact_name, :contact_email, :contact_phone, :notes) RETURNING id::text"),
        {"s": active_school_id(principal), **d})).scalar_one()
    return _company((await db.execute(text(_COMPANY + "WHERE c.id = CAST(:i AS uuid)"), {"i": cid})).one())


@router.put("/companies/{company_id}")
async def edit_company(company_id: str, body: CompanyIn, _: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    d = _clean(body)
    if (await db.execute(text("SELECT 1 FROM college_companies WHERE lower(name) = lower(:n) AND id <> CAST(:i AS uuid)"), {"n": d["name"], "i": company_id})).first():
        raise ConflictError(f"{d['name']} is already listed")
    res = await db.execute(text(
        "UPDATE college_companies SET name = :name, sector = :sector, website = :website, contact_name = :contact_name, contact_email = :contact_email, "
        "contact_phone = :contact_phone, notes = :notes, updated_at = now() WHERE id = CAST(:i AS uuid)"), {**d, "i": company_id})
    if not res.rowcount:
        raise NotFoundError("Company not found")
    return _company((await db.execute(text(_COMPANY + "WHERE c.id = CAST(:i AS uuid)"), {"i": company_id})).one())


# --------------------------------------------------------------------------- drives

_DRIVE = ("SELECT d.id::text AS id, d.company_id::text AS company_id, c.name AS company, c.sector, d.role, d.ctc_lpa, d.location, d.drive_date, d.apply_by, "
          "d.min_cgpa, d.max_backlogs, d.programme_ids::text[] AS programme_ids, d.description, d.status, "
          "(SELECT count(*) FROM college_placement_apps a WHERE a.drive_id = d.id AND a.status <> 'withdrawn') AS applicants, "
          "(SELECT count(*) FROM college_placement_apps a WHERE a.drive_id = d.id AND a.status = 'selected') AS selected "
          "FROM college_placement_drives d JOIN college_companies c ON c.id = d.company_id ")


def _drive(r: Any) -> dict:
    return {"id": r.id, "company_id": r.company_id, "company": r.company, "sector": r.sector, "role": r.role, "ctc_lpa": _f(r.ctc_lpa), "location": r.location,
            "drive_date": r.drive_date.isoformat() if r.drive_date else None, "apply_by": r.apply_by.isoformat() if r.apply_by else None,
            "min_cgpa": _f(r.min_cgpa), "max_backlogs": r.max_backlogs, "programme_ids": list(r.programme_ids or []), "description": r.description,
            "status": r.status, "applicants": r.applicants, "selected": r.selected}


async def _drive_row(db: AsyncSession, drive_id: str) -> Any:
    r = (await db.execute(text(_DRIVE + "WHERE d.id = CAST(:i AS uuid)"), {"i": drive_id})).first()
    if r is None:
        raise NotFoundError("Drive not found")
    return r


@router.get("/drives")
async def drives(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    rows = (await db.execute(text(_DRIVE + "ORDER BY (d.status = 'open') DESC, COALESCE(d.drive_date, d.created_at::date) DESC"))).all()
    return [_drive(r) for r in rows]


class DriveIn(BaseModel):
    company_id: str
    role: str = Field(min_length=2, max_length=160)
    ctc_lpa: Decimal | None = Field(default=None, ge=0, le=1000)
    location: str | None = Field(default=None, max_length=120)
    drive_date: dt.date | None = None
    apply_by: dt.date | None = None
    min_cgpa: Decimal | None = Field(default=None, ge=0, le=10)
    max_backlogs: int | None = Field(default=None, ge=0, le=40)
    programme_ids: list[str] = Field(default_factory=list, max_length=50)
    description: str | None = Field(default=None, max_length=4000)
    status: str = Field(default="open", pattern=r"^(open|closed|completed)$")


async def _eligibility(db: AsyncSession, drive: Any, student_id: str) -> tuple[bool, str | None, dict]:
    """Whether a student may apply, why not, and the figures it was judged on."""
    st = (await db.execute(text(
        "SELECT cs.status, b.programme_id::text AS programme_id, b.name AS batch, p.name AS programme FROM college_students cs "
        "JOIN college_batches b ON b.id = cs.batch_id JOIN college_programmes p ON p.id = b.programme_id WHERE cs.student_id = CAST(:s AS uuid)"),
        {"s": student_id})).first()
    if st is None:
        return False, "Not in a college batch", {}
    rec = await _student_record(db, student_id, published_only=True)
    facts = {"cgpa": rec["cgpa"], "backlogs": len(rec["backlogs"]), "programme": st.programme, "batch": st.batch}
    if st.status not in ("studying", "graduated"):
        return False, f"Your status is {st.status}", facts
    ids = list(drive.programme_ids or [])
    if ids and st.programme_id not in ids:
        return False, "Open to other programmes", facts
    if drive.min_cgpa is not None and (rec["cgpa"] or 0) < float(drive.min_cgpa):
        return False, f"Needs a CGPA of {float(drive.min_cgpa):g}", facts
    if drive.max_backlogs is not None and len(rec["backlogs"]) > drive.max_backlogs:
        return False, f"At most {drive.max_backlogs} backlog{'s' if drive.max_backlogs != 1 else ''}", facts
    return True, None, facts


async def _check_drive(db: AsyncSession, body: DriveIn) -> None:
    if not (await db.execute(text("SELECT 1 FROM college_companies WHERE id = CAST(:c AS uuid)"), {"c": body.company_id})).first():
        raise NotFoundError("Company not found")
    if body.apply_by and body.drive_date and body.apply_by > body.drive_date:
        raise ValidationError("The last day to apply must be on or before the drive")
    if body.programme_ids:
        n = (await db.execute(text("SELECT count(*) FROM college_programmes WHERE id = ANY(CAST(:p AS uuid[]))"), {"p": body.programme_ids})).scalar_one()
        if n != len(set(body.programme_ids)):
            raise ValidationError("Unknown programme")


@router.post("/drives", status_code=status.HTTP_201_CREATED)
async def add_drive(body: DriveIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    await _check_drive(db, body)
    sid = active_school_id(principal)
    did = (await db.execute(text(
        "INSERT INTO college_placement_drives (school_id, company_id, role, ctc_lpa, location, drive_date, apply_by, min_cgpa, max_backlogs, programme_ids, description, status, created_by) "
        "VALUES (:s, CAST(:c AS uuid), :role, :ctc, :loc, :dd, :ab, :mc, :mb, CAST(:p AS uuid[]), :desc, :st, :u) RETURNING id::text"),
        {"s": sid, "c": body.company_id, "role": body.role.strip(), "ctc": body.ctc_lpa, "loc": (body.location or "").strip() or None, "dd": body.drive_date,
         "ab": body.apply_by, "mc": body.min_cgpa, "mb": body.max_backlogs, "p": list(dict.fromkeys(body.programme_ids)), "desc": (body.description or "").strip() or None,
         "st": body.status, "u": principal.user_id})).scalar_one()
    d = await _drive_row(db, did)
    told = 0
    if d.status == "open":
        # Tell every eligible student (studying or graduated, in the programmes it is open to).
        rows = (await db.execute(text(
            "SELECT cs.student_id::text AS sid, s.user_id FROM college_students cs JOIN students s ON s.id = cs.student_id JOIN college_batches b ON b.id = cs.batch_id "
            "WHERE cs.status IN ('studying','graduated') AND s.user_id IS NOT NULL AND (cardinality(CAST(:p AS uuid[])) = 0 OR b.programme_id = ANY(CAST(:p AS uuid[])))"),
            {"p": list(d.programme_ids or [])})).all()
        users = [r.user_id for r in rows if (await _eligibility(db, d, r.sid))[0]]
        told = await notify_users(db, school_id=sid, user_ids=users, kind="placement", title=f"Placement drive: {d.company}, {d.role}",
                                  body=(f"CTC {float(d.ctc_lpa):g} LPA. " if d.ctc_lpa else "") + (f"Apply by {d.apply_by:%d %b}." if d.apply_by else "Apply from Placements."),
                                  reference_id=did, exclude=principal.user_id)
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.drive_created", entity_type="college_placement_drive",
                       entity_id=did, summary=f"{d.company}: {d.role} drive posted, {told} eligible students told")
    return {**_drive(d), "notified": told}


@router.put("/drives/{drive_id}")
async def edit_drive(drive_id: str, body: DriveIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    await _drive_row(db, drive_id)
    await _check_drive(db, body)
    await db.execute(text(
        "UPDATE college_placement_drives SET company_id = CAST(:c AS uuid), role = :role, ctc_lpa = :ctc, location = :loc, drive_date = :dd, apply_by = :ab, "
        "min_cgpa = :mc, max_backlogs = :mb, programme_ids = CAST(:p AS uuid[]), description = :desc, status = :st, updated_at = now() WHERE id = CAST(:i AS uuid)"),
        {"i": drive_id, "c": body.company_id, "role": body.role.strip(), "ctc": body.ctc_lpa, "loc": (body.location or "").strip() or None, "dd": body.drive_date,
         "ab": body.apply_by, "mc": body.min_cgpa, "mb": body.max_backlogs, "p": list(dict.fromkeys(body.programme_ids)),
         "desc": (body.description or "").strip() or None, "st": body.status})
    return _drive(await _drive_row(db, drive_id))


@router.get("/drives/{drive_id}")
async def drive_detail(drive_id: str, _: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    d = await _drive_row(db, drive_id)
    apps = (await db.execute(text(
        "SELECT a.id::text AS id, a.student_id::text AS sid, a.status, a.offer_ctc_lpa, a.remarks, a.created_at, s.first_name, s.last_name, s.admission_no, "
        "cs.university_reg_no AS reg, b.name AS batch, p.name AS programme FROM college_placement_apps a JOIN students s ON s.id = a.student_id "
        "LEFT JOIN college_students cs ON cs.student_id = a.student_id LEFT JOIN college_batches b ON b.id = cs.batch_id "
        "LEFT JOIN college_programmes p ON p.id = b.programme_id WHERE a.drive_id = CAST(:d AS uuid) ORDER BY a.created_at"), {"d": drive_id})).all()
    out = []
    for a in apps:
        rec = await _student_record(db, a.sid, published_only=True)
        out.append({"id": a.id, "student_id": a.sid, "name": f"{a.first_name} {a.last_name or ''}".strip(), "admission_no": a.admission_no,
                    "university_reg_no": a.reg, "batch": a.batch, "programme": a.programme, "cgpa": rec["cgpa"], "backlogs": len(rec["backlogs"]),
                    "status": a.status, "offer_ctc_lpa": _f(a.offer_ctc_lpa), "remarks": a.remarks, "applied_on": a.created_at.date().isoformat()})
    return {**_drive(d), "applications": out}


class AppUpdateIn(BaseModel):
    status: str = Field(pattern=r"^(applied|shortlisted|selected|rejected)$")
    offer_ctc_lpa: Decimal | None = Field(default=None, ge=0, le=1000)
    remarks: str | None = Field(default=None, max_length=300)


@router.patch("/applications/{app_id}")
async def update_application(app_id: str, body: AppUpdateIn, principal: Principal = Depends(_edit),
                             db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    a = (await db.execute(text(
        "SELECT a.status, a.drive_id::text AS drive_id, s.user_id, s.first_name, s.last_name FROM college_placement_apps a JOIN students s ON s.id = a.student_id "
        "WHERE a.id = CAST(:i AS uuid)"), {"i": app_id})).first()
    if a is None:
        raise NotFoundError("Application not found")
    if a.status == "withdrawn":
        raise ConflictError("The student withdrew this application")
    d = await _drive_row(db, a.drive_id)
    offer = body.offer_ctc_lpa if body.status == "selected" else None
    if body.status == "selected" and offer is None:
        offer = d.ctc_lpa
    await db.execute(text("UPDATE college_placement_apps SET status = :s, offer_ctc_lpa = :o, remarks = :r, updated_at = now() WHERE id = CAST(:i AS uuid)"),
                     {"s": body.status, "o": offer, "r": (body.remarks or "").strip() or None, "i": app_id})
    sid = active_school_id(principal)
    if body.status != a.status and a.user_id and body.status in ("shortlisted", "selected", "rejected"):
        words = {"shortlisted": "You are shortlisted", "selected": "You are selected", "rejected": "Not selected this time"}
        await notify_users(db, school_id=sid, user_ids=[a.user_id], kind="placement", title=f"{d.company}, {d.role}: {words[body.status]}",
                           body=(f"Offer: {float(offer):g} LPA." if body.status == "selected" and offer is not None else None), reference_id=a.drive_id, exclude=principal.user_id)
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.application_updated", entity_type="college_placement_app",
                       entity_id=app_id, summary=f"{a.first_name} {a.last_name or ''}: {d.company} {d.role} {a.status} → {body.status}")
    return {"id": app_id, "status": body.status, "offer_ctc_lpa": _f(offer)}


# --------------------------------------------------------------------------- report

@router.get("/report")
async def report(_: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Per batch: students, how many were placed, and the offers; and the companies that hired."""
    batches = (await db.execute(text(
        "SELECT b.id::text AS id, b.name, p.name AS programme, b.status, "
        "(SELECT count(*) FROM college_students cs WHERE cs.batch_id = b.id AND cs.status IN ('studying','graduated')) AS students "
        "FROM college_batches b JOIN college_programmes p ON p.id = b.programme_id ORDER BY b.start_year, p.name"))).all()
    offers = (await db.execute(text(
        "SELECT cs.batch_id::text AS bid, a.student_id::text AS sid, a.offer_ctc_lpa, c.name AS company FROM college_placement_apps a "
        "JOIN college_placement_drives d ON d.id = a.drive_id JOIN college_companies c ON c.id = d.company_id "
        "JOIN college_students cs ON cs.student_id = a.student_id WHERE a.status = 'selected'"))).all()
    out = []
    for b in batches:
        mine = [o for o in offers if o.bid == b.id]
        # A student's best offer is what they count as placed at.
        best: dict[str, float] = {}
        for o in mine:
            v = float(o.offer_ctc_lpa or 0)
            best[o.sid] = max(best.get(o.sid, 0), v)
        vals = [v for v in best.values() if v > 0]
        out.append({"batch_id": b.id, "batch": b.name, "programme": b.programme, "status": b.status, "students": b.students, "placed": len(best),
                    "placed_pct": round(len(best) / b.students * 100, 1) if b.students else None, "offers": len(mine),
                    "highest_lpa": max(vals) if vals else None, "average_lpa": round(sum(vals) / len(vals), 2) if vals else None,
                    "median_lpa": round(median(vals), 2) if vals else None})
    hirers: dict[str, int] = {}
    for o in offers:
        hirers[o.company] = hirers.get(o.company, 0) + 1
    return {"batches": [x for x in out if x["students"] or x["offers"]],
            "companies": [{"company": k, "offers": v} for k, v in sorted(hirers.items(), key=lambda kv: -kv[1])]}


# --------------------------------------------------------------------------- students

async def _me(principal: Principal, db: AsyncSession) -> str:
    sid = (await db.execute(text("SELECT id::text FROM students WHERE user_id = CAST(:u AS uuid) LIMIT 1"), {"u": str(principal.user_id)})).scalar_one_or_none() \
        if principal.user_id else None
    if sid is None:
        raise ForbiddenError("No student record is linked to this account")
    return sid


@router.get("/mine")
async def my_placements(principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Open drives (with whether this student may apply), and every application they have made."""
    sid = await _me(principal, db)
    mine = {r.did: r for r in (await db.execute(text(
        "SELECT drive_id::text AS did, id::text AS id, status, offer_ctc_lpa FROM college_placement_apps WHERE student_id = CAST(:s AS uuid)"), {"s": sid})).all()}
    rows = (await db.execute(text(_DRIVE + "WHERE d.status = 'open' OR d.id = ANY(CAST(:m AS uuid[])) ORDER BY COALESCE(d.apply_by, d.drive_date) NULLS LAST"),
                             {"m": list(mine)})).all()
    today = dt.date.today()
    facts: dict = {}
    out = []
    for d in rows:
        ok, why, facts = await _eligibility(db, d, sid)
        if ok and d.apply_by and d.apply_by < today:
            ok, why = False, "Applications closed"
        if ok and d.status != "open":
            ok, why = False, "Drive closed"
        a = mine.get(d.id)
        out.append({**_drive(d), "eligible": ok, "reason": why,
                    "application": None if a is None else {"id": a.id, "status": a.status, "offer_ctc_lpa": _f(a.offer_ctc_lpa)}})
    return {"me": facts, "drives": out}


@router.post("/drives/{drive_id}/apply", status_code=status.HTTP_201_CREATED)
async def apply(drive_id: str, principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    sid = await _me(principal, db)
    d = await _drive_row(db, drive_id)
    if d.status != "open" or (d.apply_by and d.apply_by < dt.date.today()):
        raise ValidationError("Applications for this drive are closed")
    ok, why, _ = await _eligibility(db, d, sid)
    if not ok:
        raise ValidationError(f"You cannot apply: {why}")
    prev = (await db.execute(text("SELECT id::text AS id, status FROM college_placement_apps WHERE drive_id = CAST(:d AS uuid) AND student_id = CAST(:s AS uuid)"),
                             {"d": drive_id, "s": sid})).first()
    if prev and prev.status != "withdrawn":
        raise ConflictError("You have already applied")
    if prev:
        await db.execute(text("UPDATE college_placement_apps SET status = 'applied', updated_at = now() WHERE id = CAST(:i AS uuid)"), {"i": prev.id})
        return {"id": prev.id, "status": "applied"}
    aid = (await db.execute(text("INSERT INTO college_placement_apps (school_id, drive_id, student_id) VALUES (:sc, CAST(:d AS uuid), CAST(:s AS uuid)) RETURNING id::text"),
                            {"sc": active_school_id(principal), "d": drive_id, "s": sid})).scalar_one()
    return {"id": aid, "status": "applied"}


@router.post("/drives/{drive_id}/withdraw")
async def withdraw(drive_id: str, principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    sid = await _me(principal, db)
    res = await db.execute(text(
        "UPDATE college_placement_apps SET status = 'withdrawn', updated_at = now() WHERE drive_id = CAST(:d AS uuid) AND student_id = CAST(:s AS uuid) "
        "AND status IN ('applied','shortlisted') RETURNING id"), {"d": drive_id, "s": sid})
    if res.first() is None:
        raise ConflictError("There is no open application to withdraw")
    return {"status": "withdrawn"}
