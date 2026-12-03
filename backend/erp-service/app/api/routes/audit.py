"""Audit trail — the principal's 'who changed what' log across sensitive writes."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_tenant_db, require

router = APIRouter(prefix="/api/erp/audit", tags=["audit"])

_read = require(Permission.ERP_MANAGE)


@router.get("", response_model=list[dict])
async def list_audit(
    action: str | None = None,
    limit: int = 200,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """Recent audit events, newest first, with the actor's email resolved."""
    # Scoped to the token's school explicitly as well as by RLS (0042): a log of
    # who changed what is exactly the thing another school must never see.
    sql = (
        "SELECT a.id, a.action, a.entity_type, a.entity_id::text, a.summary, a.created_at, "
        "u.email AS actor_email FROM audit_events a "
        "LEFT JOIN users u ON u.id = a.actor_user_id "
        "WHERE a.school_id = :school_id"
    )
    params: dict = {"lim": min(max(limit, 1), 500), "school_id": str(principal.school_id)}
    if action:
        sql += " AND a.action = :act"
        params["act"] = action
    sql += " ORDER BY a.created_at DESC LIMIT :lim"
    rows = (await db.execute(text(sql), params)).all()
    return [{
        "id": str(r.id), "action": r.action, "entity_type": r.entity_type, "entity_id": r.entity_id,
        "summary": r.summary, "actor_email": r.actor_email,
        "created_at": r.created_at.isoformat() if r.created_at else None,
    } for r in rows]
