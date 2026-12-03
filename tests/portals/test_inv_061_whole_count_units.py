"""INV-061: a count unit like Packet or Piece takes whole numbers; a measure like Kg may not."""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGES = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "product-inventory"
LIB = ERP / "frontend" / "website" / "portals" / "principal" / "lib" / "inventory.ts"


def test_only_measures_may_be_part_of_a_unit() -> None:
    pattern = re.search(r"const MEASURE_UNIT = /(.+?)/i;", LIB.read_text(encoding="utf-8")).group(1)
    for measure in ("Kg", "Litre", "ml", "Metre"):
        assert re.match(pattern, measure, re.I), measure
    for count in ("Piece", "Packet", "Box", "Set", "Pair", "Dozen"):
        assert not re.match(pattern, count, re.I), count


def test_both_stock_screens_check_before_saving() -> None:
    for page in ("stock-in", "stock-out"):
        source = (PAGES / page / "page.tsx").read_text(encoding="utf-8")
        assert "!Number.isInteger(qty) && wholeUnitsOnly(invent.unitOf(product))" in source, page
