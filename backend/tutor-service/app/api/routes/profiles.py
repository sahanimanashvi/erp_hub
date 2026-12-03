"""Tutor listings — a tutor manages their own; everyone else browses."""

from __future__ import annotations

from fastapi import APIRouter, Depends, status
from skolar_common.exceptions import ConflictError, NotFoundError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.serialize import orm_to_dict as _ser
from app.models import TutorProfile, TutorReview
from app.repositories import ProfileRepository, ReviewRepository
from app.schemas import ProfileCreate, ProfileOut, ProfileUpdate, ReviewOut

router = APIRouter(prefix="/api/tutoring", tags=["profiles"])

_own = require(Permission.TUTOR_PROFILE)
_browse = require(Permission.TUTOR_BROWSE)


@router.post("/profiles", response_model=ProfileOut, status_code=status.HTTP_201_CREATED)
async def create_profile(
    body: ProfileCreate,
    principal: Principal = Depends(_own),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ProfileOut:
    repo = ProfileRepository(db)
    existing, _ = await repo.list_paginated(limit=1, offset=0, user_id=principal.user_id)
    if existing:
        raise ConflictError("You already have a tutor profile")
    row = await repo.create(
        school_id=active_school_id(principal), user_id=principal.user_id, **body.model_dump()
    )
    return ProfileOut.model_validate(_ser(row))


@router.get("/profiles/me", response_model=ProfileOut)
async def my_profile(
    principal: Principal = Depends(_own),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ProfileOut:
    rows, _ = await ProfileRepository(db).list_paginated(
        limit=1, offset=0, user_id=principal.user_id
    )
    if not rows:
        raise NotFoundError("No tutor profile yet")
    return ProfileOut.model_validate(_ser(rows[0]))


@router.patch("/profiles/me", response_model=ProfileOut)
async def update_my_profile(
    body: ProfileUpdate,
    principal: Principal = Depends(_own),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ProfileOut:
    repo = ProfileRepository(db)
    rows, _ = await repo.list_paginated(limit=1, offset=0, user_id=principal.user_id)
    if not rows:
        raise NotFoundError("No tutor profile yet")
    # subjects can be intentionally set to [] — update() skips None but keeps [].
    await repo.update(rows[0], **body.model_dump(exclude_unset=True))
    return ProfileOut.model_validate(_ser(rows[0]))


@router.get("/profiles", response_model=Page[ProfileOut])
async def browse_profiles(
    pg: PaginationParams = Depends(),
    subject: str | None = None,
    mode: str | None = None,
    _: Principal = Depends(_browse),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[ProfileOut]:
    stmt = select(TutorProfile).where(TutorProfile.is_active.is_(True))
    if subject:
        stmt = stmt.where(TutorProfile.subjects.contains([subject]))
    if mode and mode != "both":
        stmt = stmt.where(TutorProfile.mode.in_([mode, "both"]))
    ordered = stmt.order_by(TutorProfile.rating_avg.desc(), TutorProfile.rating_count.desc())
    res = await db.execute(ordered.limit(pg.limit).offset(pg.offset))
    rows = list(res.scalars())
    total = len(
        (await db.execute(stmt)).scalars().all()
    )
    return Page.create([ProfileOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


@router.get("/profiles/{profile_id}", response_model=ProfileOut)
async def get_profile(
    profile_id: str,
    _: Principal = Depends(_browse),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ProfileOut:
    row = await ProfileRepository(db).get(profile_id)
    if row is None:
        raise NotFoundError("Tutor not found")
    return ProfileOut.model_validate(_ser(row))


@router.get("/profiles/{profile_id}/reviews", response_model=Page[ReviewOut])
async def profile_reviews(
    profile_id: str,
    pg: PaginationParams = Depends(),
    _: Principal = Depends(_browse),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[ReviewOut]:
    rows, total = await ReviewRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, order_by=TutorReview.created_at.desc(),
        tutor_profile_id=profile_id,
    )
    return Page.create([ReviewOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)
