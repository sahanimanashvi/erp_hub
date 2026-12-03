"""College student grievances, after the UGC (Redress of Grievances of Students) Regulations, 2023.

A student lodges a grievance (admission, examination, fees, attendance, harassment,
discrimination…) and gets a reference number and the day a response is due. The
Student Grievance Redressal Committee — staff the principal names, school_settings
"college_grievance" — is told, and its members and the principal handle it from their
portals: acknowledge and assign it, write back, resolve or reject it with reasons.
The student answers in the same thread, accepts the outcome (closing it) or appeals.
Everything said and every change of status is kept, in order.
"""

from __future__ import annotations

import datetime as dt
import json
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common.audit import record_audit
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError, ValidationError
from skolar_common.notify import notify_users
from skolar_common.rbac import Permission, Principal
from skolar_common.teacher_scope import my_staff_id
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require

router = APIRouter(prefix="/api/erp/college/grievances", tags=["college-grievances"])

_edit = require(Permission.ERP_MANAGE)

CATEGORIES = {
    "admission": "Admission", "examination": "Examination & evaluation", "fees": "Fees & refunds", "attendance": "Attendance",
    "academic": "Teaching & academics", "harassment": "Harassment or ragging", "discrimination": "Discrimination",
    "facilities": "Facilities & hostel", "scholarship": "Scholarship", "other": "Other",
}
OPEN = ("submitted", "under_review", "appealed")


async def grievance_settings(db: AsyncSession) -> dict:
    v = (await db.execute(text("SELECT value FROM school_settings WHERE key = 'college_grievance' LIMIT 1"))).scalar_one_or_none()
    out = {"committee_staff_ids": [], "response_days": 15}
    if isinstance(v, dict):
        if isinstance(v.get("committee_staff_ids"), list):
            out["committee_staff_ids"] = [str(x) for x in v["committee_staff_ids"]]
        if isinstance(v.get("response_days"), int):
            out["response_days"] = v["response_days"]
    return out


async def _manager(principal: Principal, db: AsyncSession) -> tuple[bool, str | None]:
    """Whether the caller handles grievances (the principal and office, or a committee member), and their staff id."""
    staff_id = await my_staff_id(principal, db)
    if principal.has(Permission.ERP_MANAGE):
        return True, staff_id
    s = await grievance_settings(db)
    return (staff_id is not None and staff_id in s["committee_staff_ids"]), staff_id


async def _require_manager(principal: Principal, db: AsyncSession) -> str | None:
    ok, staff_id = await _manager(principal, db)
    if not ok:
        raise ForbiddenError("Only the grievance committee and the principal handle grievances")
    return staff_id


async def _my_student(principal: Principal, db: AsyncSession) -> Any:
    row = (await db.execute(text("SELECT id::text AS id, first_name, last_name FROM students WHERE user_id = CAST(:u AS uuid) LIMIT 1"),
                            {"u": str(principal.user_id)})).first() if principal.user_id else None
    if row is None:
        raise ForbiddenError("No student record is linked to this account")
    return row


# --------------------------------------------------------------------------- settings

