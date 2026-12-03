"""Families asking the office about a child's bus (Parent BUG-084).

Two requests, on the leave-request pattern: the parent files one, the office
approves or declines it, and the parent sees what was decided.

* ``change_stop`` — board at another stop on the same route, from a date.
* ``stop_service`` — stop using school transport, from a date.

Approving one does what was asked: the child's boarding stop moves, or their
seat on the route is given up (as Unassign does; bills already raised are left
for the office to cancel, the same rule). Kept as module records
(``transport-requests``), so no table was needed.
"""

from __future__ import annotations

import uuid
from datetime import date as date_cls, datetime, timezone

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from skolar_common.exceptions import AppError, NotFoundError, ValidationError
from skolar_common.notify import guardians_of_student, notify_users
from skolar_common.rbac import Permission, Principal
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.models import ModuleRecord, TransportAssignment, TransportRoute
from app.school_clock import school_now
from app.transport_rules import check_boarding_stop

router = APIRouter(prefix="/api/erp/transport/requests", tags=["transport"])

_manage = require(Permission.ERP_MANAGE)

MODULE = "transport-requests"
KINDS = {"change_stop": "Change of stop", "stop_service": "Stop using school transport"}


class TransportRequestIn(BaseModel):
    student_id: str
    kind: str = Field(pattern=r"^(change_stop|stop_service)$")
    new_stop: str | None = Field(default=None, max_length=128)
    from_date: date_cls
    reason: str = Field(min_length=3, max_length=300)


class TransportDecisionIn(BaseModel):
    status: str = Field(pattern=r"^(approved|declined)$")
    note: str | None = Field(default=None, max_length=300)


def request_dates_problem(start: date_cls, today: date_cls) -> str | None:
    if start < today:
        return "Choose a date from today onwards."
    if (start - today).days > 90:
        return "Choose a date within the next three months."
    return None


def _out(r: ModuleRecord) -> dict:
    d = r.data or {}
    return {"id": str(r.id), "created_at": r.created_at.isoformat() if getattr(r, "created_at", None) else None,
            "kind_label": KINDS.get(str(d.get("kind")), str(d.get("kind"))), **d}


async def _my_child(db: AsyncSession, principal: Principal, student_id: str):
    if principal.user_id is None:
        raise NotFoundError("Child not found")
    row = (await db.execute(text(
        "SELECT st.id, st.first_name, st.last_name FROM students st "
        "JOIN student_guardians sg ON sg.student_id = st.id JOIN guardians g ON g.id = sg.guardian_id "
        "WHERE g.user_id = :u AND st.id::text = :s LIMIT 1"
    ), {"u": str(principal.user_id), "s": student_id})).first()
    if row is None:
        raise NotFoundError("Child not found")
    return row


