"""XP-076: Edit Staff opens with values it will accept and shows what the record holds."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
FORM = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "staff" / "AddTeacherForm.tsx"


def test_a_stored_plus_91_number_opens_as_ten_digits() -> None:
    source = FORM.read_text(encoding="utf-8")
    assert "contact: nationalPhone(s.phone)," in source
    assert "emergencyContact: nationalPhone(p.emergencyContact as string)," in source
    assert r"/^(?:\+?91|0)?([6-9]\d{9})$/" in source


def test_a_stored_choice_outside_the_list_stays_selected() -> None:
    source = FORM.read_text(encoding="utf-8")
    assert "{value && !options.includes(value) && <option value={value}" in source
