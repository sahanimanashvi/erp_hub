"""Principal BUG-293 (round 2): the profile saved with Contact Email, Phone, Address,
School Code, Registration No. and Principal Name all empty, because a profile stored
before the rules was checked only on the boxes a save changed."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
GENERAL = (WEB / "app" / "(principal)" / "app" / "(app)" / "setup" / "general" / "page.tsx").read_text(encoding="utf-8")
HOUSES = (WEB / "app" / "(principal)" / "app" / "(app)" / "setup" / "houses" / "page.tsx").read_text(encoding="utf-8")
WIZARD = (WEB / "portals" / "principal" / "components" / "school-setup" / "ProfileStage.tsx").read_text(encoding="utf-8")
RULES_TS = (WEB / "portals" / "principal" / "lib" / "school-profile.ts").read_text(encoding="utf-8")
RULES_PY = (ERP / "backend" / "erp-service" / "app" / "setting_rules.py").read_text(encoding="utf-8")
SETUP_PY = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "setup.py").read_text(encoding="utf-8")
MEMBERS_PY = (ERP / "backend" / "erp-service" / "app" / "house_members.py").read_text(encoding="utf-8")
COMPLETE_PY = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "completeness.py").read_text(encoding="utf-8")
ENDPOINTS = (ERP / "packages" / "shared-api" / "src" / "endpoints.ts").read_text(encoding="utf-8")


def test_every_required_field_is_required_on_every_save() -> None:
    for k in ("schoolCode", "address", "phone", "email", "principalName"):
        assert f'"{k}":' in RULES_PY.split("PROFILE_REQUIRED = {", 1)[1].split("}", 1)[0]
        assert f"{k}:" in RULES_TS.split("PROFILE_REQUIRED: Record<string, string> = {", 1)[1].split("};", 1)[0]
    assert "if is_profile_save(value, before):" in RULES_PY
    # The old "first save, then what changes" rule is gone from both sides.
    assert "first || moved(k)" not in RULES_TS and "(first or k in value and moved(k))" not in RULES_PY


def test_the_email_has_a_real_shape() -> None:
    assert "Enter a valid contact email, like office@school.edu.in." in RULES_TS
    assert 'if not _EMAIL.fullmatch(v("email")):' in RULES_PY


def test_the_field_at_fault_is_shown_on_the_form() -> None:
    assert "setBadField(problem.field);" in GENERAL
    assert 'error={errFor("email")}' in GENERAL and 'error={errFor("phone")}' in GENERAL
