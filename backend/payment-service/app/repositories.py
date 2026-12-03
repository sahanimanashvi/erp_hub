"""Repositories — thin subclasses of the shared generic BaseRepository."""

from __future__ import annotations

from skolar_common.repository import BaseRepository

from app import models


class FeeItemRepository(BaseRepository[models.FeeItem]):
    model = models.FeeItem


class InvoiceRepository(BaseRepository[models.Invoice]):
    model = models.Invoice


class PaymentRepository(BaseRepository[models.Payment]):
    model = models.Payment


class FeeSubmissionRepository(BaseRepository[models.FeeSubmission]):
    model = models.FeeSubmission
