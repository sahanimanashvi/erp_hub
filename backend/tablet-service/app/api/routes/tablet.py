"""Routes a tablet calls: connect itself, report its health, get its app list.

POST /api/tablet/enroll      school QR code -> the tablet's own token (no login; rate-limited)
POST /api/tablet/pair/start  show a pairing QR for a parent's phone (no login; rate-limited)
POST /api/tablet/checkin     battery, app versions, push token; marks it online
GET  /api/tablet/config      the school's app list (null = keep the built-in one)

Pairing: the tablet makes its own secret, sends only its sha256 and gets a code to
show as a QR. A parent's phone claims the code (routes/family.py). Until then the
tablet's secret is refused (401); from then on it works, so the tablet just keeps
checking in until it is accepted. The secret never leaves the tablet.
"""

from __future__ import annotations

import secrets
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends
from skolar_common.database import tenant_session
from skolar_common.exceptions import UnauthorizedError
from skolar_common.ratelimit import RateLimiter
from sqlalchemy import delete, select, text, update
from sqlalchemy.dialects.postgresql import insert

from app import settings_rules as rules
from app.api.deps import TabletCaller, current_tablet, factory, sha256
from app.models import Tablet, TabletEnrollCode, TabletPairing, TabletSettings
from app.schemas import (
    CheckinIn,
    CheckinOut,
    EnrollIn,
    EnrollOut,
    PairStartIn,
    PairStartOut,
    TabletConfig,
)

router = APIRouter(prefix="/api/tablet", tags=["tablet"])

PAIRING_MINUTES = 15
_pair_limit = RateLimiter(
    times=30,
    seconds=600,
    scope="tablet_pair",
    message="Too many tries. Wait a few minutes and try again.",
)


@router.post("/pair/start", response_model=PairStartOut, dependencies=[Depends(_pair_limit)])
async def pair_start(body: PairStartIn) -> PairStartOut:
    now = datetime.now(UTC)
    code = secrets.token_urlsafe(24)
    expires_at = now + timedelta(minutes=PAIRING_MINUTES)
    # tablet_pairings has no school yet, so no tenant policy applies to it.
    async with tenant_session(factory()) as s:
        await s.execute(delete(TabletPairing).where(TabletPairing.expires_at < now))
        # Showing a new QR replaces the tablet's previous one.
        await s.execute(
            insert(TabletPairing)
            .values(
                code_hash=sha256(code),
                token_hash=body.token_hash,
                model=body.model,
                serial=body.serial,
                android_version=body.android_version,
                launcher_version=body.launcher_version,
                expires_at=expires_at,
            )
            .on_conflict_do_update(
                index_elements=["token_hash"],
                set_={"code_hash": sha256(code), "expires_at": expires_at},
            )
        )
    return PairStartOut(code=code, expires_at=expires_at)


_enroll_limit = RateLimiter(
    times=20,
    seconds=600,
    scope="tablet_enroll",
    message="Too many tries. Wait a few minutes and scan again.",
)


@router.post("/enroll", response_model=EnrollOut, dependencies=[Depends(_enroll_limit)])
async def enroll(body: EnrollIn) -> EnrollOut:
    now = datetime.now(UTC)
    # The code is all the tablet has, so finding its school crosses schools: read
    # only the id and school here, then do the work inside that school.
    async with tenant_session(factory(), bypass_rls=True) as s:
        found = (
            await s.execute(
                select(
                    TabletEnrollCode.id, TabletEnrollCode.school_id, TabletEnrollCode.created_by
                ).where(TabletEnrollCode.code_hash == sha256(body.code))
            )
        ).first()
    if found is None:
        raise UnauthorizedError("This code isn't valid. Ask the school for a new one.")

    async with tenant_session(factory(), school_id=str(found.school_id)) as s:
        # One atomic step, so two tablets can't both take the last use.
        used = (
            await s.execute(
                update(TabletEnrollCode)
                .where(
                    TabletEnrollCode.id == found.id,
                    TabletEnrollCode.expires_at > now,
                    TabletEnrollCode.uses < TabletEnrollCode.max_uses,
                )
                .values(uses=TabletEnrollCode.uses + 1)
                .returning(TabletEnrollCode.uses)
            )
        ).scalar_one_or_none()
        if used is None:
            raise UnauthorizedError(
                "This code has expired or been used up. Ask the school for a new one."
            )
        token = secrets.token_urlsafe(32)
        tablet = Tablet(
            school_id=found.school_id,
            name=body.name or f"Tablet {used}",
            token_hash=sha256(token),
            model=body.model,
            serial=body.serial,
            android_version=body.android_version,
            launcher_version=body.launcher_version,
            enrolled_by=found.created_by,
            last_seen_at=now,
        )
        s.add(tablet)
        await s.flush()
        return EnrollOut(tablet_id=str(tablet.id), token=token, name=tablet.name)


@router.post("/checkin", response_model=CheckinOut)
async def checkin(body: CheckinIn, t: TabletCaller = Depends(current_tablet)) -> CheckinOut:
    values = body.model_dump(exclude_unset=True) | {"last_seen_at": datetime.now(UTC)}
    name, student_id = (
        await t.session.execute(
            update(Tablet)
            .where(Tablet.id == t.id)
            .values(**values)
            .returning(Tablet.name, Tablet.student_id)
        )
    ).one()
    child = None
    if student_id is not None:  # first name only, for the tablet's greeting
        child = (
            await t.session.execute(
                text("SELECT first_name FROM students WHERE id = :s"), {"s": str(student_id)}
            )
        ).scalar_one_or_none()
    return CheckinOut(name=name, child_name=child)


@router.get("/config", response_model=TabletConfig)
async def config(t: TabletCaller = Depends(current_tablet)) -> TabletConfig:
    apps = (
        await t.session.execute(
            select(TabletSettings.apps).where(TabletSettings.school_id == t.school_id)
        )
    ).scalar_one_or_none()
    own = (await t.session.execute(select(Tablet.settings).where(Tablet.id == t.id))).scalar_one()
    return TabletConfig(apps=apps, settings=rules.effective(own, datetime.now(UTC)))
