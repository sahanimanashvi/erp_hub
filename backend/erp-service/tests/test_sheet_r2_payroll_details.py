"""Principal BUG-32, BUG-34, BUG-35 (round 2): Employee Payroll Details.

The first fix tied the UAN / ESIC requirement to the school's Payroll Rules
switch, which is off by default, so on a school that had not switched PF on the
PF and ESI ticks sat there with no star on UAN or ESIC and saved without them.
Now the employee's own tick decides; never set, the school's switch does.

Also: an account number already on another employee is refused whatever IFSC it
is typed with (same IFSC + different account stays fine: colleagues at one
branch), and TDS ticked needs a PAN.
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

from app.api.routes import payroll_files as pf  # noqa: E402


def _staff(**payroll):
    return types.SimpleNamespace(id=uuid.uuid4(), first_name="Asha", last_name="Rao", profile={"payroll": payroll})


class _Db:
    """The one query: the other employees. ``rules`` (the school's Payroll Rules)
    is kept to show it no longer decides: since round 6 a scheme applies to an
    employee unless it is unticked for them, whatever the school's switch."""

    def __init__(self, rules: dict, others: list) -> None:
        self.rules, self.others, self.calls = rules, others, 0

    async def execute(self, *_a, **_k):
        self.calls += 1
        return types.SimpleNamespace(scalars=lambda: iter(self.others))


def _check(payroll: dict, *, rules=None, others=(), changed=None) -> None:
    asyncio.run(pf._check_details(_Db(rules or {}, list(others)), _staff(**payroll), payroll, changed=changed))


# -- BUG-32 / BUG-35: a ticked PF or ESI needs its number, school switch or not --

def test_pf_ticked_for_the_employee_needs_a_uan_while_the_school_switch_is_off() -> None:
    with pytest.raises(AppError, match="UAN"):
        _check({"statutory": {"pf": True}}, changed={("statutory", "pf")})


def test_esi_ticked_for_the_employee_needs_an_esic_number_while_the_school_switch_is_off() -> None:
    with pytest.raises(AppError, match="ESIC"):
        _check({"statutory": {"esi": True}}, changed={("statutory", "esi")})


def test_a_ticked_pf_with_its_uan_saves() -> None:
    # With a PAN: every employee needs one since sheet round 10 (BUG-21).
    _check({"statutory": {"pf": True, "uan": "100200300400", "pan": "ABCPE1234F"}}, changed={("statutory", "pf"), ("statutory", "uan")})


def test_unticked_pf_needs_no_uan_even_when_the_school_has_pf_on() -> None:
    _check({"statutory": {"pf": False, "pan": "ABCPE1234F"}}, rules={"pf": {"enabled": True}}, changed={("statutory", "pf")})


def test_never_set_applies_as_the_payroll_run_deducts() -> None:
    # Round 6: a tick never set applies (hr._slip_input deducts unless it is False),
    # not the school's switch, which is off by default and left the form unstarred.
    assert pf.applies({}, "pf") is True
    assert pf.applies({"pf": True}, "pf") is True
    assert pf.applies({"pf": False}, "pf") is False


def test_tds_ticked_needs_a_pan() -> None:
    with pytest.raises(AppError, match="PAN"):
        _check({"statutory": {"tds": True}}, changed={("statutory", "tds")})


# -- BUG-34: duplicate account numbers and PAN validation --

def test_the_same_account_number_under_another_ifsc_is_refused() -> None:
    other = _staff(bank={"account_no": "123456789012", "ifsc": "HDFC0001234"})
    with pytest.raises(AppError, match="already Asha Rao's salary account at HDFC0001234"):
        _check({"bank": {"account_no": "123456789012", "ifsc": "SBIN0000456"}}, others=[other], changed={("bank", "account_no"), ("bank", "ifsc")})


def test_the_same_ifsc_with_a_different_account_number_is_a_colleague_and_fine() -> None:
    other = _staff(bank={"account_no": "123456789012", "ifsc": "HDFC0001234"})
    _check({"bank": {"account_no": "999888777666", "ifsc": "HDFC0001234"}}, others=[other], changed={("bank", "account_no"), ("bank", "ifsc")})


def test_a_malformed_pan_is_refused_in_words() -> None:
    with pytest.raises(AppError, match="5 letters, 4 digits and a letter"):
        pf.check_formats({"statutory": {"pan": "ABCD1234F"}})


def test_a_pan_already_on_another_employee_is_refused_however_it_is_typed() -> None:
    other = _staff(statutory={"pan": "ABCPE1234F"})
    with pytest.raises(AppError, match="already recorded for Asha Rao"):
        _check({"statutory": {"pan": "abcpe1234f".upper()}}, others=[other], changed={("statutory", "pan")})
