"""Principal BUG-310 (round 2): Add House still had a typed Points box, and houses were
not linked to students. Members are the students placed in a house (its Students, or
Auto-assign Students); points are awarded, each with its reason, never typed."""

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


def test_add_house_types_no_counts() -> None:
    modal = HOUSES[HOUSES.index("function HouseModal("):HOUSES.index("Place students in a house")]
    assert "setPoints" not in modal and "setMembers" not in modal
    assert "onSave({ name: name.trim(), color, master: master.trim(), classes:" in modal


def test_students_are_linked_and_points_awarded() -> None:
    assert '@router.post("/houses/auto-assign"' in SETUP_PY and '@router.post("/houses/{house_id}/points"' in SETUP_PY
    assert "autoAssignHouses: () =>" in ENDPOINTS and "awardHousePoints: (id: string" in ENDPOINTS
    assert "Auto-assign Students" in HOUSES and "api.awardHousePoints(id, { points, reason })" in HOUSES
    assert "setMembersOf(h); }," in HOUSES  # a new house opens its Students
