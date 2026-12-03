"""STU-155: the parent's My Children card says which class the child is in."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(parent)" / "parent" / "(app)" / "my-children" / "page.tsx").read_text(encoding="utf-8")
PEOPLE = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "people.py").read_text(encoding="utf-8")


def test_the_card_prints_the_class() -> None:
    assert '{child.class_label ?? "No class assigned yet"}' in PAGE


def test_the_childrens_endpoint_sends_the_class() -> None:
    # A parent cannot read /classes or /sections, so the label travels with the child.
    assert "row.class_label = await _section_label(db, child.section_id)" in PEOPLE
