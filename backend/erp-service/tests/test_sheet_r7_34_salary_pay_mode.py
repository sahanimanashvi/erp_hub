"""Principal BUG-34, round 7: Employee Payroll Details, salary bank account.

Tester: "it still failed, there is no mandatory icon". Owner's rule: the salary
bank account (account holder, account number, IFSC) is required only while the
employee's salary is paid by bank transfer, and optional for cash or cheque.
How the salary is paid is a new ``pay_mode`` in the bank details JSON
(profile.payroll.bank), so no migration; an employee saved before it has none
and reads as a bank transfer.
"""

from __future__ import annotations

import asyncio
import os
import sys
import types
import uuid
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

from app.api.routes import payroll_files as pf  # noqa: E402

# Statutory that passes on its own (PF, ESI, TDS unticked), so only the bank rule is under test.
NO_SCHEMES = {"pf": False, "esi": False, "tds": False}
FULL_BANK = {"holder": "Asha Rao", "account_no": "1234567890", "ifsc": "SBIN0001234"}


def _staff(payroll: dict):
    return types.SimpleNamespace(
        id=uuid.uuid4(), first_name="Asha", last_name="Rao", employee_no="E1", designation="Clerk",
        profile={"payroll": payroll},
    )


class _Db:
    """First query: the employee being saved; later ones: the other employees (none)."""

    def __init__(self, me) -> None:
        self.me = me

    async def execute(self, *_a, **_k):
        return types.SimpleNamespace(scalar_one_or_none=lambda: self.me, scalars=lambda: iter([]))

    async def flush(self) -> None:
        return None


def _save(stored: dict, body: dict) -> dict:
    me = _staff(stored)
    office = Principal(user_id=str(uuid.uuid4()), school_id=str(uuid.uuid4()), role=Role.HR)
    return asyncio.run(pf.save_details(str(me.id), pf.DetailsIn(**body), office, _Db(me)))


# ---- the mode itself --------------------------------------------------------

def test_no_mode_saved_reads_as_bank_transfer() -> None:
    assert pf.pay_mode({}) == "bank"
    assert pf.pay_mode({"pay_mode": None}) == "bank"
    assert pf.pay_mode({"pay_mode": "cash"}) == "cash"
    assert pf.pay_mode({"pay_mode": "Cheque"}) == "cheque"


def test_an_unknown_mode_is_refused_in_words() -> None:
    with pytest.raises(AppError, match="bank transfer, cash or cheque"):
        _save({"statutory": NO_SCHEMES}, {"bank": {**FULL_BANK, "pay_mode": "upi"}})


def test_the_mode_is_stored_in_the_bank_details_json() -> None:
    out = _save({"statutory": NO_SCHEMES}, {"bank": {"pay_mode": "cash"}})
    assert out["bank"]["pay_mode"] == "cash"


# ---- bank transfer: holder, account number and IFSC are required ------------

@pytest.mark.parametrize("missing, words", [("holder", "account holder"), ("account_no", "account number"), ("ifsc", "IFSC")])
def test_bank_transfer_needs_each_field(missing: str, words: str) -> None:
    bank = {**FULL_BANK, "pay_mode": "bank"}
    bank.pop(missing)
    with pytest.raises(AppError, match=f"bank transfer, so enter the {words}"):
        _save({"statutory": NO_SCHEMES}, {"bank": bank})


def test_an_old_employee_with_no_mode_is_a_bank_transfer_and_needs_the_account() -> None:
    # No pay_mode anywhere: typing only an account number is refused for the missing IFSC / holder.
    with pytest.raises(AppError, match="bank transfer"):
        _save({"statutory": NO_SCHEMES}, {"bank": {"account_no": "1234567890"}})


def test_bank_transfer_with_the_full_account_saves() -> None:
    out = _save({"statutory": NO_SCHEMES}, {"bank": {**FULL_BANK, "pay_mode": "bank"}})
    assert out["bank"]["account_no"] == "1234567890"


def test_switching_back_to_bank_transfer_without_an_account_is_refused() -> None:
    with pytest.raises(AppError, match="bank transfer"):
        _save({"statutory": NO_SCHEMES, "bank": {"pay_mode": "cash"}}, {"bank": {"pay_mode": "bank"}})


# ---- cash or cheque: the account is optional --------------------------------

@pytest.mark.parametrize("mode", ["cash", "cheque"])
def test_cash_or_cheque_needs_no_account(mode: str) -> None:
    out = _save({"statutory": NO_SCHEMES}, {"bank": {"pay_mode": mode, "holder": None, "account_no": None, "ifsc": None}})
    assert out["bank"]["pay_mode"] == mode


def test_cash_still_checks_an_account_that_is_typed() -> None:
    with pytest.raises(AppError, match="both the account number and its IFSC"):
        _save({"statutory": NO_SCHEMES}, {"bank": {"pay_mode": "cash", "account_no": "1234567890"}})


# ---- saves that do not touch the bank are not refused for it ----------------

def test_a_statutory_only_save_is_not_refused_for_an_old_missing_account() -> None:
    # As the other rules here: applied when the save changes a field it reads,
    # so the Android app (no mode picker yet) can still correct a PAN.
    out = _save({"statutory": NO_SCHEMES}, {"statutory": {**NO_SCHEMES, "pan": "ABCPE1234F"}})
    assert out["statutory"]["pan"] == "ABCPE1234F"


def test_sending_bank_for_a_record_with_no_mode_is_not_a_change() -> None:
    # The form always sends pay_mode; "bank" for a record saved before the field is no change,
    # so a PAN-only edit from it is not refused by the bank rule through the API.
    out = _save({"statutory": NO_SCHEMES, "bank": {}}, {"statutory": {**NO_SCHEMES, "pan": "ABCPE1234F"}, "bank": {"pay_mode": "bank"}})
    assert out["statutory"]["pan"] == "ABCPE1234F"


def test_check_bank_required_directly() -> None:
    pf.check_bank_required({"bank": {**FULL_BANK}}, None)
    pf.check_bank_required({"bank": {"pay_mode": "cash"}}, None)
    with pytest.raises(AppError):
        pf.check_bank_required({"bank": {}}, None)
    # Nothing in the bank changed: not applied.
    pf.check_bank_required({"bank": {}}, {("statutory", "pan")})


# ---- the bank's salary file -------------------------------------------------

def test_the_bank_file_says_a_cash_salary_is_left_out_on_purpose() -> None:
    src = (_HERE.parents[1] / "app" / "api" / "routes" / "payroll_files.py").read_text(encoding="utf-8")
    assert 'if pay_mode(bank) != "bank":' in src
    assert 'paid by {pay_mode(bank)}, left out' in src
