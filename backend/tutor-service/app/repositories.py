"""Repositories — thin subclasses of the shared generic BaseRepository."""

from __future__ import annotations

from skolar_common.repository import BaseRepository

from app import models


class ProfileRepository(BaseRepository[models.TutorProfile]):
    model = models.TutorProfile


class BookingRepository(BaseRepository[models.TutorBooking]):
    model = models.TutorBooking


class ReviewRepository(BaseRepository[models.TutorReview]):
    model = models.TutorReview
