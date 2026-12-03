"""Unit tests: schema validation, status derivation, serialization."""

from __future__ import annotations

import os
import uuid
from decimal import Decimal

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes.payments import _status_for  # noqa: E402
from app.api.serialize import orm_to_dict  # noqa: E402
from app.models import Invoice  # noqa: E402
from app.schemas import FeeItemCreate, PaymentCreate  # noqa: E402
from pydantic import ValidationError  # noqa: E402


def test_status_derivation():
    assert _status_for(Decimal("100"), Decimal("0")) == "pending"
    assert _status_for(Decimal("100"), Decimal("40")) == "partial"
    assert _status_for(Decimal("100"), Decimal("100")) == "paid"
    assert _status_for(Decimal("100"), Decimal("120")) == "paid"  # overpay clamps to paid


def test_fee_item_amount_must_be_positive():
    with pytest.raises(ValidationError):
        FeeItemCreate(name="Tuition", amount=Decimal("0"))
    assert FeeItemCreate(name="Tuition", amount=Decimal("5000")).amount == Decimal("5000")


def test_payment_method_validation():
    with pytest.raises(ValidationError):
        PaymentCreate(amount=Decimal("100"), method="crypto")
    assert PaymentCreate(amount=Decimal("100"), method="upi").method == "upi"


def test_payment_amount_positive():
    with pytest.raises(ValidationError):
        PaymentCreate(amount=Decimal("-5"))


def test_orm_to_dict_stringifies_uuids():
    inv = Invoice(id=uuid.uuid4(), school_id=uuid.uuid4(), recipient_user_id=uuid.uuid4(),
                  title="Tuition", amount=Decimal("5000"), amount_paid=Decimal("0"),
                  status="pending")
    d = orm_to_dict(inv)
    assert isinstance(d["id"], str)
    assert isinstance(d["recipient_user_id"], str)
    assert d["student_id"] is None
    assert d["title"] == "Tuition"
