"""Principal BUG-248 to BUG-252, BUG-255: buses, drivers and transport fee
types are held to real shapes by the API, not only by the forms."""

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


def _bus(**kw):
    base = {"name": "Bus 1", "number": "KA01AB1234", "seats": 40, "model": "N/A", "gpsId": "N/A", "enabled": True}
    base.update(kw)
    return base


@pytest.mark.parametrize("number", ["KA01AB1234", "ka-01-ab-1234", "DL1CA1234", "22BH1234AB", "MH 12 DE 1433"])
def test_registration_numbers_as_on_the_rc(number):
    check("transport-vehicle", _bus(number=number), creating=True)


@pytest.mark.parametrize("number", ["", "abc", "12345", "KA01AB12345", "BUS-ONE"])
def test_a_garbage_registration_is_refused(number):
    with pytest.raises(AppError):
        check("transport-vehicle", _bus(number=number), creating=True)


@pytest.mark.parametrize("seats", [0, -3, "abc", 101, 66666666666666, "4.5"])
def test_seats_are_1_to_100(seats):
    with pytest.raises(AppError):
        check("transport-vehicle", _bus(seats=seats), creating=True)


def test_an_old_bus_can_still_be_renamed():
    stored = _bus(number="old-bus", seats=66666666666666)
    check("transport-vehicle", {**stored, "name": "Bus 9"}, creating=False, before=stored)


def _driver(**kw):
    base = {"name": "Ramesh", "license": "KA0120190012345", "phone": "9876543210", "age": "42", "email": "N/A",
            "aadhaar": "234567890123"}
    base.update(kw)
    return base


def test_driver_licence_phone_and_age():
    check("transport-driver", _driver(license="KA01 20190012345", phone="+91 98765 43210"), creating=True)
    check("transport-driver", _driver(phone="N/A"), creating=True)
    for bad in ({"license": "12345"}, {"license": "KA012019001234"}, {"phone": "12345"}, {"age": "15"}, {"age": "abc"}):
        with pytest.raises(AppError):
            check("transport-driver", _driver(**bad), creating=True)


def test_email_templates_have_real_addresses_and_limits():
    """Principal BUG-354."""
    good = {"name": "Fee Reminder", "subject": "Fees due", "fromEmail": "office@school.in",
            "ccEmail": "a@school.in, b@school.in", "bccEmail": "", "body": "Dear parent, ..."}
    check("cfg-email-template", good, creating=True)
    for bad in ({"fromEmail": "office@"}, {"ccEmail": "a@school.in, nope"}, {"subject": "x" * 201},
                {"subject": "two\nlines"}, {"body": " "}, {"name": "@@@"}):
        with pytest.raises(AppError):
            check("cfg-email-template", {**good, **bad}, creating=True)
    with pytest.raises(AppError):
        check_unique("cfg-email-template", {"name": "fee  reminder"}, [good], changed=None)


def test_a_new_driver_has_an_aadhaar_number():
    """Principal BUG-351; an old driver without one still takes an edit."""
    check("transport-driver", _driver(aadhaar="2345 6789 0123"), creating=True)
    check("transport-driver", _driver(aadhaar=""), creating=True)  # the installed app sends none
    for bad in ("12345", "123456789012", "abcd56789012"):
        with pytest.raises(AppError):
            check("transport-driver", _driver(aadhaar=bad), creating=True)
    old = {k: v for k, v in _driver().items() if k != "aadhaar"}
    check("transport-driver", {**old, "phone": "9123456780"}, creating=False, before=old)


def test_one_bus_per_registration_however_it_is_spaced():
    others = [_bus(number="KA-01-AB-1234")]
    with pytest.raises(AppError):
        check_unique("transport-vehicle", _bus(number="ka01ab1234"), others, changed=None)
    check_unique("transport-vehicle", _bus(number="ka01ab1234"), others, changed={"seats"})  # untouched on this edit
    check_unique("transport-vehicle", _bus(number="KA01AB9999"), others, changed=None)


@pytest.mark.parametrize("name", ["", "test", "123", "x" * 81, "aa"])
def test_a_fee_type_name_is_a_name(name):
    with pytest.raises(AppError):
        check("fee-transport-fee-type", {"name": name, "mode": "Bus"}, creating=True)


def test_a_real_fee_type_name_saves():
    check("fee-transport-fee-type", {"name": "Bus Fee - Zone A", "mode": "Bus"}, creating=True)


@pytest.mark.parametrize(("module", "data"), [
    ("inv-category", {"name": "@@@"}),
    ("inv-category", {"name": "aaaa"}),
    ("purchase-orders", {"vendor": "test", "item": "Chalk", "quantity": 1, "unit_cost": 5}),
    ("purchase-orders", {"vendor": "3M India", "item": "1234", "quantity": 1, "unit_cost": 5}),
    ("orders", {"student": "Asha Rao", "item": "Diary", "phone": "12345"}),
])
def test_inventory_and_store_names_are_names(module, data):
    """Principal BUG-266 to BUG-268."""
    with pytest.raises(AppError):
        check(module, data, creating=True)


def test_real_inventory_and_store_records_save():
    check("inv-category", {"name": "Stationery"}, creating=True)
    # A purchase order also carries a quantity and a unit cost (BUG-267).
    check("purchase-orders", {"vendor": "3M", "item": "TV", "quantity": 2, "unit_cost": 15000}, creating=True)
    check("orders", {"student": "Asha Rao", "item": "School Diary", "phone": ""}, creating=True)
    stored = {"student": "x", "item": "1", "phone": "12"}
    check("orders", {**stored, "status": "Paid"}, creating=False, before=stored)
