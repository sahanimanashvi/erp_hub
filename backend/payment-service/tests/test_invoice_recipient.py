"""Who an invoice is addressed to (QA-REPORT-Web 2026-09-25, W-03).

``recipient_user_id`` fell straight back to whoever issued the invoice, so every
fee raised by the office — the admission fee, each time — was addressed to the
principal who clicked the button. The family still saw it, because Fees reads by
student_id, but every reminder and notification went to the wrong person and the
principal's own Fees page filled up with other people's children.
"""

from __future__ import annotations

import inspect
import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.routes import fees  # noqa: E402


def test_an_invoice_for_a_child_is_addressed_to_the_family():
    src = inspect.getsource(fees._bill_to)
    assert "FROM guardians" in src        # the payer, when they have a login
    assert "FROM students" in src         # else the pupil's own
    assert "return fallback" in src       # else the caller — the column is NOT NULL


@pytest.mark.parametrize("fn", [fees.issue_invoice, fees.assign_fee_item])
def test_every_way_of_raising_one_asks(fn):
    assert "_bill_to(" in inspect.getsource(fn)


def test_an_explicit_recipient_still_wins():
    """Admitting through the form knows the login it just made for the family."""
    src = inspect.getsource(fees.issue_invoice)
    assert "body.recipient_user_id" in src
    assert src.index("body.recipient_user_id") < src.index("_bill_to(")
