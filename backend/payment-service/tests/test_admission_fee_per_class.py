"""Admission Settings > Seat Intake by Class: a class can have its own admission fee.

The estimate quotes what the admit flow bills (website lib/admission-fee.ts):
the class's own fee when one is typed (0 there means that class pays none),
otherwise the default ``fee``. A blank box or a class not listed takes the default.
"""

import os
from decimal import Decimal

# Settings the app reads on import; CI has no .env (as the other tests here).
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.api.routes.fee_estimate import _admission_fee_for  # noqa: E402

S = {"fee": "5000", "classFees": {"Class 1": "3000", "Class 9": "0", "Class 10": " "}}


def test_a_class_with_its_own_fee_is_charged_that() -> None:
    assert _admission_fee_for(S, "Class 1") == Decimal(3000)


def test_zero_for_a_class_means_that_class_pays_none() -> None:
    assert _admission_fee_for(S, "Class 9") == Decimal(0)


def test_blank_unlisted_or_unknown_class_takes_the_default() -> None:
    assert _admission_fee_for(S, "Class 10") == Decimal(5000)
    assert _admission_fee_for(S, "Class 5") == Decimal(5000)
    assert _admission_fee_for(S, None) == Decimal(5000)


def test_settings_saved_before_class_fees_existed_still_work() -> None:
    assert _admission_fee_for({"fee": "1000"}, "Class 1") == Decimal(1000)
    assert _admission_fee_for({}, "Class 1") == Decimal(0)
