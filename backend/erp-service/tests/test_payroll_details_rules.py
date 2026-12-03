"""Principal BUG-32, BUG-34, BUG-35: Employee Payroll Details checks what the
PF/ESI returns and the bank file depend on.

- With PF not ticked off for the employee, a UAN is required; with ESI, an
  ESIC IP number (since round 6, whatever the school's Payroll Rules switch).
- A PAN, or an account number at an IFSC, already on another employee is refused.
- A malformed UAN / PAN / IFSC is refused in words, not as a regex.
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
    me = _staff(**payroll)
    asyncio.run(pf._check_details(_Db(rules or {}, list(others)), me, payroll, changed=changed))


def _sent(payroll: dict) -> set[tuple[str, str]]:
    """The fields a first save of ``payroll`` changes, as save_details works them out."""
    return {(part, k) for part, d in payroll.items() for k in d}


PF_ON = {"pf": {"enabled": True}}
ESI_ON = {"esi": {"enabled": True}}


def test_pf_on_without_uan_is_refused() -> None:
    with pytest.raises(AppError, match="UAN"):
        _check({"statutory": {}}, rules=PF_ON)


def test_pf_on_but_off_for_the_employee_needs_no_uan() -> None:
    # ESI and TDS unticked too: since round 6 each applies unless unticked. The
    # PAN is there because every employee needs one (sheet round 10, BUG-21).
    _check({"statutory": {"pf": False, "esi": False, "tds": False, "pan": "ABCPE1234F"}}, rules=PF_ON)


def test_pf_off_for_the_school_still_needs_a_uan_unless_unticked() -> None:
    # Round 6 (BUG-32/35): PF applies to an employee unless unticked for them,
    # as the payroll run deducts it, so the school's switch being off is no excuse.
    with pytest.raises(AppError, match="UAN"):
        _check({"statutory": {}})
    _check({"statutory": {"pf": False, "esi": False, "tds": False, "pan": "ABCPE1234F"}})


def test_esi_on_without_ip_number_is_refused() -> None:
    with pytest.raises(AppError, match="ESIC"):
        _check({"statutory": {"pf": False}}, rules={**PF_ON, **ESI_ON})


def test_a_pan_on_another_employee_is_refused() -> None:
    other = _staff(statutory={"pan": "ABCDE1234F"})
    with pytest.raises(AppError, match="already recorded"):
        _check({"statutory": {"pan": "abcde1234f"}}, others=[other], changed={("statutory", "pan")})


def test_the_same_account_at_the_same_ifsc_is_refused() -> None:
    other = _staff(bank={"account_no": "123456789", "ifsc": "HDFC0001234"})
    with pytest.raises(AppError, match="salary account"):
        _check(b := {"bank": {"account_no": "123456789", "ifsc": "HDFC0001234"}}, others=[other], changed=_sent(b))


def test_the_same_ifsc_with_another_account_is_fine() -> None:
    other = _staff(bank={"account_no": "123456789", "ifsc": "HDFC0001234"})
    _check(b := {"bank": {"account_no": "987654321", "ifsc": "HDFC0001234"}}, others=[other], changed=_sent(b))


def test_an_account_without_ifsc_is_refused() -> None:
    with pytest.raises(AppError, match="both"):
        _check(b := {"bank": {"account_no": "987654321"}}, changed=_sent(b))


@pytest.mark.parametrize(("part", "body", "words"), [
    ("statutory", {"pan": "ABC123"}, "5 letters"),
    ("statutory", {"uan": "12345"}, "12 digits"),
    ("bank", {"ifsc": "HDFC1234567"}, "11 characters"),
])
def test_formats_are_refused_in_words(part, body, words) -> None:
    with pytest.raises(AppError, match=words):
        pf.check_formats({part: body})


def test_an_edit_is_checked_on_what_it_changes() -> None:
    """PF on, no UAN on file, a malformed PAN saved before the rule: correcting
    the IFSC is not refused for either. Changing the PAN is."""
    stored = {"statutory": {"pan": "ABC123"}, "bank": {"account_no": "987654321", "ifsc": "HDFC0001234"}}
    changed = {("bank", "ifsc")}
    pf.check_formats(stored, changed)
    asyncio.run(pf._check_details(_Db({"pf": {"enabled": True}}, []), _staff(), stored, changed=changed))
    with pytest.raises(AppError, match="5 letters"):
        pf.check_formats(stored, {("statutory", "pan")})
    with pytest.raises(AppError, match="UAN"):
        asyncio.run(pf._check_details(_Db({"pf": {"enabled": True}}, []), _staff(), stored, changed={("statutory", "pf")}))
