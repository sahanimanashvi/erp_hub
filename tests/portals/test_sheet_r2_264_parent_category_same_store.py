"""Principal BUG-264 (re-test failed): Inventory Setup's Parent Category listed
categories the Categories list did not show.

The parent choices were worked out from the record store separately from the
table, and Add Supplier offered a "General" category nobody made. The Parent
Category choices are now derived from the very rows the Categories table shows
(the active ones), the empty table says there are no categories yet, Add
Supplier offers only real categories, and erp-service refuses a parent that is
not one of the school's categories (record_rules.check_against_others).
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
SETUP = (WEB / "app" / "(principal)" / "app" / "(app)" / "setup" / "inventory" / "page.tsx").read_text()
CATEGORY = (WEB / "app" / "(principal)" / "app" / "(app)" / "product-inventory" / "category" / "page.tsx").read_text()
RULES = (ERP / "backend" / "erp-service" / "app" / "record_rules.py").read_text()
RECORDS = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "records.py").read_text()


def test_parent_choices_come_from_the_rows_the_table_shows():
    # Only main categories take subcategories since sheet round 11 (BUG-135).
    assert "parentCategoryOptions(cats.filter((c) => c.active && isMain(c)).map((c) => c.name))" in SETUP
    assert "parentCategoryOptions(catStore.names)" not in SETUP


def test_no_phantom_general_category():
    assert '<option value="">General</option>' not in SETUP
    # Quick Add left the page in sheet round 11 (BUG-136): the Add Category button adds one.
    assert '"No categories yet. Add one with Add Category."' in SETUP


def test_product_category_page_takes_only_a_listed_parent():
    assert "if (parent && !PARENT_CATEGORIES.includes(parent))" in CATEGORY


def test_the_api_refuses_a_parent_that_is_not_a_category():
    assert "def check_against_others(" in RULES
    assert "is not one of the school's categories" in RULES
    assert "record_rules.check_against_others(module, data, others, changed=changed)" in RECORDS
