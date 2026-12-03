"""Principal BUG-297 (round 2): school code "DPS" saved, and the contact number took
more than 10 digits, letters and symbols. The code is 4 to 15 capital letters and
digits with at least one digit; an Indian phone is exactly 10 digits."""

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


def test_the_school_code_rule() -> None:
    assert "SCHOOL_CODE_MIN, SCHOOL_CODE_MAX = 4, 15" in RULES_PY
    assert 'r"(?=.*[0-9])[A-Z0-9]+([/\\-][A-Z0-9]+)*"' in RULES_PY
    assert "code.length < 4 || code.length > 15" in RULES_TS
    assert 'maxLength={15} placeholder="e.g. DPS01 or 12345"' in GENERAL


def test_the_phone_is_ten_digits_and_nothing_else() -> None:
    assert 'set("phone", e.target.value.replace(/\\D/g, "").slice(0, 10))} maxLength={10}' in GENERAL
    assert 'if not re.fullmatch(r"[0-9]{10}", raw):' in RULES_PY
    assert "The phone number is exactly 10 digits, numbers only." in RULES_TS
