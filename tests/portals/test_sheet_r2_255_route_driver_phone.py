"""Principal BUG-255 (re-test failed): the driver's phone on New Route.

The first fix dropped the phone box and copied the number off the driver's
record, so New Route showed no +91 box, nothing to check, and the edit screens
behaved differently. Every route form now has the same +91 PhoneInput the other
forms use (10 digits, 6-9 first), filled from the driver's record when one is
picked and editable, on create and on edit; the API checks it as a mobile.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
PAGE = (WEB / "app" / "(principal)" / "app" / "(app)" / "transport" / "page.tsx").read_text()
ROUTE_PAGE = (WEB / "app" / "(principal)" / "app" / "(app)" / "transport" / "route" / "page.tsx").read_text()
STAGE = (WEB / "portals" / "principal" / "components" / "transport-setup" / "RoutesStage.tsx").read_text()
RULES = (ERP / "backend" / "erp-service" / "app" / "transport_rules.py").read_text()


def test_new_route_has_the_plus_91_box_and_checks_it():
    modal = PAGE[PAGE.index("function RouteModal("):PAGE.index("function AssignModal(")]
    assert "<PhoneInput value={f.driver_phone}" in modal
    assert "!isIndianPhone(f.driver_phone)" in modal
    assert "driver_phone: f.driver_phone || undefined" in modal
    # Picking a driver fills it in from their record.
    assert "driver_phone: phoneOf(e.target.value) || f.driver_phone" in modal


def test_manage_route_has_it_on_create_and_edit():
    assert "<PhoneInput value={f.phone}" in ROUTE_PAGE
    assert "driver_phone: f.phone || null" in ROUTE_PAGE
    assert 'phone: sanitizePhone(r.driver_phone ?? "") || driverPhone(r.driver_name ?? "")' in ROUTE_PAGE


def test_the_setup_routes_step_has_it_too():
    assert "<PhoneInput value={f.phone}" in STAGE
    assert "!isIndianPhone(phone)" in STAGE


def test_the_cards_show_it_with_the_country_code():
    assert "`+91 ${sanitizePhone(r.driver_phone)}`" in PAGE


def test_the_api_checks_it():
    assert 'check_mobile(fields.get("driver_phone"), "driver\'s phone")' in RULES
