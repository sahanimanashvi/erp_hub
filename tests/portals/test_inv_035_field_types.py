"""INV-035: a product field's Field Type decides how it is drawn on the product form."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGES = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "product-inventory"


def test_a_field_with_choices_cannot_be_saved_without_them() -> None:
    source = (PAGES / "additional-fields" / "page.tsx").read_text(encoding="utf-8")
    assert 'aria-label="Choices"' in source
    assert "parseFieldChoices(b.choices).length < 2" in source
    assert "options: parseFieldChoices(b.choices)" in source


def test_the_product_form_draws_the_field_type() -> None:
    source = (PAGES / "product" / "page.tsx").read_text(encoding="utf-8")
    assert '<ExtraField field={f} value={extra[f.label] ?? ""}' in source
    assert 'f.type === "Dropdown" && choices.length > 0' in source
    assert 'f.type === "Radio" && choices.length > 0' in source
    assert 'f.type === "Checkbox"' in source
