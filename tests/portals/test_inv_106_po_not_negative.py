"""INV-106: a purchase order refuses a negative quantity or unit cost, so spend cannot go below zero."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "procurement" / "page.tsx"


def test_quantity_and_unit_cost_have_a_floor_of_zero() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert '{ key: "quantity", label: "Quantity", type: "number", min: 0 }' in source
    assert '{ key: "unit_cost", label: "Unit Cost (INR)", type: "number", min: 0 }' in source
