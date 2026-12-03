"""Bug sheet round 10 (Principal Portal), Admission.

BUG-68: the catchment map's distances were always approximate, because the
school had no place of its own: it was put at a pincode found in its address,
else at its city's centre. School Profile now has the school's Pincode and its
Map location (latitude and longitude, with "Use my current location"), both
optional. The map measures from the location first (exact), else from the
saved pincode's centre, else as before; the approximate notes link to School
Profile to set the location.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
LIB = WEB / "portals" / "principal" / "lib"
PROFILE_PAGE = APP / "setup" / "general" / "page.tsx"
CATCHMENT = APP / "admissions" / "catchment" / "page.tsx"
RULES = ERP / "backend" / "erp-service" / "app" / "setting_rules.py"
ANALYTICS_API = ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "admission_analytics.py"
TYPES = ERP / "packages" / "shared-api" / "src" / "types.ts"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def test_school_profile_has_pincode_and_map_location() -> None:
    page = _r(PROFILE_PAGE)
    assert "pincode: string; latitude: string; longitude: string;" in page
    assert 'pincode: "", latitude: "", longitude: "",' in page  # nothing invented for a new school
    assert '<Field label="Pincode"' in page and '<Field label="Map Location"' in page
    assert 'aria-label="Latitude"' in page and 'aria-label="Longitude"' in page
    # The pincode is checked like the other pincode fields (India Post, through the server).
    assert "usePincodeCheck(india ? form.pincode : \"\", form.state, form.city)" in page
    assert "<PinNote check={pinCheck} />" in page
    assert "pinCheck.blocks" in page
    # Both are optional and checked on save, as the API checks them.
    assert "const where = locationProblem(form);" in page
    # A country change does not carry an Indian pincode with it.
    assert '{ state: "", city: "", pincode: "" }' in page


def test_current_location_only_on_click() -> None:
    page = _r(PROFILE_PAGE)
    assert "Use my current location" in page
    assert "onClick={fillMyLocation}" in page
    # The browser is asked inside the click handler only, never on load.
    assert page.count("navigator.geolocation.getCurrentPosition") == 1
    handler = page[page.index("function fillMyLocation()"):]
    assert "navigator.geolocation.getCurrentPosition" in handler[: handler.index("\n  }\n")]
    assert "PERMISSION_DENIED" in page
    # The principal portal's Permissions-Policy lets its own pages ask (it said geolocation=(), which refused
    # the browser's prompt before it was shown); frames still may not.
    cfg = _r(WEB / "next.config.mjs")
    line = next(ln for ln in cfg.splitlines() if ln.strip().startswith('["/app",'))
    assert "geolocation=(self)" in line


def test_location_rules_match_the_api() -> None:
    lib = _r(LIB / "school-profile.ts")
    assert "export function locationProblem(" in lib
    assert "export const INDIA_LAT: [number, number] = [6, 37.5];" in lib
    assert "export const INDIA_LNG: [number, number] = [68, 97.5];" in lib
    rules = _r(RULES)
    assert "INDIA_LAT, INDIA_LNG = (6.0, 37.5), (68.0, 97.5)" in rules
    assert 'LOCATION_FIELDS = ("pincode", "latitude", "longitude")' in rules
    for msg in ("A pincode is 6 digits.", "Enter the latitude too, or clear the longitude.",
                "The latitude is a number from -90 to 90, like 28.6139.",
                "The longitude is a number from -180 to 180, like 77.2090."):
        assert msg in lib and msg in rules
    # Stored as two numbers; shown in the form's text boxes.
    assert 'for (const k of ["latitude", "longitude"]) if (typeof out[k] === "number") out[k] = String(out[k]);' in lib


def test_catchment_measures_from_the_location_first() -> None:
    api = _r(ANALYTICS_API)
    assert "def school_point(" in api
    assert "SELECT value FROM school_settings WHERE key = 'general' AND school_id = CAST(:s AS uuid)" in api
    assert "exact = setting_rules.school_location(profile)" in api
    assert "pin = setting_rules.school_pincode(profile)" in api
    assert '"placed_by": ("pincode" if school_pin else "city") if school_key else "location" if exact else None,' in api
    assert '"pincode_from": pin_from' in api
    assert 'placed_by?: "location" | "pincode" | "city" | null;' in _r(TYPES)
    assert 'pincode_from?: "profile" | "address" | null;' in _r(TYPES)


def test_catchment_note_says_exact_or_approximate_and_links_to_profile() -> None:
    page = _r(CATCHMENT)
    assert 'const exactSchool = !!schoolAt && d?.school.placed_by === "location";' in page
    assert "Distances are straight-line, from the school's exact map location in School Profile." in page
    assert "approximate: the school is placed at the centre of pincode ${d.school.pincode" in page
    assert 'd.school.pincode_from === "profile"' in page
    # Round 9's notes stay for a school with nothing saved.
    assert "the school is placed at the centre of ${d.school.city ?? \"its city\"}" in page
    assert "from the school's pincode ${d.school.pincode ?? \"\"} (its centre, not the gate)" in page
    assert "{!exactSchool && (" in page
    assert '<Link href="/setup/general"' in page
    assert "Set the school&apos;s map location in School Profile" in page
