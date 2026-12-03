"""Principal BUG-306 (round 2): creating a house had no choice of which classes it takes.
Add / Edit House has Classes Included (All classes, or the school's classes), kept in
the house_classes settings document, and placing students follows it."""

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


def test_the_form_chooses_the_classes() -> None:
    assert "Classes Included" in HOUSES and "All classes" in HOUSES
    assert "classes: allClasses ? [] :" in HOUSES


def test_the_api_keeps_and_enforces_them() -> None:
    assert 'HOUSE_CLASSES_KEY = "house_classes"' in MEMBERS_PY
    assert "check_house_classes(body.classes, await _class_names(db))" in SETUP_PY
    assert "does not take." in SETUP_PY
    assert "takesClass(house, className.get(x.class_id))" in HOUSES
