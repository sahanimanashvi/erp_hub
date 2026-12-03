"""Principal BUG-267 (re-test failed): Purchase Orders took garbage.

The first fix checked only the vendor and item names in the form, and the API
checked nothing but those: a quantity of 0 or 2.5, a negative or absurd unit
cost, a delivery date in the past and a made-up status all saved through the
API. The form now holds quantity 1 to 1,00,000 (whole), unit cost 0 to one
crore, an expected delivery from today to two years ahead; items are picked
from the school's products (and can be filed under a product category) once it
has any; and erp-service holds all of it (record_rules.check_purchase_order).
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
# Since sheet round 11 (BUG-146) the form is PurchaseOrderEditor, an order of several items.
PAGE = (WEB / "portals" / "principal" / "components" / "inventory" / "PurchaseOrderEditor.tsx").read_text()
RULES = (ERP / "backend" / "erp-service" / "app" / "record_rules.py").read_text()


def test_the_form_checks_quantity_cost_and_date():
    fn = PAGE[PAGE.index("function check()"):PAGE.index("const save = useMutation")]
    assert "quantity must be a whole number of 1 or more." in fn
    assert "unit cost must be a number of 0 or more." in fn
    assert '"The expected delivery date cannot be in the past."' in fn
    assert 'nameProblem(vendor, "Vendor")' in fn and 'nameProblem(l.product, `Item ${n}`)' in fn
    assert "q > PO_QTY_MAX" in fn and "c > PO_COST_MAX" in fn


def test_items_and_categories_come_from_the_schools_inventory():
    assert "productOptions(l.product).map((o) => <option key={o} value={o}>{o}</option>)" in PAGE
    assert "categories.names" in PAGE and 'aria-label="Product Category"' in PAGE


def test_the_api_holds_the_same():
    fn = RULES[RULES.index("def check_purchase_order("):RULES.index("# ---- Student store products")]
    for needle in ('"Quantity"', "Unit cost is required.", "cannot be in the past", "Status is one of"):
        assert needle in fn
    assert "must be a whole number of {low} or more." in RULES
    assert 'elif module == "purchase-orders":' in RULES
