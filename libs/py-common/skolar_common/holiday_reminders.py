"""Advance reminders for upcoming school holidays.

Creating a holiday already notifies the school ("Holiday added: Diwali"), but
that fires whenever the principal happens to enter it — often months ahead, and
long forgotten by the time the day arrives. This module supplies the other half:
a nudge a few days *before* the holiday itself.

Scope is staff and students, per the requirement. Parents are deliberately not
included; add ``Role.PARENT`` to ``REMIND_ROLES`` if that changes.

Idempotency has no new table behind it. Before notifying we ask whether a
``holiday_reminder`` row already exists for that holiday's ``reference_id``, and
skip if so. That makes the job safe to run repeatedly — on every restart, twice
in a day, or after a crash midway through the school list — which matters because
the loop below is in-process and restarts whenever the backend does.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import date, timedelta

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from skolar_common.database import tenant_session
from skolar_common.notify import notify_users

log = logging.getLogger("skolar.holiday_reminders")

#: Notification ``kind`` for the advance reminder. Distinct from the ``holiday``
#: kind used when one is created, so the two never mask each other's idempotency
#: check and the bell can style them differently later.
REMINDER_KIND = "holiday_reminder"

#: Who hears about an upcoming holiday.
REMIND_ROLES = ("teacher", "student", "staff")

_HOLIDAY_MODULE = "holidays"

# Holidays live in the generic record store as free-form JSON, so the date is a
# string inside ``data``. Compared as text: dates are stored ISO-8601 (validated
# on read by the holidays route), where lexical and chronological order agree.
_DUE_SQL = text(
    "SELECT id, school_id, data FROM module_records "
    "WHERE module = :module AND data->>'date' = :on_date"
)

_ALREADY_SENT_SQL = text(
    "SELECT 1 FROM notifications "
    "WHERE kind = :kind AND reference_id = :ref LIMIT 1"
)

_SCHOOL_MEMBERS_SQL = text(
    "SELECT DISTINCT user_id FROM memberships "
    "WHERE school_id = :sid AND role = ANY(:roles)"
)


def _describe(data: dict) -> tuple[str, str | None]:
    """Title and body for one holiday's reminder."""
    name = str(data.get("name") or "").strip() or "Holiday"
    kind_label = str(data.get("type") or "").strip()
    note = str(data.get("description") or "").strip()
    when = str(data.get("date") or "")[:10]
    body = " · ".join(p for p in (when, kind_label, note) if p)
    return name, body or None


async def _remind_one(
    db: AsyncSession, *, school_id, record_id, data: dict, days_ahead: int
) -> int:
    """Notify one school about one holiday. Returns notifications written."""
    already = (await db.execute(
        _ALREADY_SENT_SQL, {"kind": REMINDER_KIND, "ref": str(record_id)}
    )).first()
    if already:
        return 0

    rows = (await db.execute(
        _SCHOOL_MEMBERS_SQL, {"sid": str(school_id), "roles": list(REMIND_ROLES)}
    )).all()
    user_ids = [str(r.user_id) for r in rows if r.user_id]
    if not user_ids:
        return 0

    name, body = _describe(data)
    when = "tomorrow" if days_ahead == 1 else f"in {days_ahead} days"
    return await notify_users(
        db, school_id=school_id, user_ids=user_ids, kind=REMINDER_KIND,
        title=f"{name} is {when}", body=body, reference_id=record_id,
    )


async def send_due_reminders(
    session_factory: async_sessionmaker[AsyncSession],
    *,
    days_ahead: int,
    today: date | None = None,
) -> int:
    """Notify every school about holidays landing ``days_ahead`` days from now.

    Returns the total notifications written. Never raises: a reminder failing is
    not worth taking the backend down for, and the next daily pass retries.
    """
    target = (today or date.today()) + timedelta(days=days_ahead)
    written = 0
    try:
        # One RLS-bypassing read to find due holidays across every tenant, then a
        # per-school session to write — so each insert runs under that school's
        # own RLS context, exactly as a request from inside it would.
        async with tenant_session(session_factory, bypass_rls=True) as db:
            due = (await db.execute(
                _DUE_SQL, {"module": _HOLIDAY_MODULE, "on_date": target.isoformat()}
            )).all()

        for row in due:
            try:
                async with tenant_session(session_factory, school_id=row.school_id) as db:
                    written += await _remind_one(
                        db, school_id=row.school_id, record_id=row.id,
                        data=row.data or {}, days_ahead=days_ahead,
                    )
            except Exception:  # noqa: BLE001 — one bad school must not stop the rest
                log.exception("holiday reminder failed (school=%s)", row.school_id)
    except Exception:  # noqa: BLE001 — the loop must survive any failure
        log.exception("holiday reminder sweep failed")
    return written


async def reminder_loop(
    session_factory: async_sessionmaker[AsyncSession],
    *,
    days_ahead: int,
    interval_seconds: int = 24 * 60 * 60,
) -> None:
    """Run :func:`send_due_reminders` once now, then every ``interval_seconds``.

    Sweeping on startup rather than waiting a full day means a backend restarted
    at noon still delivers that day's reminders; the idempotency check makes the
    extra pass a no-op when they already went out.
    """
    while True:
        written = await send_due_reminders(session_factory, days_ahead=days_ahead)
        if written:
            log.info("holiday reminders sent: %d", written)
        await asyncio.sleep(interval_seconds)
