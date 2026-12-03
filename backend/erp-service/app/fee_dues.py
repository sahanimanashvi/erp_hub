"""What students owe in fees, read straight from the fee invoices (same database)."""

from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def fee_dues(db: AsyncSession, student_ids: list[str]) -> dict[str, dict]:
    """What each student owes: everything unpaid, and the part already past its due date."""
    if not student_ids:
        return {}
    rows = (await db.execute(text(
        "SELECT student_id::text AS sid, SUM(amount - amount_paid) AS open_amt, "
        "SUM(amount - amount_paid) FILTER (WHERE due_date IS NULL OR due_date <= CURRENT_DATE) AS due_amt, COUNT(*) AS n "
        "FROM invoices WHERE student_id = ANY(CAST(:ids AS uuid[])) AND status NOT IN ('paid','cancelled') AND amount > amount_paid "
        "GROUP BY student_id"
    ), {"ids": student_ids})).all()
    return {r.sid: {"outstanding": float(r.open_amt or 0), "due_now": float(r.due_amt or 0), "invoices": int(r.n)} for r in rows}
