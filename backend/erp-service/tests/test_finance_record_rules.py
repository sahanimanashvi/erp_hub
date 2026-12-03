"""Principal BUG-241 to BUG-243, BUG-246: Finance accounts, heads, transfers
and capex completion dates, held by the API and not only the form."""

from __future__ import annotations

import os
import sys
from datetime import date
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes.budget import check_completed_on  # noqa: E402
from app.record_rules import check  # noqa: E402


def _acc(**kw):
    base = {"name": "SBI Current", "type": "Bank", "balance": 5000, "enabled": True, "startDate": "2026-04-01"}
    base.update(kw)
    return base


@pytest.mark.parametrize("balance", [0, 5000, "1250.50"])
def test_an_account_opens_with_nothing_or_more(balance):
    check("fin-account", _acc(balance=balance), creating=True)


@pytest.mark.parametrize("balance", [-1, "-0.01", "abc", None, "", 10**13])
def test_a_negative_or_unreadable_opening_balance_is_refused(balance):
    with pytest.raises(AppError):
        check("fin-account", _acc(balance=balance), creating=True)


def test_account_and_head_names_have_a_limit():
    with pytest.raises(AppError):
        check("fin-account", _acc(name="x" * 81), creating=True)
    with pytest.raises(AppError):
        check("fin-head", {"name": "y" * 81, "type": "Income"}, creating=True)
    with pytest.raises(AppError):
        check("fin-head", {"name": "   ", "type": "Income"}, creating=True)
    check("fin-head", {"name": "Tuition Fee", "type": "Income"}, creating=True)


def test_an_edit_that_leaves_the_balance_alone_is_not_rechecked_on_it():
    stored = _acc(balance=-200, name="z" * 90)  # saved before the rule
    check("fin-account", {**stored, "enabled": False}, creating=False, before=stored)
    with pytest.raises(AppError):
        check("fin-account", {**stored, "balance": -100}, creating=False, before=stored)


@pytest.mark.parametrize("amount", [0, -5, "x"])
def test_a_transfer_moves_something(amount):
    with pytest.raises(AppError):
        check("fin-transfer", {"amount": amount, "from": "Cash", "to": "Bank"}, creating=True)


def test_capex_cannot_be_completed_tomorrow():
    today = date(2026, 11, 16)
    check_completed_on(today, today)
    check_completed_on(None, today)
    with pytest.raises(AppError):
        check_completed_on(date(2026, 11, 17), today)
