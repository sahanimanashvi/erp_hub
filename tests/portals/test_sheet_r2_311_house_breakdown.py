"""Principal BUG-311 (round 2): the members breakdown stayed 0 or wrong. Levels come from
the class's name, not the class sequence, and the columns say the levels the API counts."""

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


def test_levels_come_from_the_class_name() -> None:
    assert "def class_number(name: str | None, level: int | None = None) -> int:" in MEMBERS_PY
    assert "class_number(name, lv)" in MEMBERS_PY


def test_the_columns_name_the_levels_counted() -> None:
    assert "Senior (IX – XII)" in HOUSES and "Middle (VI – VIII)" in HOUSES and "Junior (up to V)" in HOUSES
    assert "Counts as entered for each house" not in HOUSES
    assert '"VI – XII"' not in HOUSES
