"""Routes a parent calls from the Skolar app: claim a tablet for their child, see it,
disconnect it. Role parent, in the parent's school (a real school, or Skolar Home).

  POST   /api/tablet/family/claim          scan the tablet's pairing QR, pick the child
  GET    /api/tablet/family/tablets        tablets of the caller's own children
  DELETE /api/tablet/family/tablets/{id}   disconnect one of them
  PATCH  /api/tablet/family/tablets/{id}/settings   daily limit, bedtime
  POST   /api/tablet/family/tablets/{id}/pause      pause now (for N minutes, or until resumed)
  DELETE /api/tablet/family/tablets/{id}/pause      resume
  POST   /api/tablet/family/tablets/{id}/bonus      more minutes, today only

The tablet picks settings up from GET /api/tablet/config (every 2 minutes while
connected) and reports today's minutes at check-in.

A parent only ever reaches tablets of children they guard (MY_CHILDREN_SQL, the
join every /guardians/me/children/... route in erp-service uses), inside their own
school (RLS). Another family's tablet is a 404, never a 403, so its existence is
not revealed.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends
from skolar_common.exceptions import NotFoundError, UnauthorizedError
from skolar_common.rbac import Principal
from sqlalchemy import delete, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app import settings_rules as rules
from app.api.deps import MY_CHILDREN_SQL, current_parent, get_parent_db, sha256
from app.api.routes.admin import is_online
from app.models import Tablet, TabletPairing
from app.schemas import BonusIn, ClaimIn, PauseIn, SettingsIn, TabletOut
from app.settings import get_settings

router = APIRouter(prefix="/api/tablet/family", tags=["tablet-family"])


async def _my_children(db: AsyncSession, principal: Principal) -> dict[uuid.UUID, str]:
    rows = (await db.execute(text(MY_CHILDREN_SQL), {"u": principal.user_id})).all()
    return {r.id: " ".join(p for p in (r.first_name, r.last_name) if p) for r in rows}


def _out(t: Tablet, child_name: str | None, now: datetime) -> TabletOut:
    return TabletOut(
        id=str(t.id),
        name=t.name,
        model=t.model,
        serial=t.serial,
        android_version=t.android_version,
        launcher_version=t.launcher_version,
        apps=t.apps,
        battery=t.battery,
        charging=t.charging,
        last_seen_at=t.last_seen_at,
        online=is_online(t.last_seen_at, now, get_settings().online_minutes),
        created_at=t.created_at,
        student_id=str(t.student_id) if t.student_id else None,
        child_name=child_name,
        settings=rules.effective(t.settings or {}, now),
        used_today_min=t.used_today_min if t.used_date == rules.today(now) else None,
    )


@router.post("/claim", response_model=TabletOut, status_code=201)
async def claim(
    body: ClaimIn,
    principal: Principal = Depends(current_parent),
    db: AsyncSession = Depends(get_parent_db),
) -> TabletOut:
    children = await _my_children(db, principal)
    try:
        student_id = uuid.UUID(body.student_id)
    except ValueError:
        raise NotFoundError("Child not found") from None
    if student_id not in children:
        raise NotFoundError("Child not found")

    now = datetime.now(UTC)
    # Taking the pairing deletes it in the same step, so a code works once.
    pairing = (
        await db.execute(
            delete(TabletPairing)
            .where(TabletPairing.code_hash == sha256(body.code), TabletPairing.expires_at > now)
            .returning(TabletPairing)
        )
    ).scalar_one_or_none()
    if pairing is None:
        raise UnauthorizedError("This code has expired. Show a new one on the tablet.")

    first = children[student_id].split(" ")[0]
    tablet = Tablet(
        school_id=uuid.UUID(principal.school_id),
        student_id=student_id,
        name=body.name or f"{first}'s tablet",
        token_hash=pairing.token_hash,
        model=pairing.model,
        serial=pairing.serial,
        android_version=pairing.android_version,
        launcher_version=pairing.launcher_version,
        enrolled_by=uuid.UUID(principal.user_id),
    )
    db.add(tablet)
    await db.flush()
    await db.refresh(tablet)
    return _out(tablet, children[student_id], now)


@router.get("/tablets", response_model=list[TabletOut])
async def my_tablets(
    principal: Principal = Depends(current_parent),
    db: AsyncSession = Depends(get_parent_db),
) -> list[TabletOut]:
    children = await _my_children(db, principal)
    if not children:
        return []
    rows = (
        (
            await db.execute(
                select(Tablet)
                .where(
                    Tablet.school_id == uuid.UUID(principal.school_id),
                    Tablet.student_id.in_(children.keys()),
                    Tablet.revoked_at.is_(None),
                )
                .order_by(Tablet.created_at)
            )
        )
        .scalars()
        .all()
    )
    now = datetime.now(UTC)
    return [_out(t, children[t.student_id], now) for t in rows]


@router.delete("/tablets/{tablet_id}", status_code=204)
async def disconnect(
    tablet_id: uuid.UUID,
    principal: Principal = Depends(current_parent),
    db: AsyncSession = Depends(get_parent_db),
) -> None:
    children = await _my_children(db, principal)
    if not children:
        raise NotFoundError("Tablet not found")
    done = (
        await db.execute(
            update(Tablet)
            .where(
                Tablet.id == tablet_id,
                Tablet.school_id == uuid.UUID(principal.school_id),
                Tablet.student_id.in_(children.keys()),
                Tablet.revoked_at.is_(None),
            )
            .values(revoked_at=datetime.now(UTC), push_token=None)
            .returning(Tablet.id)
        )
    ).scalar_one_or_none()
    if done is None:
        raise NotFoundError("Tablet not found")


async def _mine(db: AsyncSession, principal: Principal, tablet_id: uuid.UUID) -> tuple[Tablet, str]:
    """The caller's own child's connected tablet (locked for the change), else 404."""
    children = await _my_children(db, principal)
    t = (
        await db.execute(
            select(Tablet)
            .where(
                Tablet.id == tablet_id,
                Tablet.school_id == uuid.UUID(principal.school_id),
                Tablet.revoked_at.is_(None),
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if t is None or t.student_id not in children:
        raise NotFoundError("Tablet not found")
    return t, children[t.student_id]


async def _save(db: AsyncSession, t: Tablet, settings: dict, child: str) -> TabletOut:
    t.settings = settings
    await db.flush()
    await db.refresh(t)
    return _out(t, child, datetime.now(UTC))


@router.patch("/tablets/{tablet_id}/settings", response_model=TabletOut)
async def change_settings(
    tablet_id: uuid.UUID,
    body: SettingsIn,
    principal: Principal = Depends(current_parent),
    db: AsyncSession = Depends(get_parent_db),
) -> TabletOut:
    t, child = await _mine(db, principal, tablet_id)
    return await _save(db, t, rules.changed(t.settings or {}, body.model_dump()), child)


@router.post("/tablets/{tablet_id}/pause", response_model=TabletOut)
async def pause(
    tablet_id: uuid.UUID,
    body: PauseIn,
    principal: Principal = Depends(current_parent),
    db: AsyncSession = Depends(get_parent_db),
) -> TabletOut:
    t, child = await _mine(db, principal, tablet_id)
    return await _save(
        db, t, rules.paused(t.settings or {}, body.minutes, datetime.now(UTC)), child
    )


@router.delete("/tablets/{tablet_id}/pause", response_model=TabletOut)
async def resume(
    tablet_id: uuid.UUID,
    principal: Principal = Depends(current_parent),
    db: AsyncSession = Depends(get_parent_db),
) -> TabletOut:
    t, child = await _mine(db, principal, tablet_id)
    return await _save(db, t, rules.resumed(t.settings or {}), child)


@router.post("/tablets/{tablet_id}/bonus", response_model=TabletOut)
async def give_bonus(
    tablet_id: uuid.UUID,
    body: BonusIn,
    principal: Principal = Depends(current_parent),
    db: AsyncSession = Depends(get_parent_db),
) -> TabletOut:
    t, child = await _mine(db, principal, tablet_id)
    return await _save(db, t, rules.bonus(t.settings or {}, body.minutes, datetime.now(UTC)), child)