@router.post("/mine", status_code=status.HTTP_201_CREATED)
async def file_request(
    body: TransportRequestIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    child = await _my_child(db, principal, body.student_id)
    assign = (await db.execute(select(TransportAssignment).where(TransportAssignment.student_id == child.id))).scalar_one_or_none()
    if assign is None:
        raise ValidationError("This child is not on a school bus route. Ask the office to add them.")
    route = (await db.execute(select(TransportRoute).where(TransportRoute.id == assign.route_id))).scalar_one_or_none()
    why = request_dates_problem(body.from_date, school_now().date())
    if why:
        raise ValidationError(why)
    new_stop = None
    if body.kind == "change_stop":
        if not (body.new_stop or "").strip():
            raise ValidationError("Choose the stop to board at.")
        new_stop = check_boarding_stop(route.stops if route else [], body.new_stop)
        if new_stop == assign.stop_name:
            raise ValidationError(f"{child.first_name} already boards at {new_stop}.")
    pending = [r for r in (await db.execute(select(ModuleRecord).where(ModuleRecord.module == MODULE))).scalars()
               if (r.data or {}).get("student_id") == str(child.id) and (r.data or {}).get("status") == "pending"]
    if pending:
        raise ValidationError("There is already a transport request for this child waiting for the office.")
    name = f"{child.first_name} {child.last_name or ''}".strip()
    row = ModuleRecord(school_id=active_school_id(principal), module=MODULE, created_by=principal.user_id, data={
        "student_id": str(child.id), "student_name": name, "kind": body.kind,
        "route_id": str(assign.route_id), "route_name": route.name if route else None,
        "current_stop": assign.stop_name, "new_stop": new_stop, "from_date": body.from_date.isoformat(),
        "reason": " ".join(body.reason.split()), "status": "pending", "requested_by": str(principal.user_id),
    })
    db.add(row)
    await db.flush()
    office = [str(r.user_id) for r in (await db.execute(text(
        "SELECT user_id FROM memberships WHERE school_id = CAST(:s AS uuid) AND role = 'principal' AND status = 'active'"
    ), {"s": str(active_school_id(principal))})).all() if r.user_id]
    if office:
        await notify_users(db, school_id=active_school_id(principal), user_ids=office, kind="transport",
                           title=f"Transport request for {name}",
                           body=f"{KINDS[body.kind]}{f' to {new_stop}' if new_stop else ''} from {body.from_date:%d %b %Y}.",
                           reference_id=row.id, exclude=principal.user_id)
    out = _out(row)
    await db.commit()
    return out


@router.get("/mine")
async def my_requests(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """The caller's own requests, newest first."""
    rows = [r for r in (await db.execute(select(ModuleRecord).where(ModuleRecord.module == MODULE))).scalars()
            if (r.data or {}).get("requested_by") == str(principal.user_id)]
    return [_out(r) for r in sorted(rows, key=lambda r: r.created_at or datetime.min.replace(tzinfo=timezone.utc), reverse=True)]


@router.get("")
async def all_requests(
    status_filter: str | None = Query(None, alias="status"),
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """The school's transport requests, for the office to work through."""
    rows = list((await db.execute(select(ModuleRecord).where(ModuleRecord.module == MODULE))).scalars())
    if status_filter:
        rows = [r for r in rows if (r.data or {}).get("status") == status_filter]
    return [_out(r) for r in sorted(rows, key=lambda r: r.created_at or datetime.min.replace(tzinfo=timezone.utc), reverse=True)]


@router.patch("/{request_id}")
async def decide(
    request_id: str,
    body: TransportDecisionIn,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Approve (and carry out) or decline a family's request; the family is told."""
    try:
        rid = uuid.UUID(request_id)
    except ValueError:
        raise NotFoundError("Request not found") from None
    row = (await db.execute(select(ModuleRecord).where(ModuleRecord.id == rid, ModuleRecord.module == MODULE))).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Request not found")
    data = dict(row.data or {})
    if data.get("status") != "pending":
        raise AppError("This request has already been decided.")
    if body.status == "approved":
        sid = uuid.UUID(str(data["student_id"]))
        assign = (await db.execute(select(TransportAssignment).where(TransportAssignment.student_id == sid))).scalar_one_or_none()
        if assign is None:
            raise AppError("The child is no longer on a route; decline this request instead.")
        if data.get("kind") == "change_stop":
            route = (await db.execute(select(TransportRoute).where(TransportRoute.id == assign.route_id))).scalar_one_or_none()
            assign.stop_name = check_boarding_stop(route.stops if route else [], data.get("new_stop"))
        else:
            await db.execute(delete(TransportAssignment).where(TransportAssignment.student_id == sid))
    data.update(status=body.status, decision_note=(body.note or "").strip() or None,
                decided_by=str(principal.user_id), decided_at=datetime.now(timezone.utc).isoformat())
    row.data = data
    family = await guardians_of_student(db, data["student_id"])
    if family:
        await notify_users(db, school_id=active_school_id(principal), user_ids=family, kind="transport",
                           title=f"Transport request {'approved' if body.status == 'approved' else 'declined'}",
                           body=f"{KINDS.get(data.get('kind'), 'Request')} for {data.get('student_name')}"
                                + (f": {data['decision_note']}" if data.get("decision_note") else "."),
                           reference_id=row.id, exclude=principal.user_id)
    out = _out(row)
    await db.commit()
    return out
