"""Principal BUG-296 (round 2): nothing on the full form looked mandatory. Board, state,
city, school name, email (and the rest the API requires) carry a * on both forms."""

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


def test_required_fields_carry_a_star_on_the_profile_page() -> None:
    for label in ("School Name", "School Code", "Address", "Phone", "Contact Email", "Affiliation Board",
                  "Principal Name", "Country", "State", "City"):
        assert f'<Field label="{label}" req' in GENERAL or f'<Field label="{label}" full req' in GENERAL, label
    assert '<Field label="Registration No." error' in GENERAL  # optional, no star


def test_required_fields_carry_a_star_in_the_setup_wizard() -> None:
    for label in ("School name", "School code", "Board", "Address", "Country", "State", "City", "Phone", "Email", "Principal's name"):
        assert f'<Field label="{label}" required' in WIZARD, label
