"""Sheet round 11, Inventory & Store: Purchase Orders and the Student Store (BUG-146 to BUG-152).

The order arithmetic (portals/principal/lib/purchase-orders.ts) runs here under
node; the screens are pinned by what they render. The API's half is
backend/erp-service/tests/test_sheet_r11_purchase_and_store.py.
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
LIB = WEB / "portals" / "principal" / "lib" / "purchase-orders.ts"
PO_EDITOR = (WEB / "portals" / "principal" / "components" / "inventory" / "PurchaseOrderEditor.tsx").read_text()
ORDER_EDITOR = (WEB / "portals" / "principal" / "components" / "inventory" / "StoreOrderEditor.tsx").read_text()
PROCUREMENT = (APP / "procurement" / "page.tsx").read_text()
SIDEBAR = (WEB / "portals" / "principal" / "components" / "shell" / "Sidebar.tsx").read_text()
STORE = (WEB / "portals" / "principal" / "lib" / "student-store.ts").read_text()

needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")


def _run(expr: str):
    names = "lineAmounts, orderTotals, poLinesOf, poStatusOf, poPaymentOf, poItemsLabel, taxChoices, taxFor, purchasePriceOf, poRef, statusAfterReceipt"
    script = f"import {{ {names} }} from {json.dumps(str(LIB))}; console.log(JSON.stringify({expr}));"
    out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


# ---- BUG-146: several items, "+ Add Item" -------------------------------------

def test_bug146_the_form_adds_and_removes_item_lines():
    assert "Add Item" in PO_EDITOR and "onClick={addLine}" in PO_EDITOR
    assert "removeLine(l.id)" in PO_EDITOR
    assert "items," in PO_EDITOR  # the lines are saved as the order's `items`
    assert "editor={({ record, close }) => <PurchaseOrderEditor record={record} close={close} />}" in PROCUREMENT


@needs_node
def test_bug146_an_old_one_item_order_reads_as_one_line():
    lines = _run('poLinesOf({item: "Chalk", quantity: 3, unit_cost: 5, tax_rate: 18, status: "Ordered"})')
    assert [(l["product"], l["quantity"], l["unit_cost"], l["received"]) for l in lines] == [("Chalk", 3, 5, 0)]
    assert _run('poItemsLabel({items: [{product: "A4 Paper"}, {product: "Marker"}, {product: "Duster"}]})') == "A4 Paper + 2 more"


# ---- BUG-147: order status apart from payment ----------------------------------

@needs_node
def test_bug147_old_statuses_read_in_the_new_words():
    assert _run('["Ordered","Received","Paid","Cancelled",""].map((s) => poStatusOf({status: s}))') == [
        "Approved", "Completed", "Completed", "Cancelled", "Draft"]
    assert _run('[poPaymentOf({status: "Paid"}), poPaymentOf({status: "Received"}), poPaymentOf({payment_status: "Partially Paid"})]') == [
        "Paid", "Unpaid", "Partially Paid"]
    assert _run('[statusAfterReceipt([{quantity: 5, received: 2}]), statusAfterReceipt([{quantity: 5, received: 5}])]') == [
        "Partially Received", "Completed"]


def test_bug147_the_screen_offers_the_new_statuses_and_a_payment_status():
    lib = LIB.read_text()
    assert '["Draft", "Pending Approval", "Approved", "Partially Received", "Completed", "Cancelled"]' in lib
    assert '["Unpaid", "Partially Paid", "Paid"]' in lib
    assert 'aria-label="Payment Status"' in PO_EDITOR
    assert "Send for approval" in PROCUREMENT and "Approve" in PROCUREMENT and "Receive" in PROCUREMENT


# ---- BUG-148: today or later ----------------------------------------------------

def test_bug148_expected_delivery_is_today_or_later():
    assert 'type="date" value={expected} min={today}' in PO_EDITOR
    assert '"The expected delivery date cannot be in the past."' in PO_EDITOR


# ---- BUG-149: unit cost from the product's purchase price ----------------------

@needs_node
def test_bug149_the_purchase_price_is_the_products_rate():
    assert _run('[purchasePriceOf({rate: 42}), purchasePriceOf({purchasePrice: 7}), purchasePriceOf({})]') == [42, 7, 0]


def test_bug149_picking_a_product_fills_its_price_and_it_stays_editable():
    pick = PO_EDITOR[PO_EDITOR.index("const pickProduct"):PO_EDITOR.index("const addLine")]
    assert "purchasePriceOf(" in pick and "patch.unit_cost = String(price)" in pick
    assert "onChange={(e) => setLine(l.id, { unit_cost: e.target.value })}" in PO_EDITOR


# ---- BUG-150: subtotal, tax, grand total ----------------------------------------

@needs_node
def test_bug150_exclusive_and_inclusive_tax():
    assert _run("lineAmounts(10, 250, 18, false)") == {"subtotal": 2500, "tax_amount": 450, "total": 2950}
    assert _run("lineAmounts(1, 118, 18, true)") == {"subtotal": 100, "tax_amount": 18, "total": 118}
    assert _run("orderTotals([lineAmounts(10, 250, 18, false), lineAmounts(5, 40, 0, false)].map((m, i) => ({...m, quantity: [10, 5][i]})))") == {
        "quantity": 15, "subtotal": 2700, "tax_amount": 450, "total": 3150}


@needs_node
def test_bug150_tax_rules_old_and_new_shapes_and_which_applies():
    rules = json.dumps([
        {"id": "1", "data": {"name": "GST", "rate": 18, "appliesTo": "All Plans", "status": "Active"}},
        {"id": "2", "data": {"name": "Books GST", "rate": 5, "appliesTo": "Product Category", "category": "Books", "taxType": "Inclusive"}},
        {"id": "3", "data": {"name": "Diary", "rate": 12, "appliesTo": "Specific Product", "product": "School Diary"}},
        {"id": "4", "data": {"name": "All", "rate": 18, "appliesTo": "All Products", "taxType": "Exclusive"}},
        {"id": "5", "data": {"name": "Old", "rate": 9, "status": "Inactive"}},
    ])
    choices = _run(f"taxChoices({rules}).map((c) => [c.label, c.inclusive, c.scope])")
    assert choices == [["GST (18%)", False, "other"], ["Books GST (5%)", True, "category"],
                       ["Diary (12%)", False, "product"], ["All (18%)", False, "all"]]
    picks = _run(f"[{{name: 'School Diary', category: 'Books'}}, {{name: 'Atlas', category: 'Books'}}, {{name: 'Pen', category: 'Stationery'}}]"
                 f".map((p) => taxFor(p, taxChoices({rules}))?.label)")
    assert picks == ["Diary (12%)", "Books GST (5%)", "All (18%)"]


def test_bug150_the_form_shows_the_three_totals():
    for testid in ("po-subtotal", "po-tax", "po-grand-total"):
        assert f'data-testid="{testid}"' in PO_EDITOR
    assert ">Subtotal<" in PO_EDITOR and ">Tax Amount<" in PO_EDITOR and ">Grand Total<" in PO_EDITOR


# ---- BUG-151: the student by admission number ----------------------------------

def test_bug151_new_store_order_fetches_the_student_by_admission_number():
    assert "api.searchStudents(term, 20)" in ORDER_EDITOR
    assert "s.admission_no?.trim().toLowerCase() === term.toLowerCase()" in ORDER_EDITOR
    for testid in ("order-student-name", "order-student-adm", "order-student-phone"):
        assert f'data-testid="{testid}"' in ORDER_EDITOR
    assert "api.studentGuardians(s.id)" in ORDER_EDITOR
    add = (APP / "orders" / "add" / "page.tsx").read_text()
    assert "<StoreOrderEditor record={record} close={close} />" in add


# ---- BUG-152: the Student Store, apart from School Inventory -------------------

def test_bug152_the_store_has_its_own_pages_in_the_menu():
    for href, label in (("/orders/products", "Store Products"), ("/orders/stock-in", "Store Inventory In"),
                        ("/orders/stock", "Store Stock"), ("/orders/add", "New Store Order"),
                        ("/orders/my", "Order Fulfilment"), ("/orders/stock-out", "Store Inventory Out")):
        assert f'{{ href: "{href}", label: "{label}", stage: "Student Store" }}' in SIDEBAR
        assert (APP / href.strip("/") / "page.tsx").exists()
    assert '{ href: "/procurement", label: "Purchase Orders", stage: "Orders" }' in SIDEBAR


def test_bug152_store_stock_is_its_own_book():
    assert 'STORE_PRODUCT_MODULE = "inv-store-product"' in STORE
    assert 'STORE_STOCK_IN_MODULE = "inv-store-stock-in"' in STORE
    assert 'STORE_STOCK_OUT_MODULE = "inv-store-stock-out"' in STORE
    assert "INV_STOCK" not in STORE  # nothing of School Inventory's book


def test_bug152_fulfilment_reports_a_short_shelf():
    my = (APP / "orders" / "my" / "page.tsx").read_text()
    assert 'set(r, "Delivered", "Order fulfilled.")' in my
    assert "error?.message" in my
