"""INV-085: a store order cannot be for nothing, or for minus fifty rupees.

The office saved an order with Quantity 0 and Amount -50, marked Paid. It was
accepted without a word, the row survived a reload, and the screen's own
"Collected" figure went from zero to -50 - so the money a school believes it has
taken was corrupted by a typo nobody was warned about.

RecordsModule already knows how to hold a number field to the range its label
means (`min`, `max`, `integer`), on the input and again when Save is pressed, so
a typed or pasted value cannot slip past the spinner. The three order screens
simply never declared the ranges: Quantity and Amount took anything.

All three are the one `orders` records module and share the Collected figure, so
they are pinned together - fixing only the screen the tester used would leave
the same bad row two clicks away.
"""

from __future__ import annotations

import pathlib
import re

ORDERS = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "orders"
)
SCREENS = {
    "add": ORDERS / "add" / "page.tsx",
    "all": ORDERS / "all" / "page.tsx",
    "my": ORDERS / "my" / "page.tsx",
}
RECORDS_MODULE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "portals" / "principal" / "components" / "RecordsModule.tsx"
)


def _field(source: str, key: str) -> str:
    match = re.search(rf'\{{[^{{}}]*key: "{key}"[^{{}}]*\}}', source)
    assert match, f'no "{key}" field found'
    return match.group(0)


def test_every_order_screen_refuses_a_quantity_of_zero() -> None:
    for name, path in SCREENS.items():
        field = _field(path.read_text(), "quantity")
        assert "min: 1" in field, f"the {name} screen still accepts an order for 0 items: {field}"
        assert "integer: true" in field, f"the {name} screen accepts half an item: {field}"


def test_every_order_screen_refuses_a_negative_amount() -> None:
    for name, path in SCREENS.items():
        field = _field(path.read_text(), "amount")
        assert "min: 0" in field, (
            f"the {name} screen still accepts a negative amount, which takes the "
            f"Collected figure down with it: {field}"
        )


def test_a_free_item_is_still_allowed() -> None:
    """Zero rupees is a real order - a prize, a replacement - so it must not be min 1."""
    for name, path in SCREENS.items():
        field = _field(path.read_text(), "amount")
        assert "min: 1" not in field, f"the {name} screen now refuses an order given free"


def test_the_range_is_enforced_on_save_and_not_only_by_the_spinner() -> None:
    """A typed or pasted -50 never touches the input's own min."""
    source = RECORDS_MODULE.read_text()
    assert "const outOfRange = fields.map((f) => numberError(f, vals[f.key] ?? \"\")).find(Boolean)" in source, (
        "RecordsModule no longer re-checks number ranges when Save is pressed, "
        "so declaring min/max on a field would only move the spinner"
    )
    start = source.index("function numberError(")
    rule = source[start : source.index("\n}", start)]
    assert "f.min !== undefined && n < f.min" in rule, "the minimum is no longer enforced"
    assert "f.integer && !Number.isInteger(n)" in rule, "whole numbers are no longer enforced"
