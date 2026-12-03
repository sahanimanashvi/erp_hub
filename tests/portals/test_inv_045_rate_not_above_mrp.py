"""INV-045: Manage Product refuses a selling rate above the printed MRP."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "product-inventory" / "product" / "page.tsx"


def test_the_rate_is_held_to_a_printed_mrp_before_saving() -> None:
    source = PAGE.read_text(encoding="utf-8")
    check = "if (Number(mrp) > 0 && Number(rate) > Number(mrp)) return notify("
    assert source.index(check) < source.index("await store.create(data)")
