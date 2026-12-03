"""Sheet round 11, Inventory Setup: the API holds the rules the forms hold.

BUG-137 units (description, status), BUG-138/139 suppliers (10-12 digit mobile,
optional email / address / GST, status), BUG-142 product code required and
unique, BUG-144/145 tax rules (Applies To, Tax Type, target).
"""
from __future__ import annotations

import pytest

from app.record_rules import check, check_against_others
from skolar_common.exceptions import ValidationError


def _supplier(**kw):
    return {"name": "City Stationers", "contact": "9820000000", "category": "", **kw}


# ---- BUG-138: the mobile takes digits only, 10 to 12 of them ----------------
@pytest.mark.parametrize("contact", ["9820000000", "919820000000", "02212345678", "+91 98200 00000"])
def test_bug138_ten_to_twelve_digits_pass(contact):
    check("inv-supplier", _supplier(contact=contact), creating=True)


@pytest.mark.parametrize("contact", ["98200abcde", "phone", "12345", "9820000000123", ""])
def test_bug138_letters_short_long_or_blank_are_refused(contact):
    with pytest.raises(ValidationError):
        check("inv-supplier", _supplier(contact=contact), creating=True)


def test_bug138_an_old_contact_is_not_rejudged_on_an_unrelated_edit():
    before = _supplier(contact="12345")
    check("inv-supplier", {**before, "status": "Inactive"}, creating=False, before=before)


# ---- BUG-139: optional email, address, GST; status Active / Inactive -------
def test_bug139_optional_fields_may_be_blank():
    check("inv-supplier", _supplier(email="", address="", gst="", status="Active"), creating=True)
    check("inv-supplier", _supplier(email="sales@city.in", address="MG Road, Pune", gst="27AAPFU0939F1ZV", status="Inactive"), creating=True)


@pytest.mark.parametrize("field,value", [("email", "not-an-email"), ("gst", "12345"), ("status", "Paused"), ("address", "x" * 251)])
def test_bug139_a_given_value_must_be_a_real_one(field, value):
    with pytest.raises(ValidationError):
        check("inv-supplier", _supplier(**{field: value}), creating=True)


# ---- BUG-137: unit description and status ---------------------------------
def test_bug137_unit_description_and_status():
    check("inv-unit", {"name": "Packet", "code": "PKT", "description": "Sealed packet of 10", "status": "Inactive"}, creating=True)
    with pytest.raises(ValidationError):
        check("inv-unit", {"name": "Packet", "code": "PKT", "status": "Gone"}, creating=True)
    with pytest.raises(ValidationError):
        check("inv-unit", {"name": "Packet", "code": "PKT", "description": "x" * 201}, creating=True)


# ---- BUG-142: product code required and one per product --------------------
def test_bug142_product_code_is_required():
    for code in ("", "  ", "N/A", None):
        with pytest.raises(ValidationError):
            check("inv-product", {"name": "Blue Pen", "code": code, "rate": 5}, creating=True)
    check("inv-product", {"name": "Blue Pen", "code": "PEN-01", "rate": 5}, creating=True)


def test_bug142_product_code_is_unique_ignoring_case_and_spacing():
    others = [{"name": "Red Pen", "code": "PEN-01"}, {"name": "Old", "code": "N/A"}]
    with pytest.raises(ValidationError, match="already used"):
        check_against_others("inv-product", {"name": "Blue Pen", "code": " pen-01 "}, others, changed=None)
    check_against_others("inv-product", {"name": "Blue Pen", "code": "PEN-02"}, others, changed=None)
    # An older product whose code nobody touches is not refused for it.
    check_against_others("inv-product", {"name": "Old", "code": "N/A", "rate": 4}, others, changed={"rate"})


def test_bug142_an_old_product_without_a_code_can_still_be_edited():
    before = {"name": "Old", "code": "N/A", "rate": 3}
    check("inv-product", {**before, "rate": 4}, creating=False, before=before)


# ---- BUG-144/145: tax rules ----------------------------------------------------
def _rule(**kw):
    return {"name": "GST", "rate": 18, "taxType": "Exclusive", "appliesTo": "All Products", "status": "Active", **kw}


def test_bug144_applies_to_names_products():
    check("tax-rules", _rule(), creating=True)
    check("tax-rules", _rule(appliesTo="Specific Product", target="Blue Pen"), creating=True)
    check("tax-rules", _rule(appliesTo="Product Category", target="Stationery"), creating=True)
    check("tax-rules", _rule(appliesTo="Product Subcategory", target="Notebooks"), creating=True)
    with pytest.raises(ValidationError):
        check("tax-rules", _rule(appliesTo="Everything"), creating=True)


def test_bug144_an_older_rule_still_saves():
    # "All Plans" was the old option; a rule saved with it (or sent by an older app) is kept.
    check("tax-rules", _rule(appliesTo="All Plans"), creating=True)


@pytest.mark.parametrize("applies", ["Specific Product", "Product Category", "Product Subcategory"])
def test_bug145_a_specific_rule_needs_its_target(applies):
    with pytest.raises(ValidationError, match="Pick the"):
        check("tax-rules", _rule(appliesTo=applies, target=""), creating=True)


@pytest.mark.parametrize("bad", [{"taxType": "Sometimes"}, {"rate": 120}, {"rate": -1}, {"rate": "abc"}])
def test_bug145_tax_type_and_rate_are_validated(bad):
    with pytest.raises(ValidationError):
        check("tax-rules", _rule(**bad), creating=True)
