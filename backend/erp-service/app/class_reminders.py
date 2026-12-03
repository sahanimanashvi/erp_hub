"""The online-class sweep: reminders before a class, and closing forgotten rooms.

Runs every minute in the backend process (started from ``server.py``, like the
holiday reminders — merged services' own startup hooks never run).

  * A scheduled class starting within ``class_reminder_minutes`` gets one
    reminder; ``reminded_at`` makes a second pass a no-op, and moving the class
    clears it so the new time is reminded too.
  * A class still live two hours after its end time is closed: the teacher
    walked away without pressing End, and the recorder would otherwise run on.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, timedelta

from skolar_common.database import tenant_session
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app import class_notices
from app.api.routes.live_classes import close_class
from app.models import OnlineClass
from app.school_clock import school_now
from app.settings import get_settings

log = logging.getLogger("skolar.class_reminders")

_DUE = text(
    "SELECT id, school_id FROM online_classes "
    "WHERE status = 'scheduled' AND reminded_at IS NULL AND class_date = :today "
    "AND start_time > :now AND start_time <= :until"
)
_STALE = text(
    "SELECT id, school_id FROM online_classes WHERE status = 'live' "
    "AND (class_date + end_time) < :cutoff"
)


async def sweep(
    session_factory: async_sessionmaker[AsyncSession], *, now: datetime | None = None
) -> dict:
    """One pass. Never raises; returns what it did."""
    done = {"reminded": 0, "closed": 0}
    minutes = get_settings().class_reminder_minutes
    # The school's wall clock, like the class times it is compared with. The server is
    # on UTC: datetime.now() put every reminder five and a half hours late in India,
    # long after the class (OC-114), and closed a forgotten room as late (school_clock).
    now = now or school_now().replace(tzinfo=None)
    try:
        async with tenant_session(session_factory, bypass_rls=True) as db:
            due = []
            if minutes > 0:
                until = (now + timedelta(minutes=minutes)).time()
                if until > now.time():  # not across midnight
                    due = (
                        await db.execute(
                            _DUE, {"today": now.date(), "now": now.time(), "until": until}
                        )
                    ).all()
            stale = (await db.execute(_STALE, {"cutoff": now - timedelta(hours=2)})).all()
    except Exception:  # noqa: BLE001 — the loop must survive anything
        log.exception("online class sweep failed")
        return done

    for r in due:
        try:
            async with tenant_session(session_factory, school_id=r.school_id) as db:
                row = await db.get(OnlineClass, r.id)
                if row is None or row.reminded_at is not None:
                    continue
                start = datetime.combine(row.class_date, row.start_time)
                left = max(1, round((start - now).total_seconds() / 60))
                await class_notices.send(db, row, "reminder", minutes=left)
                row.reminded_at = datetime.now(UTC)
                done["reminded"] += 1
        except Exception:  # noqa: BLE001 — one bad class must not stop the rest
            log.exception("online class reminder failed (%s)", r.id)

    for r in stale:
        try:
            async with tenant_session(session_factory, school_id=r.school_id) as db:
                row = await db.get(OnlineClass, r.id)
                if row is not None and row.status == "live":
                    await close_class(db, row)
                    done["closed"] += 1
        except Exception:  # noqa: BLE001
            log.exception("closing stale online class failed (%s)", r.id)
    return done


async def loop(session_factory: async_sessionmaker[AsyncSession], interval: int = 60) -> None:
    while True:
        out = await sweep(session_factory)
        if out["reminded"] or out["closed"]:
            log.info("online class sweep: %s", out)
        await asyncio.sleep(interval)


__all__ = ["loop", "sweep"]
