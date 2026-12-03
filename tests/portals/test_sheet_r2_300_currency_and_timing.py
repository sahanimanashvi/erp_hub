"""Principal BUG-300 (round 2): the currency follows the country, and the default class
timing is picked from hour / minute / AM-PM lists rather than typed."""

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


def test_the_currency_is_the_countrys() -> None:
    assert "Set from the country (${form.country})." in GENERAL
    assert 'value["currency"] = COUNTRY_CURRENCY[country]' in RULES_PY
    assert "if (COUNTRY_CURRENCY[country]) out.currency = COUNTRY_CURRENCY[country];" in RULES_TS


def test_the_class_timing_is_picked_not_typed() -> None:
    block = GENERAL[GENERAL.index('<Field label="Default Class Timing"'):]
    block = block[:block.index("</Field>")]
    assert '<TimeSelect label="Day starts"' in block and '<TimeSelect label="Day ends"' in block
    assert 'type="time"' not in block and "<input" not in block
    picker = GENERAL[GENERAL.index("function TimeSelect("):GENERAL.index("export default function")]
    assert picker.count("<select") == 3 and "<input" not in picker
