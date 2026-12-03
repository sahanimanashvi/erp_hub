"""Who may see which invoices and payments.

An invoice's ``recipient_user_id`` is whoever is BILLED — in practice the parent,
or the staff member who raised it. Scoping a non-manager to that column alone
meant a STUDENT could never see their own fees: the invoice is addressed to the
payer, so the Fees page read "There are no invoices for this student yet" and
"No payments recorded yet" while both sat in the database. The page was empty
for every pupil in the school.

A non-manager may see a fee record when they are billed for it OR when it is
about a student who is theirs — their own record for a student, their children's
for a parent. Everything is resolved from the caller's user id; no id from the
request is trusted. The ERP tables share this database, so this is a local read
rather than a cross-service call.
"""

from __future__ import annotations

from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

_OWN_STUDENTS = text(
    "SELECT id FROM students WHERE user_id = :u "
    "UNION "
    "SELECT sg.student_id FROM student_guardians sg "
    "  JOIN guardians g ON g.id = sg.guardian_id "
    " WHERE g.user_id = :u"
)


def can_manage(principal: Principal) -> bool:
    return principal.has(Permission.FEE_MANAGE)


async def billable_student_ids(principal: Principal, db: AsyncSession) -> list[str]:
    """Student records whose fees this caller is entitled to see."""
    if principal.user_id is None:
        return []
    rows = (await db.execute(_OWN_STUDENTS, {"u": str(principal.user_id)})).all()
    return [str(r[0]) for r in rows]


async def may_see_invoice(invoice, principal: Principal, db: AsyncSession) -> bool:
    """True when this caller is billed for the invoice, or it is about their student."""
    if can_manage(principal):
        return True
    if str(invoice.recipient_user_id) == str(principal.user_id):
        return True
    if invoice.student_id is None:
        return False
    return str(invoice.student_id) in await billable_student_ids(principal, db)
