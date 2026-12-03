"""STU-140: the Staff ID card keeps its own design when a student design is applied.

Both card types read and wrote one school setting, "id_card_template", so the
page's separate Student ID / Staff ID designs were one: applying "Emerald" for
students restyled every staff card.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
APP = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)"
SETUP = APP / "setup" / "id-cards" / "page.tsx"
LIB = ERP / "frontend" / "website" / "portals" / "principal" / "lib" / "id-cards.ts"


def test_each_card_type_has_its_own_setting() -> None:
    source = SETUP.read_text(encoding="utf-8")
    assert 'Student: "id_card_template",' in source
    assert 'Staff: "staff_id_card_template",' in source
    assert "api.putSetting(TEMPLATE_KEY[cardType], doc)" in source
    assert 'api.putSetting("id_card_template"' not in source


def test_a_student_save_first_hands_the_shared_design_to_staff() -> None:
    source = SETUP.read_text(encoding="utf-8")
    assert 'if (cardType === "Student" && !(staffOwn && Object.keys(staffOwn).length))' in source
    assert "await api.putSetting(TEMPLATE_KEY.Staff, shared && Object.keys(shared).length ? shared : DEFAULT_TEMPLATE);" in source


def test_switching_type_loads_that_types_design() -> None:
    source = SETUP.read_text(encoding="utf-8")
    assert "load(savedFor(type));" in source


def test_staff_screens_read_and_write_the_staff_design() -> None:
    assert 'export const STAFF_ID_TEMPLATE_KEY = "staff_id_card_template";' in LIB.read_text(encoding="utf-8")
    for page in (APP / "staff" / "page.tsx", APP / "staff" / "id-print" / "page.tsx"):
        source = page.read_text(encoding="utf-8")
        assert 'queryKey: ["setting", STAFF_ID_TEMPLATE_KEY], queryFn: staffIdCardTemplate' in source, page
        assert '"id_card_template"' not in source, page
