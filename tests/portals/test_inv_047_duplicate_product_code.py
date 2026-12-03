"""INV-047: Manage Product refuses a product code or barcode another product already has."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "product-inventory" / "product" / "page.tsx"


def test_both_are_checked_and_named_in_the_refusal() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "is already used by ${sameCode.name}" in source
    assert "is already used by ${sameBarcode.name}" in source


def test_the_check_comes_before_the_save() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert source.index("if (sameBarcode) return notify(") < source.index("await store.create(data)")
