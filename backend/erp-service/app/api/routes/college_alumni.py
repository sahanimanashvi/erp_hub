"""College alumni: every graduate of the college, and what is known of them since.

A student becomes an alumnus when their batch graduates (college_students.status
'graduated'). The office keeps each one's contact and what they do now — employed,
higher studies, business — and graduates, who keep their login, update their own
record and say whether the college may contact them. The directory filters by batch
and occupation and exports for an alumni meet; a message goes to the alumni who agreed
to be contacted and can sign in. The summary (how many are placed or studying further)
feeds the placement report and NAAC.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import ForbiddenError, NotFoundError, ValidationError
from skolar_common.notify import notify_users
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require

router = APIRouter(prefix="/api/erp/college/alumni", tags=["college-alumni"])

_view = require(Permission.ERP_READ)
_edit = require(Permission.ERP_MANAGE)

OCCUPATIONS = {"employed": "Employed", "higher_studies": "Higher studies", "business": "Own business", "other": "Other"}

_SQL = ("SELECT s.id::text AS student_id, s.first_name, s.last_name, s.admission_no, s.user_id, cs.university_reg_no AS reg, b.id::text AS batch_id, "
        "b.name AS batch, b.end_year, p.name AS programme, a.email, a.phone, a.city, a.occupation, a.organisation, a.designation, a.linkedin, "
        "COALESCE(a.consent, false) AS consent, COALESCE(a.updated_by_self, false) AS updated_by_self, a.updated_at "
        "FROM college_students cs JOIN students s ON s.id = cs.student_id JOIN college_batches b ON b.id = cs.batch_id "
        "JOIN college_programmes p ON p.id = b.programme_id LEFT JOIN college_alumni a ON a.student_id = cs.student_id WHERE cs.status = 'graduated' ")


def _out(r: Any) -> dict:
    return {"student_id": r.student_id, "name": f"{r.first_name} {r.last_name or ''}".strip(), "admission_no": r.admission_no, "university_reg_no": r.reg,
            "batch_id": r.batch_id, "batch": r.batch, "graduated": r.end_year, "programme": r.programme, "email": r.email, "phone": r.phone, "city": r.city,
            "occupation": r.occupation, "occupation_label": OCCUPATIONS.get(r.occupation or "", None), "organisation": r.organisation,
            "designation": r.designation, "linkedin": r.linkedin, "consent": r.consent, "updated_by_self": r.updated_by_self, "can_sign_in": r.user_id is not None,
            "updated_on": r.updated_at.date().isoformat() if r.updated_at else None}


@router.get("")
async def directory(batch_id: str | None = None, occupation: str | None = None, q: str | None = Query(default=None, max_length=80),
                    _: Principal = Depends(_view), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    rows = (await db.execute(text(
        _SQL + "AND (CAST(:b AS uuid) IS NULL OR cs.batch_id = CAST(:b AS uuid)) "
        "AND (CAST(:o AS text) IS NULL OR a.occupation = CAST(:o AS text) OR (CAST(:o AS text) = 'unknown' AND a.occupation IS NULL)) "
        "AND (CAST(:q AS text) IS NULL OR (s.first_name || ' ' || COALESCE(s.last_name, '') || ' ' || COALESCE(a.organisation, '') || ' ' || COALESCE(a.city, '')) ILIKE '%' || CAST(:q AS text) || '%') "
        "ORDER BY b.end_year DESC, p.name, s.first_name"), {"b": batch_id, "o": occupation, "q": (q or "").strip() or None})).all()
    alumni = [_out(r) for r in rows]
    everyone = [_out(r) for r in (await db.execute(text(_SQL))).all()]
    n = len(everyone)
    known = [a for a in everyone if a["occupation"]]
    batches = (await db.execute(text(
        "SELECT DISTINCT b.id::text AS id, b.name, b.end_year FROM college_batches b JOIN college_students cs ON cs.batch_id = b.id AND cs.status = 'graduated' "
        "ORDER BY b.end_year DESC, b.name"))).all()
    return {"alumni": alumni, "batches": [{"id": b.id, "name": b.name} for b in batches],
            "summary": {"alumni": n, "known": len(known), "consent": sum(1 for a in everyone if a["consent"]),
                        **{k: sum(1 for a in known if a["occupation"] == k) for k in OCCUPATIONS}}}


class AlumnusIn(BaseModel):
    email: str | None = Field(default=None, max_length=160)
    phone: str | None = Field(default=None, max_length=30)
    city: str | None = Field(default=None, max_length=120)
    occupation: str | None = Field(default=None, pattern=r"^(employed|higher_studies|business|other)$")
    organisation: str | None = Field(default=None, max_length=200)
    designation: str | None = Field(default=None, max_length=160)
    linkedin: str | None = Field(default=None, max_length=240)
    consent: bool = False


async def _save(db: AsyncSession, school_id, student_id: str, body: AlumnusIn, by_self: bool) -> None:
    d = {k: (v.strip() or None) if isinstance(v, str) else v for k, v in body.model_dump().items()}
    if d["email"] and "@" not in d["email"]:
        raise ValidationError("That email address does not look right")
    await db.execute(text(
        "INSERT INTO college_alumni (student_id, school_id, email, phone, city, occupation, organisation, designation, linkedin, consent, updated_by_self) "
        "VALUES (CAST(:s AS uuid), :sc, :email, :phone, :city, :occupation, :organisation, :designation, :linkedin, :consent, :self) "
        "ON CONFLICT (student_id) DO UPDATE SET email = EXCLUDED.email, phone = EXCLUDED.phone, city = EXCLUDED.city, occupation = EXCLUDED.occupation, "
        "organisation = EXCLUDED.organisation, designation = EXCLUDED.designation, linkedin = EXCLUDED.linkedin, consent = EXCLUDED.consent, "
        "updated_by_self = EXCLUDED.updated_by_self, updated_at = now()"), {"s": student_id, "sc": school_id, "self": by_self, **d})


async def _one(db: AsyncSession, student_id: str) -> Any:
    r = (await db.execute(text(_SQL + "AND cs.student_id = CAST(:s AS uuid)"), {"s": student_id})).first()
    if r is None:
        raise NotFoundError("Not an alumnus of the college")
    return r


@router.put("/records/{student_id}")
async def update(student_id: str, body: AlumnusIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    r = await _one(db, student_id)
    sid = active_school_id(principal)
    await _save(db, sid, student_id, body, False)
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.alumnus_updated", entity_type="student",
                       entity_id=student_id, summary=f"Alumni record of {r.first_name} {r.last_name or ''} updated")
    return _out(await _one(db, student_id))


class MessageIn(BaseModel):
    title: str = Field(min_length=3, max_length=160)
    body: str = Field(min_length=5, max_length=2000)
    batch_id: str | None = None


@router.post("/message")
async def message(body: MessageIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Write to the alumni who agreed to be contacted: in the app for those who can sign in; the rest are listed by email."""
    rows = [_out(r) for r in (await db.execute(text(_SQL + "AND COALESCE(a.consent, false) AND (CAST(:b AS uuid) IS NULL OR cs.batch_id = CAST(:b AS uuid))"),
                                               {"b": body.batch_id})).all()]
    if not rows:
        raise ValidationError("No alumni have agreed to be contacted" + (" in that batch" if body.batch_id else ""))
    users = (await db.execute(text("SELECT user_id::text FROM students WHERE id = ANY(CAST(:i AS uuid[])) AND user_id IS NOT NULL"),
                              {"i": [a["student_id"] for a in rows]})).scalars().all()
    sid = active_school_id(principal)
    sent = await notify_users(db, school_id=sid, user_ids=users, kind="alumni", title=body.title.strip(), body=body.body.strip(), exclude=principal.user_id)
    offline = [a for a in rows if not a["can_sign_in"]]
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.alumni_message", entity_type="college_alumni",
                       summary=f"\"{body.title.strip()}\" to {sent} alumni in the app; {len(offline)} by email")
    return {"in_app": sent, "by_email": [{"name": a["name"], "email": a["email"]} for a in offline if a["email"]],
            "unreachable": sum(1 for a in offline if not a["email"])}


# --------------------------------------------------------------------------- the graduate

async def _me(principal: Principal, db: AsyncSession) -> str:
    sid = (await db.execute(text("SELECT id::text FROM students WHERE user_id = CAST(:u AS uuid) LIMIT 1"), {"u": str(principal.user_id)})).scalar_one_or_none() \
        if principal.user_id else None
    if sid is None:
        raise ForbiddenError("No student record is linked to this account")
    return sid


@router.get("/me")
async def my_record(principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    sid = await _me(principal, db)
    r = (await db.execute(text(_SQL + "AND cs.student_id = CAST(:s AS uuid)"), {"s": sid})).first()
    return {"graduated": r is not None, "record": _out(r) if r else None,
            "occupations": [{"key": k, "label": v} for k, v in OCCUPATIONS.items()]}


@router.put("/me")
async def update_mine(body: AlumnusIn, principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    sid = await _me(principal, db)
    await _one(db, sid)
    await _save(db, active_school_id(principal), sid, body, True)
    return _out(await _one(db, sid))
