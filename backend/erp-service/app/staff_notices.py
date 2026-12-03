"""Telling an employee about their own pay and employment, on their portal's bell.

Sheet round 9: salary released (BUG-121), a salary loan recorded, approved,
rejected or closed (BUG-125), and leaving the school - a termination, resignation
and the rest - recorded, accepted, withdrawn or completed (BUG-126). The office
did these on the principal portal and the employee heard nothing.

Wording is built by the pure functions here (tested on their own); ``notify_staff``
resolves each employee's login and hands the notice to skolar_common.notify,
which never raises, so a notice that cannot go out never stops the payment, the
loan decision or the exit it reports. An employee with no login is skipped.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date as date_cls

from skolar_common.notify import notify_users
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

# The kinds the staff portal's bell routes (portals/staff/components/shell/Topbar.tsx).
KIND_SALARY = "salary"
KIND_LOAN = "loan"
KIND_EMPLOYMENT = "employment"


def rupees(n) -> str:
    """Rs 27,600 - whole rupees, Indian grouping, as the payslip shows them."""
    v = round(float(n or 0))
    s = str(abs(v))
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        s = ",".join(groups) + "," + tail
    return f"Rs {'-' if v < 0 else ''}{s}"


def month_label(month: str) -> str:
    """'2026-10' -> 'October 2026'."""
    try:
        return date_cls(int(month[:4]), int(month[5:7]), 1).strftime("%B %Y")
    except (ValueError, TypeError):
        return month


def salary_paid_notice(month: str, net) -> tuple[str, str]:
    return (
        f"Salary for {month_label(month)} paid",
        f"Your salary for {month_label(month)} has been released: net pay {rupees(net)}. "
        "The payslip is in Payslips.",
    )


def loan_notice(event: str, amount, installments: int | None = None, emi=None) -> tuple[str, str]:
    """event: applied | approved | rejected | closed."""
    amt = rupees(amount)
    if event == "approved":
        tail = f" It will be recovered from your salary at {rupees(emi)} a month" if emi else ""
        tail += f" over {installments} instalment{'s' if installments != 1 else ''}." if installments else ("." if tail else "")
        return f"Salary loan of {amt} approved", f"Your salary loan of {amt} has been approved.{tail}".rstrip()
    if event == "rejected":
        return f"Salary loan of {amt} not approved", f"Your salary loan request of {amt} was not approved."
    if event == "closed":
        return f"Salary loan of {amt} closed", f"Your salary loan of {amt} has been closed."
    return (
        f"Salary loan of {amt} recorded",
        f"A salary loan request of {amt}"
        + (f" in {installments} instalment{'s' if installments != 1 else ''}" if installments else "")
        + " has been recorded for you and is waiting for approval.",
    )


EXIT_KIND = {"resignation": "resignation", "retirement": "retirement", "termination": "termination",
             "contract_end": "end of contract", "death": "leaving", "other": "leaving"}


def exit_notice(event: str, kind: str, last_working_day: date_cls | None) -> tuple[str, str]:
    """event: recorded | accepted | withdrawn | completed."""
    what = EXIT_KIND.get(kind, "leaving")
    lwd = f" Last working day: {last_working_day.strftime('%d %b %Y')}." if last_working_day else ""
    if kind == "termination":
        titles = {"recorded": "Termination of employment", "accepted": "Termination of employment confirmed",
                  "withdrawn": "Termination withdrawn", "completed": "Employment ended"}
        bodies = {"recorded": f"The school has recorded the termination of your employment.{lwd} "
                              "Please contact the school office for the details and your clearance.",
                  "accepted": f"The termination of your employment has been confirmed.{lwd}",
                  "withdrawn": "The termination of your employment has been withdrawn. You remain employed.",
                  "completed": "Your employment with the school has ended. Your full and final settlement has been worked out."}
    else:
        titles = {"recorded": f"Your {what} has been recorded", "accepted": f"Your {what} has been accepted",
                  "withdrawn": f"Your {what} has been withdrawn", "completed": "Employment ended"}
        bodies = {"recorded": f"The school has recorded your {what}.{lwd}",
                  "accepted": f"The school has accepted your {what}.{lwd}",
                  "withdrawn": f"Your {what} has been withdrawn. You remain employed.",
                  "completed": "Your employment with the school has ended. Your full and final settlement has been worked out."}
    return titles.get(event, titles["recorded"]), bodies.get(event, bodies["recorded"])


async def staff_logins(db: AsyncSession, staff_ids: Iterable) -> dict[str, str]:
    """{staff id: user id} for the employees who have a login."""
    ids = [str(i) for i in staff_ids if i]
    if not ids:
        return {}
    # In its own SAVEPOINT: a failed lookup must not abort the caller's transaction.
    async with db.begin_nested():
        rows = (await db.execute(text(
            "SELECT id::text AS sid, user_id::text AS uid FROM staff WHERE id = ANY(CAST(:ids AS uuid[])) AND user_id IS NOT NULL"
        ), {"ids": ids})).all()
    return {r.sid: r.uid for r in rows}


async def notify_staff(db: AsyncSession, *, school_id, staff_id, kind: str, title: str, body: str,
                       reference_id=None, exclude=None, logins: dict[str, str] | None = None) -> int:
    """One notice to one employee's login. Never raises (see module docstring)."""
    try:
        uid = (logins if logins is not None else await staff_logins(db, [staff_id])).get(str(staff_id))
    except Exception:  # noqa: BLE001 - a notice must never stop what it reports
        return 0
    if not uid:
        return 0
    return await notify_users(db, school_id=school_id, user_ids=[uid], kind=kind, title=title, body=body,
                              reference_id=reference_id, exclude=exclude)


async def notify_salary_paid(db: AsyncSession, *, school_id, slips: list, exclude=None) -> int:
    """One "salary paid" notice per payslip just released. `slips` are Payslip rows."""
    try:
        logins = await staff_logins(db, [s.staff_id for s in slips])
    except Exception:  # noqa: BLE001
        return 0
    sent = 0
    for s in slips:
        title, body = salary_paid_notice(s.month, s.net)
        sent += await notify_staff(db, school_id=school_id or s.school_id, staff_id=s.staff_id, kind=KIND_SALARY,
                                   title=title, body=body, reference_id=s.id, exclude=exclude, logins=logins)
    return sent
