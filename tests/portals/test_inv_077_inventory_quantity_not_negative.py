"""INV-077: the inventory register refuses a negative quantity."""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "inventory" / "page.tsx"


def test_the_quantity_field_has_a_floor_of_zero() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert re.search(r'"key": "quantity",\s+"label": "Quantity",\s+"type": "number",\s+"min": 0,', source)
