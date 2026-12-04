"""Personal notification feed — fed by the app (e.g. new-message events)."""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Depends
from skolar_common.exceptions import ForbiddenError, NotFoundError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app import presence
from app.api.deps import active_school_id, get_tenant_db, require
from skolar_common.notify import notify_users
from app.api.serialize import orm_to_dict as _ser
from app.models import Notification
from app.repositories import NotificationRepository
from app.schemas import NotificationOut, Ok, UnreadCount
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/comm", tags=["notifications"])

_read = require(Permission.COMM_READ)


@router.get("/notifications", response_model=Page[NotificationOut])
async def my_notifications(
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[NotificationOut]:
    rows, total = await NotificationRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, user_id=principal.user_id
    )
    return Page.create(
        [NotificationOut.model_validate(_ser(r)) for r in rows], total=total, params=pg
    )


@router.get("/notifications/unread-count", response_model=UnreadCount)
async def unread_count(
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
    # Every portal page polls this, so it is what "Online" on Messages means:
    # the person has Skolar open (Teacher BUG-022).
    _seen: None = Depends(presence.touching(_read)),
) -> UnreadCount:
    n = await db.scalar(
        select(func.count())
        .select_from(Notification)
        .where(Notification.user_id == principal.user_id, Notification.read_at.is_(None))
    )
    return UnreadCount(unread=int(n or 0))


@router.patch("/notifications/{notification_id}/read", response_model=Ok)
async def mark_read(
    notification_id: str,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Ok:
    repo = NotificationRepository(db)
    row = await repo.get(notification_id)
    if row is None or str(row.user_id) != principal.user_id:
        raise NotFoundError("Notification not found")
    if row.read_at is None:
        await repo.update(row, read_at=datetime.now(UTC))
    return Ok()


@router.post("/notifications/read-all", response_model=Ok)
async def read_all(
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Ok:
    await db.execute(
        update(Notification)
        .where(Notification.user_id == principal.user_id, Notification.read_at.is_(None))
        .values(read_at=datetime.now(UTC))
    )
    return Ok()

# ─────────────────────────── push device registration ───────────────────────────
#
# The app posts its FCM token after signing in, and deletes it on sign-out.
# Registration is idempotent: the same handset re-registering just refreshes the
# row, and a different user signing in on it takes the token over (see the
# primary key on device_tokens).


class DeviceTokenIn(BaseModel):
    token: str = Field(min_length=8, max_length=512)
    platform: str = Field(default="android", max_length=16)


@router.post("/devices", response_model=Ok)
async def register_device(
    body: DeviceTokenIn,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Ok:
    """Attach this handset's push token to the signed-in user."""
    from skolar_common import push

    # Not from a "Log in as" session: the principal's handset would go on
    # receiving the teacher's notifications long after the 30 minutes are up.
    if getattr(principal, "impersonator", None):
        raise ForbiddenError("A handset can't be registered while logged in as someone else.")
    await push.register(
        db,
        token=body.token,
        user_id=principal.user_id,
        school_id=getattr(principal, "school_id", None),
        platform=body.platform,
    )
    return Ok(ok=True)


@router.delete("/devices/{token}", response_model=Ok)
async def unregister_device(
    token: str,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Ok:
    """Detach on sign-out, so the next person on this handset does not receive
    the previous user's notifications."""
    from skolar_common import push

    await push.unregister(db, token=token, user_id=principal.user_id)
    return Ok(ok=True)



class TestNotificationIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(default="", max_length=2000)


@router.post("/notifications/test", response_model=Ok)
async def send_test(
    body: TestNotificationIn,
    principal: Principal = Depends(require(Permission.COMM_ANNOUNCE)),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Ok:
    """Send one notification to the caller only — Notification Templates' "Send
    Test". It lands in the caller's own bell (and push, if configured), never in
    anybody else's, so a school can see how a template reads without messaging a
    parent. The button used to flash "Sending test notification…" and send nothing.
    """
    n = await notify_users(
        db, school_id=active_school_id(principal), user_ids=[principal.user_id],
        kind="notice", title=f"Test: {body.title}", body=body.body or None,
        email_sms=False,
    )
    await db.commit()
    return Ok(ok=n > 0)
