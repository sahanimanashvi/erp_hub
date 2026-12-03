"""INV-037: a product field ticked off "Visible in Add Product" is not on the Add Product form."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGES = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "product-inventory"


def test_the_two_checkboxes_are_saved() -> None:
    source = (PAGES / "additional-fields" / "page.tsx").read_text(encoding="utf-8")
    assert "visibleAdd: b.visibleAdd, visibleView: b.visibleView," in source


def test_the_form_draws_and_demands_only_the_visible_fields() -> None:
    source = (PAGES / "product" / "page.tsx").read_text(encoding="utf-8")
    assert "custom.fields.filter((f) => f.visibleAdd !== false)" in source
    assert "for (const f of addFields) {" in source
    assert "{addFields.map((f) => (" in source
