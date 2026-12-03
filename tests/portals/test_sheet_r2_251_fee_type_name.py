"""Principal BUG-251 (re-test failed): Manage Transport Fee Type took any name.

The first fix asked only for a letter and at most 80 characters, so "a",
"Bus@@@###", "<b>Fee</b>" and "jkjkjkjk" still saved. A fee type's name is
now 3 to 50 characters, with letters, no stray symbols, no key held down and
no keyboard run, one per session; the form shows the limit and a count, and
erp-service holds the same rule (record_rules NAMED / UNIQUE_BY). These run the
form's own rule under node.
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
RULES = WEB / "portals" / "principal" / "lib" / "transport-rules.ts"
PAGE = WEB / "app" / "(principal)" / "app" / "(app)" / "fees" / "transport-fee-type" / "page.tsx"
RECORD_RULES = ERP / "backend" / "erp-service" / "app" / "record_rules.py"

needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")


def _problems(names: list[str]) -> list[str | None]:
    script = (f"import {{ feeTypeNameProblem }} from {json.dumps(str(RULES))};"
              f"console.log(JSON.stringify({json.dumps(names)}.map((n) => feeTypeNameProblem(n))));")
    out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@needs_node
def test_real_fee_type_names_pass():
    assert _problems(["Bus Fee - Zone A", "AC Bus Fee", "Van (North)", "Bus Fee & Escort"]) == [None] * 4


@needs_node
def test_garbage_fee_type_names_are_refused():
    bad = ["ab", "x" * 51, "Bus@@@###", "<b>Fee</b>", "Fee_type", "-Bus fee", "aaaab fee", "jkjkjkjk", "asdfgh", "12345", "test"]
    assert all(_problems(bad)), list(zip(bad, _problems(bad)))


def test_the_form_uses_the_fee_type_rule_and_shows_the_limit():
    page = PAGE.read_text()
    assert "feeTypeNameProblem(n)" in page
    assert "maxLength={FEE_TYPE_NAME_MAX}" in page
    assert "{name.trim().length}/{FEE_TYPE_NAME_MAX}" in page


def test_the_api_holds_the_same_limits():
    src = RECORD_RULES.read_text()
    assert '"fee-transport-fee-type": [("name", "Fee type name", 50, 3)]' in src
    assert '"fee-transport-fee-type": (("name", "session")' in src
