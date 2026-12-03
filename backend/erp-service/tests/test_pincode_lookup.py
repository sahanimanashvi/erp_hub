"""Principal BUG-52, BUG-54: a pincode fills City, State and Country, and an
unknown or malformed one is said to be so. India Post is not called here."""

from __future__ import annotations

import asyncio
import os
import sys
import types
from pathlib import Path

import pytest

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from skolar_common.exceptions import AppError  # noqa: E402

from app.api.routes import pincode as routes  # noqa: E402

FOUND = [{"Status": "Success", "PostOffice": [
    {"Name": "Haridwar", "District": "Haridwar", "State": "Uttarakhand", "Country": "India"},
    {"Name": "Bhimgoda", "District": "Haridwar", "State": "Uttarakhand", "Country": "India"},
]}]
MISSING = [{"Message": "No records found", "Status": "Error", "PostOffice": None}]


@pytest.fixture(autouse=True)
def _fresh_cache():
    routes._CACHE.clear()
    yield
    routes._CACHE.clear()


def _call(pin: str):
    return asyncio.run(routes.pincode(pin, types.SimpleNamespace()))


def test_a_known_pincode_gives_city_state_and_country(monkeypatch) -> None:
    monkeypatch.setattr(routes, "_fetch", lambda _pin: FOUND)
    out = _call("249401")
    assert (out["city"], out["state"], out["country"]) == ("Haridwar", "Uttarakhand", "India")
    assert out["areas"] == ["Bhimgoda", "Haridwar"]


def test_an_unknown_pincode_is_not_found(monkeypatch) -> None:
    monkeypatch.setattr(routes, "_fetch", lambda _pin: MISSING)
    with pytest.raises(AppError, match="was not found"):
        _call("999999")


@pytest.mark.parametrize("pin", ["24940", "049401", "24940a"])
def test_a_malformed_pincode_is_refused_before_any_lookup(monkeypatch, pin) -> None:
    def boom(_pin):
        raise AssertionError("looked up")
    monkeypatch.setattr(routes, "_fetch", boom)
    with pytest.raises(AppError, match="6 digits"):
        _call(pin)


def test_a_directory_outage_says_so_and_is_not_cached(monkeypatch) -> None:
    def down(_pin):
        raise OSError("unreachable")
    monkeypatch.setattr(routes, "_fetch", down)
    with pytest.raises(AppError) as e:
        _call("249401")
    assert e.value.status_code == 503
    assert "249401" not in routes._CACHE
