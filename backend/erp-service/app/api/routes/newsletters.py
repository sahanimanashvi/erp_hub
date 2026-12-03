"""School newsletters, for the people they are written for (sheet round 11, BUG-162).

The principal's Communication > School Newsletter keeps each issue in the
generic record store (``module_records`` under ``comm-newsletter``). Nothing
read them back: no teacher, parent or student saw a newsletter, and nobody's
bell rang when one was published.

Now a newsletter saved Enabled rings the bell of everyone in the school
(``announce_newsletter``, called from the record store's create, the one door
the principal's screen writes through), and ``GET /api/erp/newsletters`` is the
list the portals read: the enabled issues, newest first. Reading needs only
``comm:read``, which every role in a school holds; the record store's own read
needs ``erp:read``, which parents and students do not have.
"""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from skolar_common.notify import members_of_school, notify_users
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.models import ModuleRecord

router = APIRouter(prefix="/api/erp", tags=["newsletters"])

_read_any = require(Permission.COMM_READ)

NEWSLETTER_MODULE = "comm-newsletter"


class NewsletterOut(BaseModel):
    id: str
    title: str
    publish_date: str | None = None
    body: str
    created_at: datetime | None = None


def is_enabled(data: dict | None) -> bool:
    """A newsletter saved with Enabled unticked is kept, not published."""
    return (data or {}).get("enabled") is not False


def _iso_day(value) -> str | None:
    text = str(value or "")[:10]
    return text if len(text) == 10 and text[4] == "-" and text[7] == "-" else None


def to_newsletter(row: ModuleRecord) -> NewsletterOut | None:
    data = row.data or {}
    title = str(data.get("title") or "").strip()
    body = str(data.get("body") or "").strip()
    if not title and not body:
        return None
    return NewsletterOut(
        id=str(row.id), title=title or "School newsletter", publish_date=_iso_day(data.get("publishDate")),
        body=body, created_at=row.created_at,
    )


async def announce_newsletter(db: AsyncSession, *, school_id, row: ModuleRecord, author_id) -> None:
    """Ring everyone's bell for a newly published newsletter.

    Teachers, parents and students alike: a school newsletter is for the whole
    school. Only creation rings (as a holiday's does), and only an enabled one.
    Best-effort: notify_users never raises into the save."""
    if row.module != NEWSLETTER_MODULE or not is_enabled(row.data):
        return
    item = to_newsletter(row)
    if item is None:
        return
    when = f"{item.publish_date} · " if item.publish_date else ""
    await notify_users(
        db, school_id=school_id, user_ids=await members_of_school(db, school_id),
        kind="newsletter", title=f"School newsletter: {item.title}"[:200],
        body=(when + item.body)[:280] or None, reference_id=row.id, exclude=author_id,
    )


@router.get("/newsletters", response_model=list[NewsletterOut])
async def list_newsletters(
    principal: Principal = Depends(_read_any),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[NewsletterOut]:
    """The school's enabled newsletters, newest first, for every role."""
    rows = list((await db.execute(
        select(ModuleRecord).where(
            ModuleRecord.school_id == active_school_id(principal),
            ModuleRecord.module == NEWSLETTER_MODULE,
        )
    )).scalars())
    out = [n for n in (to_newsletter(r) for r in rows if is_enabled(r.data)) if n is not None]
    out.sort(key=lambda n: (n.publish_date or (n.created_at.date().isoformat() if n.created_at else ""),
                            n.created_at.timestamp() if n.created_at else 0.0), reverse=True)
    return out
