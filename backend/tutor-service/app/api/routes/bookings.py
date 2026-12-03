"""Bookings lifecycle + reviews.

State machine (enforced by ownership):
  requested --accept/decline--> accepted/declined   (tutor only)
  accepted  --complete-------->  completed          (tutor only)
  requested/accepted --cancel--> cancelled          (requester only)
A completed booking can be reviewed once by the requester.
"""

from __future__ import annotations

from decimal import Decimal

from fastapi import APIRouter, Depends, status
from skolar_common.exceptions import AppError, ConflictError, ForbiddenError, NotFoundError
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.serialize import orm_to_dict as _ser
from app.models import TutorBooking
from app.repositories import BookingRepository, ProfileRepository, ReviewRepository
from app.schemas import (
    BookingCreate,
    BookingOut,
    BookingStatusUpdate,
    ReviewCreate,
    ReviewOut,
)

router = APIRouter(prefix="/api/tutoring", tags=["bookings"])

_book = require(Permission.TUTOR_BOOK)
_own = require(Permission.TUTOR_PROFILE)

# Allowed (current_status -> new_status) transitions and who may perform them.
_TUTOR_MOVES = {("requested", "accepted"), ("requested", "declined"), ("accepted", "completed")}
_REQUESTER_MOVES = {("requested", "cancelled"), ("accepted", "cancelled")}


@router.post("/bookings", response_model=BookingOut, status_code=status.HTTP_201_CREATED)
async def create_booking(
    body: BookingCreate,
    principal: Principal = Depends(_book),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> BookingOut:
    profile = await ProfileRepository(db).get(body.tutor_profile_id)
    if profile is None or not profile.is_active:
        raise NotFoundError("Tutor not available")
    row = await BookingRepository(db).create(
        school_id=active_school_id(principal),
        requester_id=principal.user_id,
        **body.model_dump(),
    )
    return BookingOut.model_validate(_ser(row))


@router.get("/bookings/me", response_model=Page[BookingOut])
async def my_bookings(
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(_book),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[BookingOut]:
    rows, total = await BookingRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, requester_id=principal.user_id
    )
    return Page.create([BookingOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


@router.get("/bookings/incoming", response_model=Page[BookingOut])
async def incoming_bookings(
    pg: PaginationParams = Depends(),
    principal: Principal = Depends(_own),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[BookingOut]:
    profiles, _ = await ProfileRepository(db).list_paginated(
        limit=1, offset=0, user_id=principal.user_id
    )
    if not profiles:
        return Page.create([], total=0, params=pg)
    rows, total = await BookingRepository(db).list_paginated(
        limit=pg.limit, offset=pg.offset, tutor_profile_id=profiles[0].id
    )
    return Page.create([BookingOut.model_validate(_ser(r)) for r in rows], total=total, params=pg)


@router.patch("/bookings/{booking_id}/status", response_model=BookingOut)
async def update_status(
    booking_id: str,
    body: BookingStatusUpdate,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> BookingOut:
    repo = BookingRepository(db)
    booking = await repo.get(booking_id)
    if booking is None:
        raise NotFoundError("Booking not found")
    profile = await ProfileRepository(db).get(booking.tutor_profile_id)

    move = (booking.status, body.status)
    is_tutor = profile is not None and str(profile.user_id) == principal.user_id
    is_requester = str(booking.requester_id) == principal.user_id

    if move in _TUTOR_MOVES and is_tutor:
        pass
    elif move in _REQUESTER_MOVES and is_requester:
        pass
    else:
        raise ForbiddenError(f"Cannot move booking from '{booking.status}' to '{body.status}'")

    changes: dict = {"status": body.status}
    # On acceptance, lock in the price from the tutor's rate.
    if body.status == "accepted" and profile is not None:
        changes["price"] = (
            profile.hourly_rate * Decimal(booking.duration_mins) / Decimal(60)
        ).quantize(Decimal("0.01"))
    await repo.update(booking, **changes)
    return BookingOut.model_validate(_ser(booking))


@router.post("/bookings/{booking_id}/review", response_model=ReviewOut,
             status_code=status.HTTP_201_CREATED)
async def review_booking(
    booking_id: str,
    body: ReviewCreate,
    principal: Principal = Depends(_book),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ReviewOut:
    booking = await BookingRepository(db).get(booking_id)
    if booking is None:
        raise NotFoundError("Booking not found")
    if str(booking.requester_id) != principal.user_id:
        raise ForbiddenError("Only the requester can review this booking")
    if booking.status != "completed":
        raise AppError("You can only review a completed session")

    review_repo = ReviewRepository(db)
    existing, _ = await review_repo.list_paginated(limit=1, offset=0, booking_id=booking_id)
    if existing:
        raise ConflictError("You already reviewed this session")

    review = await review_repo.create(
        school_id=active_school_id(principal),
        booking_id=booking_id,
        tutor_profile_id=booking.tutor_profile_id,
        reviewer_id=principal.user_id,
        rating=body.rating,
        comment=body.comment,
    )

    # Fold the new rating into the tutor's running average.
    profile = await ProfileRepository(db).get(booking.tutor_profile_id)
    if profile is not None:
        new_count = profile.rating_count + 1
        new_avg = (
            (profile.rating_avg * profile.rating_count + body.rating) / new_count
        ).quantize(Decimal("0.01"))
        await ProfileRepository(db).update(profile, rating_avg=new_avg, rating_count=new_count)

    return ReviewOut.model_validate(_ser(review))
