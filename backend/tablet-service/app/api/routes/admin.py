"""Routes the principal calls (Tablets page in the Principal portal). SCHOOL_WRITE.

POST   /api/tablet/admin/enroll-codes   a QR code for "Add tablets"
GET    /api/tablet/admin/tablets        the school's connected tablets
DELETE /api/tablet/admin/tablets/{id}   disconnect one: its token stops working
GET    /api/tablet/admin/config         the school's tablet app list
PUT    /api/tablet/admin/config         replace it (tablets pick it up at next check-in)
"""

from __future__ import annotations

import secrets
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends
from skolar_common.exceptions import NotFoundError
from skolar_common.rbac import Principal
from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_tenant_db, manage_tablets, sha256
from app.models import Tablet, TabletEnrollCode, TabletSettings
from app.schemas import AppList, EnrollCodeCreate, EnrollCodeOut, TabletConfig, TabletOut
from app.settings import get_settings

router = APIRouter(prefix="/api/tablet/admin", tags=["tablet-admin"])


def is_online(last_seen_at: datetime | None, now: datetime, minutes: int) -> bool:
    return last_seen_at is not None and now - last_seen_at <= timedelta(minutes=minutes)


@router.post("/enroll-codes", response_model=EnrollCodeOut, status_code=201)
async def create_enroll_code(
    body: EnrollCodeCreate,
    principal: Principal = Depends(manage_tablets),
    db: AsyncSession = Depends(get_tenant_db),
) -> EnrollCodeOut:
    code = secrets.token_urlsafe(24)
    expires_at = datetime.now(UTC) + timedelta(minutes=body.expires_minutes)
    db.add(
        TabletEnrollCode(
            school_id=uuid.UUID(principal.school_id),
            code_hash=sha256(code),
            expires_at=expires_at,
            max_uses=body.max_uses,
            created_by=uuid.UUID(principal.user_id),
        )
    )
    return EnrollCodeOut(code=code, expires_at=expires_at, max_uses=body.max_uses)


@router.get("/tablets", response_model=list[TabletOut])
async def list_tablets(
    principal: Principal = Depends(manage_tablets),
    db: AsyncSession = Depends(get_tenant_db),
) -> list[TabletOut]:
    rows = (
        (
            await db.execute(
                select(Tablet)
                .where(
                    Tablet.school_id == uuid.UUID(principal.school_id), Tablet.revoked_at.is_(None)
                )
                .order_by(Tablet.name)
            )
        )
        .scalars()
        .all()
    )
    now, minutes = datetime.now(UTC), get_settings().online_minutes
    return [
        TabletOut(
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
            online=is_online(t.last_seen_at, now, minutes),
            created_at=t.created_at,
            student_id=str(t.student_id) if t.student_id else None,
        )
        for t in rows
    ]


@router.delete("/tablets/{tablet_id}", status_code=204)
async def disconnect_tablet(
    tablet_id: uuid.UUID,
    principal: Principal = Depends(manage_tablets),
    db: AsyncSession = Depends(get_tenant_db),
) -> None:
    done = (
        await db.execute(
            update(Tablet)
            .where(
                Tablet.id == tablet_id,
                Tablet.school_id == uuid.UUID(principal.school_id),
                Tablet.revoked_at.is_(None),
            )
            .values(revoked_at=datetime.now(UTC), push_token=None)
            .returning(Tablet.id)
        )
    ).scalar_one_or_none()
    if done is None:
        raise NotFoundError("Tablet not found")


@router.get("/config", response_model=TabletConfig)
async def get_config(
    principal: Principal = Depends(manage_tablets),
    db: AsyncSession = Depends(get_tenant_db),
) -> TabletConfig:
    apps = (
        await db.execute(
            select(TabletSettings.apps).where(
                TabletSettings.school_id == uuid.UUID(principal.school_id)
            )
        )
    ).scalar_one_or_none()
    return TabletConfig(apps=apps)


@router.put("/config", response_model=TabletConfig)
async def put_config(
    body: AppList,
    principal: Principal = Depends(manage_tablets),
    db: AsyncSession = Depends(get_tenant_db),
) -> TabletConfig:
    apps = [a.model_dump(exclude_none=True) for a in body.apps]
    await db.execute(
        insert(TabletSettings)
        .values(
            school_id=uuid.UUID(principal.school_id),
            apps=apps,
            updated_by=uuid.UUID(principal.user_id),
        )
        .on_conflict_do_update(
            constraint="uq_tablet_settings_school",
            set_={
                "apps": apps,
                "updated_by": uuid.UUID(principal.user_id),
                "updated_at": datetime.now(UTC),
            },
        )
    )
    return TabletConfig(apps=body.apps)
