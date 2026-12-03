"""Sheet round 11, Inventory & Store setup rows (BUG-135 to BUG-145, BUG-153 to BUG-155).

Source checks; the API side is backend/erp-service/tests/test_sheet_r11_inventory_setup_rules.py.
"""
from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
SETUP = (APP / "setup" / "inventory" / "page.tsx").read_text()
PRODUCT = (APP / "product-inventory" / "product" / "page.tsx").read_text()
CATEGORY = (APP / "product-inventory" / "category" / "page.tsx").read_text()
FIELDS = (APP / "product-inventory" / "additional-fields" / "page.tsx").read_text()
TAX = (APP / "rate-plan-tax" / "tax-rule" / "page.tsx").read_text()
INVENTORY = (APP / "inventory" / "page.tsx").read_text()
LIB = (WEB / "portals" / "principal" / "lib" / "inventory.ts").read_text()
RATES = (WEB / "portals" / "principal" / "lib" / "rate-plans.ts").read_text()
RECORDS = (WEB / "portals" / "principal" / "components" / "RecordsModule.tsx").read_text()
SIDEBAR = (WEB / "portals" / "principal" / "components" / "shell" / "Sidebar.tsx").read_text()
RULES = (ERP / "backend" / "erp-service" / "app" / "record_rules.py").read_text()


def test_bug135_one_form_makes_categories_and_subcategories():
    assert 'const NO_PARENT = "No Parent (main category)";' in SETUP
    assert "function CategoryModal(" in SETUP
    assert '<option value="">{NO_PARENT}</option>' in SETUP
    assert "Creates a subcategory under ${v.parent}." in SETUP
    # Parents are main categories, so the tree is main -> subcategory.
    assert "cats.filter((c) => c.active && isMain(c))" in SETUP
    assert "has subcategories, so it stays a main category" in SETUP


def test_bug136_quick_add_rail_is_gone_and_add_category_stays():
    assert ">Quick Add Category<" not in SETUP
    assert "saveQuick" not in SETUP
    assert 'tab === "categories" ? "Add Category"' in SETUP


def test_bug137_unit_description_status_and_edit():
    assert "function UnitModal(" in SETUP
    assert '<th className={th}>Description</th><th className={th}>Status</th>' in SETUP
    assert "onEdit={() => setEditUnit(u)}" in SETUP
    assert "isActiveStatus(r.data.status)" in LIB  # inactive units leave the pickers
    assert '"inv-unit":' in RULES and "def check_unit(" in RULES


def test_bug138_supplier_mobile_digits_only_ten_to_twelve():
    assert 'e.target.value.replace(/\\D/g, "").slice(0, SUPPLIER_CONTACT_MAX)' in SETUP
    assert "export const SUPPLIER_CONTACT_MIN = 10;" in LIB
    assert "export const SUPPLIER_CONTACT_MAX = 12;" in LIB
    assert "SUPPLIER_CONTACT_MIN, SUPPLIER_CONTACT_MAX = 10, 12" in RULES


def test_bug139_supplier_optional_email_address_gst_and_status():
    for label in ("Email Address", "Address", "GST Number", "Status"):
        assert f"<Lbl{' req' if label == 'Status' else ''}>{label}</Lbl>" in SETUP, label
    assert '{ name: "", contact: "", email: "", address: "", gst: "", category: "", status: "Active" }' in SETUP
    assert "supplierEmailProblem(v.email)" in SETUP and "supplierGstProblem(v.gst)" in SETUP
    assert "def check_supplier(" in RULES


def test_bug140_supplier_list_email_status_actions():
    assert "<th className={th}>Email</th><th className={th}>Category</th><th className={th}>Status</th>" in SETUP
    assert "onEdit={() => setEditSupplier(s)}" in SETUP


def test_bug141_one_category_master():
    assert "export function useCategoryMaster()" in LIB
    assert "useCategoryMaster()" in PRODUCT and "useCategoryMaster()" in INVENTORY
    # The duplicate page leaves the menu but its address still opens and points to Setup.
    assert '{ href: "/product-inventory/category", label: "Product Category"' not in SIDEBAR
    assert '"/product-inventory/category": "/setup/inventory"' in SIDEBAR
    assert 'href="/setup/inventory"' in CATEGORY


def test_bug142_code_required_subcategory_optional_purchase_price_no_opening():
    assert "<Lbl req>Product Code</Lbl>" in PRODUCT
    assert 'if (!code.trim()) return notify("Product code is required");' in PRODUCT
    assert "<Lbl>Product Subcategory</Lbl>" in PRODUCT
    assert "<Lbl req>Purchase Price</Lbl>" in PRODUCT and "Product Rate" not in PRODUCT
    assert "setOpening" not in PRODUCT  # not on the create form
    assert "editing && editing.opening > 0" in PRODUCT  # an older product still shows its opening
    # The stored keys stay: Purchase Orders read `rate`, stock reads `opening`.
    assert "rate: Number(rate) || 0" in PRODUCT
    assert "opening: Number(r.data.opening) || 0" in LIB
    assert '"inv-product": ("code",' in RULES


def test_bug143_additional_fields_can_be_edited():
    assert "onClick={() => startEdit(f)}" in FIELDS
    assert "await store.update({ id: editId, data });" in FIELDS
    assert '{editId ? "Update" : "Submit"}' in FIELDS


def test_bug144_applies_to_products():
    assert 'TAX_APPLIES_TO = [TAX_ALL_PRODUCTS, "Specific Product", "Product Category", "Product Subcategory"]' in RATES
    assert '"All Plans", "Tuition"' not in TAX


def test_bug145_tax_type_and_applicable_picker_with_validation():
    assert 'export const TAX_TYPES = ["Exclusive", "Inclusive"];' in RATES
    assert '{ key: "taxType", label: "Tax Type"' in TAX
    assert 'key: "target"' in TAX and "showWhen:" in TAX and "optionsFrom:" in TAX
    assert "this rule applies to from the list" in TAX
    assert "showWhen?: (vals: Record<string, string>) => boolean;" in RECORDS
    assert "def check_tax_rule(" in RULES


def test_bug153_item_is_a_product():
    assert 'options: invent.productNames' in INVENTORY


def test_bug154_category_from_the_master_not_hardcoded():
    assert '"options": master.names' in INVENTORY
    for name in ('"Furniture"', '"Electronics"', '"Cleaning"'):
        assert name not in INVENTORY


def test_bug155_unit_is_picked_quantity_is_a_number():
    assert '"key": "unit",\n      "label": "Unit",\n      "type": "select",\n      "options": units.names,' in INVENTORY
    assert '"key": "quantity",\n      "label": "Quantity",\n      "type": "number",' in INVENTORY
