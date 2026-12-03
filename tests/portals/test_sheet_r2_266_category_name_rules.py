"""Principal BUG-266 (re-test failed): Manage Product Category saved garbage.

The first rule wanted only a letter, so "a", "Cat!!", "_misc", "asdfgh" and
"jkjkjk" saved, and Inventory Setup's Edit Category took any name at all.
Category names are now 2 to 60 characters with letters, no stray symbols, no
key held down and no keyboard run, one per name, on Product Category, Inventory
Setup's Quick Add, Add Category and Edit Category; codes are letters and digits;
units and suppliers have real names and a supplier a 10-digit mobile. The API
holds the same (record_rules NAMED / UNIQUE_BY / PHONES).
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
RULES_TS = WEB / "portals" / "principal" / "lib" / "transport-rules.ts"
SETUP = (WEB / "app" / "(principal)" / "app" / "(app)" / "setup" / "inventory" / "page.tsx").read_text()
CATEGORY = (WEB / "app" / "(principal)" / "app" / "(app)" / "product-inventory" / "category" / "page.tsx").read_text()
RULES = (ERP / "backend" / "erp-service" / "app" / "record_rules.py").read_text()

needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")


def _problems(names: list[str]) -> list[str | None]:
    script = (f"import {{ nameProblem }} from {json.dumps(str(RULES_TS))};"
              f"console.log(JSON.stringify({json.dumps(names)}.map((n) => nameProblem(n, 'Category name', 60))));")
    out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@needs_node
def test_garbage_category_names_are_refused():
    bad = ["a", "@@@", "Cat!!", "_misc", "aaaa", "asdfgh", "jkjkjk", "qwerty", "12345", "x" * 61]
    assert all(_problems(bad)), list(zip(bad, _problems(bad)))


@needs_node
def test_real_category_names_pass():
    assert _problems(["Stationery", "Sports Equipment", "Lab (Chemistry)", "3M", "Books & Notebooks"]) == [None] * 5


def test_every_category_form_checks_the_name():
    assert 'nameProblem(name, "Category name", 60)' in CATEGORY
    assert SETUP.count('nameProblem(') >= 4  # add, edit, unit, supplier (Quick Add left in round 11, BUG-136)
    assert 'const why = name === editCat.name ? null : nameProblem(name, "Category name", 60);' in SETUP
    assert "codeProblem(" in SETUP


def test_the_api_holds_category_unit_and_supplier_names():
    assert '"inv-category": [("name", "Category name", 60, 2)]' in RULES
    assert '"inv-unit": [("name", "Unit name", 30, 2)]' in RULES
    assert '"inv-supplier": [("name", "Supplier name", 80, 2)]' in RULES
    assert '"inv-category": ("name", _squash,' in RULES
