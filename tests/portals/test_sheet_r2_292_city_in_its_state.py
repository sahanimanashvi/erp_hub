"""Principal BUG-292 (round 2): "New Delhi" saved under "Uttar Pradesh". State is a
searchable list, City is that state's cities or "Other", and a city of another state
is refused on every save, by the form and by the API."""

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


def test_state_is_a_searchable_list_and_city_follows_it() -> None:
    assert "options={STATE_OPTIONS}" in GENERAL and 'searchPlaceholder="Type to search states…"' in GENERAL
    assert "options={cityOptions(form.state)}" in GENERAL and 'customLabel="Other (type the city)"' in GENERAL
    assert "disabled={!form.state}" in GENERAL
    assert '<datalist id="setup-state-cities">' not in GENERAL  # the free-text box is gone
    assert "options={STATE_OPTIONS}" in WIZARD and "options={cityOptions(form.state)}" in WIZARD


def test_the_city_is_checked_on_every_save() -> None:
    # Not only when the city or state changed: the whole profile is checked.
    assert "const problem = profileFieldProblem(form);" in GENERAL
    assert "is in ${home}, not ${state}." in RULES_TS and 'f"{city} is in {home}, not {state}."' in RULES_PY
    assert 'moved("country", "state", "city")' not in RULES_PY
    assert "is a state, not a city of" in RULES_TS and "is a state, not a city of" in RULES_PY
