"""Principal BUG-233: a stored "None" surname and a designation of digits were
counted in the Staff HR reports. The staff record refuses them."""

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

from types import SimpleNamespace  # noqa: E402

from pydantic import ValidationError  # noqa: E402
from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes.people import check_staff_edit  # noqa: E402
from app.schemas import StaffCreate, StaffUpdate  # noqa: E402


@pytest.mark.parametrize("last", ["None", "none", "null", "  ", "", None])
def test_a_missing_last_name_is_stored_as_none(last):
    assert StaffCreate(first_name="Divyansh", last_name=last).last_name is None
    assert StaffUpdate(last_name=last).last_name is None


def test_a_real_last_name_is_kept():
    assert StaffCreate(first_name="Asha", last_name=" Rao ").last_name == "Rao"


@pytest.mark.parametrize("bad", ["3425567894", "   ", "x" * 81, "--"])
def test_a_designation_is_a_role_in_words(bad):
    with pytest.raises(ValidationError):
        StaffCreate(first_name="A", designation=bad)
    # On an edit it is refused only when the edit changes it (test_edit_checked_on_what_it_changes).
    with pytest.raises(AppError):
        check_staff_edit(StaffUpdate(designation=bad).model_dump(exclude_unset=True), SimpleNamespace(designation="Teacher"))


def test_designation_spacing_is_tidied_and_absent_means_unchanged():
    assert StaffCreate(first_name="A", designation="  Senior   Teacher ").designation == "Senior Teacher"
    assert StaffCreate(first_name="A").designation == "Teacher"
    assert StaffUpdate().designation is None
