"""Principal BUG-70, BUG-72: GST settings need a real legal name and a valid GSTIN."""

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

from skolar_common.exceptions import AppError  # noqa: E402

from app import setting_rules  # noqa: E402

GOOD = {"enabled": True, "gstin": "29ABCDE1234F1Z5", "state_code": "29", "legal_name": "Green Valley Educational Trust"}


def test_a_complete_gst_setup_is_accepted() -> None:
    setting_rules.check("gst_settings", GOOD)


@pytest.mark.parametrize("name", ["", "   ", "test", "Dummy", "ab", "xxxxx", "N/A", "<script>"])
def test_a_blank_or_placeholder_legal_name_is_refused(name) -> None:
    with pytest.raises(AppError):
        setting_rules.check("gst_settings", {**GOOD, "legal_name": name})


def test_a_bad_gstin_or_state_mismatch_is_refused() -> None:
    with pytest.raises(AppError, match="15-character"):
        setting_rules.check("gst_settings", {**GOOD, "gstin": "29ABCDE1234"})
    with pytest.raises(AppError, match="state code"):
        setting_rules.check("gst_settings", {**GOOD, "state_code": "07"})


def test_gst_switched_off_and_other_keys_are_not_checked() -> None:
    setting_rules.check("gst_settings", {"enabled": False, "legal_name": ""})
    # "general" has rules of its own now (the school profile, test_school_profile_rules.py).
    setting_rules.check("upi_settings", {"legal_name": ""})