@router.get("/settings")
async def get_settings(principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    await _require_manager(principal, db)
    s = await grievance_settings(db)
    names = {r.id: f"{r.first_name} {r.last_name or ''}".strip() for r in (await db.execute(text(
        "SELECT id::text AS id, first_name, last_name FROM staff WHERE id = ANY(CAST(:i AS uuid[]))"), {"i": s["committee_staff_ids"]})).all()}
    return {**s, "committee": [{"id": i, "name": names.get(i, "Former staff")} for i in s["committee_staff_ids"]],
            "categories": [{"key": k, "label": v} for k, v in CATEGORIES.items()]}


class SettingsIn(BaseModel):
    committee_staff_ids: list[str] = Field(max_length=20)
    response_days: int = Field(ge=1, le=90)


@router.put("/settings")
async def put_settings(body: SettingsIn, principal: Principal = Depends(_edit), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    ids = list(dict.fromkeys(body.committee_staff_ids))
    if ids and (await db.execute(text("SELECT count(*) FROM staff WHERE id = ANY(CAST(:i AS uuid[])) AND status = 'active'"), {"i": ids})).scalar_one() != len(ids):
        raise ValidationError("Only active staff can sit on the committee")
    sid = active_school_id(principal)
    await db.execute(text(
        "INSERT INTO school_settings (school_id, key, value, updated_by) VALUES (:s, 'college_grievance', CAST(:v AS jsonb), :u) "
        "ON CONFLICT (school_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()"),
        {"s": sid, "v": json.dumps({"committee_staff_ids": ids, "response_days": body.response_days}), "u": principal.user_id})
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action="college.grievance_committee", entity_type="school_settings",
                       summary=f"Grievance committee: {len(ids)} members, response within {body.response_days} days")
    return await get_settings(principal, db)


# --------------------------------------------------------------------------- reading

_SQL = ("SELECT g.id::text AS id, g.ref_no, g.student_id::text AS student_id, s.first_name, s.last_name, s.admission_no, s.user_id AS student_user, "
        "g.category, g.subject, g.description, g.status, g.assigned_staff_id::text AS assigned_staff_id, st.first_name AS a_first, st.last_name AS a_last, "
        "g.due_on, g.resolution, g.resolved_at, g.appeal_reason, g.created_at, b.name AS batch, p.name AS programme "
        "FROM college_grievances g JOIN students s ON s.id = g.student_id LEFT JOIN staff st ON st.id = g.assigned_staff_id "
        "LEFT JOIN college_students cs ON cs.student_id = g.student_id LEFT JOIN college_batches b ON b.id = cs.batch_id "
        "LEFT JOIN college_programmes p ON p.id = b.programme_id ")


def _out(r: Any, updates: list[dict] | None = None) -> dict:
    today = dt.date.today()
    return {"id": r.id, "ref_no": r.ref_no, "student_id": r.student_id, "student": f"{r.first_name} {r.last_name or ''}".strip(), "admission_no": r.admission_no,
            "programme": r.programme, "batch": r.batch, "category": r.category, "category_label": CATEGORIES.get(r.category, r.category), "subject": r.subject,
            "description": r.description, "status": r.status, "assigned_staff_id": r.assigned_staff_id,
            "assigned_to": f"{r.a_first} {r.a_last or ''}".strip() if r.a_first else None, "due_on": r.due_on.isoformat(),
            "overdue": r.status in OPEN and r.due_on < today, "resolution": r.resolution, "appeal_reason": r.appeal_reason,
            "lodged_on": r.created_at.date().isoformat(), "resolved_on": r.resolved_at.date().isoformat() if r.resolved_at else None,
            "days_open": ((r.resolved_at.date() if r.resolved_at else today) - r.created_at.date()).days, "updates": updates}


async def _row(db: AsyncSession, gid: str) -> Any:
    r = (await db.execute(text(_SQL + "WHERE g.id = CAST(:i AS uuid)"), {"i": gid})).first()
    if r is None:
        raise NotFoundError("Grievance not found")
    return r


async def _updates(db: AsyncSession, gid: str) -> list[dict]:
    rows = (await db.execute(text(
        "SELECT author_name, by_role, message, status, created_at FROM college_grievance_updates WHERE grievance_id = CAST(:g AS uuid) ORDER BY created_at, id"),
        {"g": gid})).all()
    return [{"by": r.author_name, "by_role": r.by_role, "message": r.message, "status": r.status, "at": r.created_at.isoformat()} for r in rows]


@router.get("/role")
async def my_role(principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """Whether the caller handles grievances: the staff portal shows the desk only to committee members."""
    ok, _ = await _manager(principal, db)
    return {"manager": ok}


@router.get("")
async def list_grievances(status_: str | None = Query(default=None, alias="status"), principal: Principal = Depends(current_principal),
                          db: AsyncSession = Depends(get_tenant_db, scope="function")) -> list[dict]:
    await _require_manager(principal, db)
    rows = (await db.execute(text(_SQL + "WHERE (CAST(:s AS text) IS NULL OR g.status = CAST(:s AS text)) "
                                  "ORDER BY (g.status IN ('submitted','under_review','appealed')) DESC, g.due_on, g.created_at"), {"s": status_})).all()
    return [_out(r) for r in rows]


@router.get("/report")
async def report(principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    await _require_manager(principal, db)
    rows = [_out(r) for r in (await db.execute(text(_SQL))).all()]
    done = [r for r in rows if r["resolved_on"]]
    return {"received": len(rows), "open": sum(1 for r in rows if r["status"] in OPEN), "overdue": sum(1 for r in rows if r["overdue"]),
            "resolved": sum(1 for r in rows if r["status"] == "resolved"), "rejected": sum(1 for r in rows if r["status"] == "rejected"),
            "closed": sum(1 for r in rows if r["status"] == "closed"),
            "appealed": sum(1 for r in rows if r["appeal_reason"]),
            "average_days": round(sum(r["days_open"] for r in done) / len(done), 1) if done else None,
            "by_category": [{"category": CATEGORIES[k], "count": n} for k in CATEGORIES if (n := sum(1 for r in rows if r["category"] == k))]}


@router.get("/mine")
async def my_grievances(principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    me = await _my_student(principal, db)
    rows = (await db.execute(text(_SQL + "WHERE g.student_id = CAST(:s AS uuid) ORDER BY g.created_at DESC"), {"s": me.id})).all()
    s = await grievance_settings(db)
    return {"response_days": s["response_days"], "categories": [{"key": k, "label": v} for k, v in CATEGORIES.items()],
            "grievances": [_out(r, await _updates(db, r.id)) for r in rows]}


@router.get("/{grievance_id}")
async def get_grievance(grievance_id: str, principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    r = await _row(db, grievance_id)
    ok, _ = await _manager(principal, db)
    if not ok and (principal.user_id is None or str(r.student_user) != str(principal.user_id)):
        raise NotFoundError("Grievance not found")
    return _out(r, await _updates(db, grievance_id))


# --------------------------------------------------------------------------- the student

class LodgeIn(BaseModel):
    category: str
    subject: str = Field(min_length=5, max_length=200)
    description: str = Field(min_length=20, max_length=5000)


async def _note(db: AsyncSession, school_id, gid: str, principal: Principal, by: str, message: str | None, new_status: str | None) -> None:
    name = (await db.execute(text("SELECT full_name FROM users WHERE id = CAST(:u AS uuid)"), {"u": str(principal.user_id)})).scalar_one_or_none() \
        if principal.user_id else None
    await db.execute(text(
        "INSERT INTO college_grievance_updates (school_id, grievance_id, author_user_id, author_name, by_role, message, status) "
        "VALUES (:s, CAST(:g AS uuid), :u, :n, :b, :m, :st)"),
        {"s": school_id, "g": gid, "u": principal.user_id, "n": name or ("Student" if by == "student" else "Grievance committee"), "b": by,
         "m": (message or "").strip() or None, "st": new_status})


async def _committee_users(db: AsyncSession, extra_staff: str | None = None) -> list[str]:
    s = await grievance_settings(db)
    ids = s["committee_staff_ids"] + ([extra_staff] if extra_staff else [])
    rows = (await db.execute(text("SELECT user_id::text FROM staff WHERE id = ANY(CAST(:i AS uuid[])) AND user_id IS NOT NULL"), {"i": ids})).scalars().all()
    return list(rows)


@router.post("", status_code=status.HTTP_201_CREATED)
async def lodge(body: LodgeIn, principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    if body.category not in CATEGORIES:
        raise ValidationError("Choose a category")
    me = await _my_student(principal, db)
    sid = active_school_id(principal)
    s = await grievance_settings(db)
    year = dt.date.today().year
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"grievance-no:{sid}:{year}"})
    n = (await db.execute(text("SELECT count(*) FROM college_grievances WHERE ref_no LIKE :p"), {"p": f"GRV-{year}-%"})).scalar_one() + 1
    ref = f"GRV-{year}-{n:04d}"
    gid = (await db.execute(text(
        "INSERT INTO college_grievances (school_id, ref_no, student_id, category, subject, description, due_on) "
        "VALUES (:sc, :r, CAST(:st AS uuid), :c, :su, :d, :due) RETURNING id::text"),
        {"sc": sid, "r": ref, "st": me.id, "c": body.category, "su": body.subject.strip(), "d": body.description.strip(),
         "due": dt.date.today() + dt.timedelta(days=s["response_days"])})).scalar_one()
    await _note(db, sid, gid, principal, "student", None, "submitted")
    await notify_users(db, school_id=sid, user_ids=await _committee_users(db), kind="grievance", title=f"New grievance {ref}: {CATEGORIES[body.category]}",
                       body=body.subject.strip(), reference_id=gid, exclude=principal.user_id)
    return _out(await _row(db, gid), await _updates(db, gid))


class ReplyIn(BaseModel):
    message: str = Field(min_length=2, max_length=3000)


@router.post("/{grievance_id}/reply")
async def reply(grievance_id: str, body: ReplyIn, principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    r = await _row(db, grievance_id)
    ok, _ = await _manager(principal, db)
    owner = principal.user_id is not None and str(r.student_user) == str(principal.user_id)
    if not (ok or owner):
        raise NotFoundError("Grievance not found")
    if r.status == "closed":
        raise ConflictError("This grievance is closed")
    sid = active_school_id(principal)
    by = "student" if owner and not ok else "committee"
    await _note(db, sid, grievance_id, principal, by, body.message, None)
    to = await _committee_users(db, r.assigned_staff_id) if by == "student" else ([str(r.student_user)] if r.student_user else [])
    await notify_users(db, school_id=sid, user_ids=to, kind="grievance", title=f"{r.ref_no}: new message", body=body.message[:140], reference_id=grievance_id,
                       exclude=principal.user_id)
    return _out(await _row(db, grievance_id), await _updates(db, grievance_id))


class AppealIn(BaseModel):
    reason: str = Field(min_length=10, max_length=3000)


@router.post("/{grievance_id}/appeal")
async def appeal(grievance_id: str, body: AppealIn, principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """The student does not accept the outcome: it goes back to the committee (and the principal) as an appeal."""
    r = await _row(db, grievance_id)
    if principal.user_id is None or str(r.student_user) != str(principal.user_id):
        raise NotFoundError("Grievance not found")
    if r.status not in ("resolved", "rejected"):
        raise ConflictError("Only a resolved or rejected grievance can be appealed")
    if r.appeal_reason:
        raise ConflictError("This grievance has been appealed already")
    sid = active_school_id(principal)
    s = await grievance_settings(db)
    await db.execute(text(
        "UPDATE college_grievances SET status = 'appealed', appeal_reason = :a, resolved_at = NULL, due_on = :due, updated_at = now() WHERE id = CAST(:i AS uuid)"),
        {"a": body.reason.strip(), "due": dt.date.today() + dt.timedelta(days=s["response_days"]), "i": grievance_id})
    await _note(db, sid, grievance_id, principal, "student", body.reason, "appealed")
    await notify_users(db, school_id=sid, user_ids=await _committee_users(db, r.assigned_staff_id), kind="grievance", title=f"{r.ref_no} appealed",
                       body=body.reason[:140], reference_id=grievance_id, exclude=principal.user_id)
    return _out(await _row(db, grievance_id), await _updates(db, grievance_id))


@router.post("/{grievance_id}/accept")
async def accept(grievance_id: str, principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    """The student accepts the outcome, which closes the grievance."""
    r = await _row(db, grievance_id)
    if principal.user_id is None or str(r.student_user) != str(principal.user_id):
        raise NotFoundError("Grievance not found")
    if r.status not in ("resolved", "rejected"):
        raise ConflictError("There is no outcome to accept yet")
    await db.execute(text("UPDATE college_grievances SET status = 'closed', updated_at = now() WHERE id = CAST(:i AS uuid)"), {"i": grievance_id})
    await _note(db, active_school_id(principal), grievance_id, principal, "student", "Outcome accepted", "closed")
    return _out(await _row(db, grievance_id), await _updates(db, grievance_id))


# --------------------------------------------------------------------------- the committee

class ActionIn(BaseModel):
    action: str = Field(pattern=r"^(acknowledge|assign|resolve|reject)$")
    staff_id: str | None = None
    message: str | None = Field(default=None, max_length=3000)


@router.post("/{grievance_id}/action")
async def act(grievance_id: str, body: ActionIn, principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_tenant_db, scope="function")) -> dict:
    my_staff = await _require_manager(principal, db)
    r = await _row(db, grievance_id)
    if r.status not in OPEN:
        raise ConflictError(f"This grievance is {r.status.replace('_', ' ')}")
    sid = active_school_id(principal)
    msg = (body.message or "").strip()
    if body.action in ("resolve", "reject") and len(msg) < 10:
        raise ValidationError("Write the outcome and its reasons for the student")
    if body.action == "acknowledge":
        await db.execute(text("UPDATE college_grievances SET status = 'under_review', assigned_staff_id = COALESCE(assigned_staff_id, CAST(:me AS uuid)), "
                              "updated_at = now() WHERE id = CAST(:i AS uuid)"), {"me": my_staff, "i": grievance_id})
        new, title = "under_review", f"{r.ref_no} is under review"
    elif body.action == "assign":
        s = await grievance_settings(db)
        if not body.staff_id or body.staff_id not in s["committee_staff_ids"]:
            raise ValidationError("Assign it to a member of the grievance committee")
        await db.execute(text("UPDATE college_grievances SET status = CASE WHEN status = 'submitted' THEN 'under_review' ELSE status END, "
                              "assigned_staff_id = CAST(:a AS uuid), updated_at = now() WHERE id = CAST(:i AS uuid)"), {"a": body.staff_id, "i": grievance_id})
        new, title = None, f"{r.ref_no} assigned"
        await notify_users(db, school_id=sid, user_ids=await _committee_users(db, body.staff_id), kind="grievance", title=f"{r.ref_no} assigned to you",
                           body=r.subject, reference_id=grievance_id, exclude=principal.user_id)
    else:
        new = "resolved" if body.action == "resolve" else "rejected"
        await db.execute(text("UPDATE college_grievances SET status = :st, resolution = :m, resolved_at = now(), updated_at = now() WHERE id = CAST(:i AS uuid)"),
                         {"st": new, "m": msg, "i": grievance_id})
        title = f"{r.ref_no} {new}"
    await _note(db, sid, grievance_id, principal, "committee", msg or None, new)
    if r.student_user and body.action != "assign":
        await notify_users(db, school_id=sid, user_ids=[str(r.student_user)], kind="grievance", title=title, body=msg[:140] or None,
                           reference_id=grievance_id, exclude=principal.user_id)
    await record_audit(db, school_id=sid, actor_user_id=principal.user_id, action=f"college.grievance_{body.action}", entity_type="college_grievance",
                       entity_id=grievance_id, summary=f"{r.ref_no}: {body.action}")
    return _out(await _row(db, grievance_id), await _updates(db, grievance_id))
