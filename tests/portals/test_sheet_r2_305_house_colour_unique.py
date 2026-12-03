"""Principal BUG-305 (round 2): two houses with the same colour gave no error. "blue"
and its hex #3b82f6 are one colour, hex is compared case-blind, and the clash is said
as soon as the colour is picked."""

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


def test_the_api_compares_the_colour_itself() -> None:
    assert "color = house_hex(fields.get(\"color\"))" in SETUP_PY
    assert "A house with this colour already exists" in SETUP_PY


def test_the_form_says_it_when_the_colour_is_picked() -> None:
    assert "const colorKey = (c: string) => hexOf(c).toLowerCase();" in HOUSES
    assert "A house with this colour already exists (${clash}). Choose another colour." in HOUSES
    assert "disabled={saving || !!clash}" in HOUSES
