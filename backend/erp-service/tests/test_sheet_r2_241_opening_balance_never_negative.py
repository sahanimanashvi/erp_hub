"""Principal BUG-241, second round: an opening balance is never negative, on
either screen that takes one - Finance > Create Finance Account and Chart of
Accounts (where the income and expense heads' accounts are) - and in the API
behind each, so a negative cannot be sent around the form.

The form side (no minus sign can be typed or pasted) is checked by
tests/portals/test_sheet_r2_241_opening_balance_non_negative.py.
"""

from __future__ import annotations

import os
import sys
from decimal import Decimal
from pathlib import Path

import pytest
from pydantic import ValidationError as PydanticError

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app.api.routes.ledger import AccountIn, AccountPatch  # noqa: E402
from app.record_rules import check  # noqa: E402
from skolar_common.exceptions import AppError  # noqa: E402

ACCOUNT = {"code": "4100", "name": "Tuition Fee", "acc_type": "income"}


@pytest.mark.parametrize("side", ["opening_debit", "opening_credit"])
def test_a_ledger_account_refuses_a_negative_opening(side: str) -> None:
    with pytest.raises(PydanticError):
        AccountIn(**ACCOUNT, **{side: Decimal("-5000")})
    with pytest.raises(PydanticError):
        AccountPatch(**{side: Decimal("-0.01")})


def test_a_ledger_account_takes_zero_and_more() -> None:
    assert AccountIn(**ACCOUNT, opening_debit=Decimal("0")).opening_debit == 0
    assert AccountPatch(opening_credit=Decimal("1250.50")).opening_credit == Decimal("1250.50")


@pytest.mark.parametrize("balance", [-1, -0.01, "-5000", "abc"])
def test_a_finance_account_refuses_a_negative_or_non_number(balance) -> None:
    data = {"name": "SBI Current", "type": "Bank", "balance": balance, "enabled": True}
    with pytest.raises(AppError):
        check("fin-account", data, creating=True)


def test_a_finance_account_edit_cannot_go_negative() -> None:
    before = {"name": "SBI Current", "type": "Bank", "balance": 500, "enabled": True}
    with pytest.raises(AppError, match="0 or more"):
        check("fin-account", {**before, "balance": -10}, creating=False, before=before)
