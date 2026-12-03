"""Principal BUG-71, second round: the school's UPI ID is checked before it is
saved, on the server as well as by Fee Settings' Verify VPA.

The first fix put a Verify button beside the UPI ID only on a server with
Razorpay keys, so the tester saw none and any text saved. Now Verify VPA is
always there, Save needs a changed ID to pass it, and the API refuses a changed
UPI ID that is not name@handle with a handle a UPI app or bank issues
(skolar_common.upi) - a typo such as @okaxix put a QR that pays nobody on every
fee counter. An ID saved before this rule is not refused for a save that leaves
it alone.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app import setting_rules  # noqa: E402
from skolar_common import upi  # noqa: E402
from skolar_common.exceptions import AppError  # noqa: E402


@pytest.mark.parametrize("vpa", ["greenvalley@sbi", "school.fees@okaxis", "9876543210@ybl", "dps-noida@paytm", "a_b@icici"])
def test_real_upi_ids_save(vpa: str) -> None:
    value = {"vpa": vpa, "payee_name": "Green Valley School"}
    setting_rules.check("upi_settings", value)
    assert value["vpa"] == vpa


@pytest.mark.parametrize(
    ("vpa", "why"),
    [
        ("school@okaxix", "@okaxix is not a UPI handle"),        # a typo in the handle
        ("school@gmail.com", "does not look like a UPI ID"),      # an email address
        ("school@", "does not look like a UPI ID"),
        ("school okaxis", "does not look like a UPI ID"),
        ("a@sbi", "does not look like a UPI ID"),                 # a one-letter name
        ("school@xyzbank", "@xyzbank is not a UPI handle"),
    ],
)
def test_a_changed_upi_id_that_fails_is_refused(vpa: str, why: str) -> None:
    with pytest.raises(AppError, match=why):
        setting_rules.check("upi_settings", {"vpa": vpa}, before={"vpa": "greenvalley@sbi"})


def test_the_handle_is_stored_in_lower_case() -> None:
    value = {"vpa": "  GreenValley@OKAXIS "}
    setting_rules.check("upi_settings", value)
    assert value["vpa"] == "GreenValley@okaxis"


def test_an_unchanged_or_empty_id_is_not_rechecked() -> None:
    # Saved before the rule: changing only the payee name still saves.
    setting_rules.check("upi_settings", {"vpa": "old@legacyhandle", "payee_name": "New"}, before={"vpa": "old@legacyhandle"})
    setting_rules.check("upi_settings", {"vpa": "", "payee_name": "X"}, before={"vpa": "greenvalley@sbi"})


def test_the_check_names_the_app_or_bank() -> None:
    found = upi.check_vpa("school@okaxis")
    assert found.ok and found.provider == "Google Pay (Axis Bank)" and found.problem is None
    assert upi.check_vpa("x@ybl").problem is not None  # one-letter name
    assert upi.vpa_problem("fees@hdfcbank") is None
