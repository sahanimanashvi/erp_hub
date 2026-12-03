"""Audit trail.

A single place every service records a 'who changed what' event into the
``audit_events`` table (owned by erp-service; one shared Postgres, so any
service inserts with raw SQL — same pattern as ``notify``).

Auditing must never break the write it records: the insert runs in a SAVEPOINT
(``begin_nested``) and swallows errors, so an audit failure rolls back only
itself and leaves the caller's transaction intact.
"""

from __future__ import annotations

import logging

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

log = logging.getLogger("skolar.audit")

_INSERT = text(
    "INSERT INTO audit_events (school_id, actor_user_id, action, entity_type, entity_id, summary) "
    "VALUES (:sid, :actor, :action, :etype, :eid, :summary)"
)


async def record_audit(
    db: AsyncSession,
    *,
    school_id,
    actor_user_id=None,
    action: str,
    entity_type: str | None = None,
    entity_id=None,
    summary: str | None = None,
) -> None:
    """Record one audit event. Never raises."""
    if not school_id:
        return
    params = {
        "sid": str(school_id),
        "actor": str(actor_user_id) if actor_user_id else None,
        "action": action[:48],
        "etype": (entity_type or None) and entity_type[:48],
        "eid": str(entity_id) if entity_id else None,
        "summary": summary,
    }
    # The caller's own pending changes are written first, outside the savepoint: if
    # one of them fails it is the caller's error to raise, not an "audit failure"
    # (the savepoint's rollback used to take the caller's write with it, and the
    # request then died later with an unrelated-looking error).
    await db.flush()
    try:
        async with db.begin_nested():
            await db.execute(_INSERT, params)
    except Exception:  # noqa: BLE001 — audit must never break the write it records
        log.exception("audit insert failed (action=%s)", action)
