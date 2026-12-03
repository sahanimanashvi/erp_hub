"""Principal sheet TEST 2 BUG-042 / BUG-043: a driver's Aadhaar, licence and
age are held to real shapes by the API, which stores one spelling of each."""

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

from app.record_rules import check, check_unique  # noqa: E402


def _driver(**kw):
    base = {"name": "Ramesh", "license": "MH1420110012345", "phone": "9876543210", "age": "42", "email": "N/A",
            "aadhaar": "234567890123"}
    base.update(kw)
    return base


@pytest.mark.parametrize("typed", ["MH14 20110012345", "mh-14-2011-0012345", "MH14/2011/0012345", "MH.14.2011.0012345"])
def test_042_a_licence_however_it_is_typed_is_stored_as_one_code(typed):
    d = _driver(license=typed)
    check("transport-driver", d, creating=True)
    assert d["license"] == "MH1420110012345"


@pytest.mark.parametrize("bad", ["MH14", "MH142011001234567", "1414201100123456", "MHX420110012345", "ABCDEFGHIJKLMNOPQ"])
def test_042_a_licence_of_the_wrong_shape_is_refused(bad):
    with pytest.raises(AppError):
        check("transport-driver", _driver(license=bad), creating=True)


@pytest.mark.parametrize("bad", ["12345678901", "2345678901234", "23456789012a", "ABCDEFGHIJKL", "1234 5678 9012"])
def test_042_aadhaar_is_twelve_digits(bad):
    with pytest.raises(AppError):
        check("transport-driver", _driver(aadhaar=bad), creating=True)


def test_042_aadhaar_is_stored_as_digits():
    d = _driver(aadhaar="2345-6789 0123")
    check("transport-driver", d, creating=True)
    assert d["aadhaar"] == "234567890123"


@pytest.mark.parametrize("bad", ["10000000000", "17", "71", "0", "-30", "42.5", "abc"])
def test_043_age_is_18_to_70(bad):
    with pytest.raises(AppError):
        check("transport-driver", _driver(age=bad), creating=True)


@pytest.mark.parametrize("ok", ["18", "70", " 042 ", 35])
def test_043_a_real_age_is_kept(ok):
    d = _driver(age=ok)
    check("transport-driver", d, creating=True)
    assert d["age"] == str(int(str(ok).strip()))


def test_043_a_new_driver_needs_an_age():
    for blank in ("", "N/A", None):
        with pytest.raises(AppError):
            check("transport-driver", _driver(age=blank), creating=True)


def test_old_records_still_take_an_edit():
    """Stored before these rules: an edit that leaves them alone is not refused."""
    old = _driver(license="DL-123", age="10000000000", aadhaar="")
    check("transport-driver", {**old, "phone": "9123456780"}, creating=False, before=old)
    with pytest.raises(AppError):
        check("transport-driver", {**old, "age": "99"}, creating=False, before=old)


def test_one_driver_per_licence_however_it_is_typed():
    others = [_driver(license="MH1420110012345")]
    with pytest.raises(AppError):
        check_unique("transport-driver", _driver(license="MH14/2011/0012345"), others, changed=None)
    check_unique("transport-driver", _driver(license="MH1420110099999"), others, changed=None)
