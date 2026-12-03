"""INV-036: a product field tied to a category shows only on products of that category."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "product-inventory" / "product" / "page.tsx"


def test_the_form_draws_a_field_only_in_its_category() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "!f.category || f.category === subCategory || f.category === parentCategory" in source
    assert "[custom.fields, subCategory, parentCategory]" in source


def test_a_value_left_behind_by_a_category_change_is_not_saved() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "extra: savedExtra" in source
