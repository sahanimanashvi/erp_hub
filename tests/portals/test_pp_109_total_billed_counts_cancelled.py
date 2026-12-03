"""PP-109: the parent's Total Billed counts every invoice, cancelled ones included.

The case raises Term 1 ₹5,000 (unpaid), Bus ₹1,200 (paid) and a Late fee ₹100
(cancelled) for S1 and expects Total Billed ₹6,300. The Fees page left the
cancelled invoice out and showed ₹6,200 (₹27,358 against ₹28,258 on live data).
Outstanding still leaves it out. These run the page's own helper under node.
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess

import pytest

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
FEES = WEB / "portals" / "parent" / "lib" / "fees.ts"
PAGE = WEB / "app" / "(parent)" / "parent" / "(app)" / "fees" / "page.tsx"


def _billed(invoices):
    script = (f"import {{ totalBilled }} from {json.dumps(str(FEES))};"
              f"console.log(JSON.stringify(totalBilled({json.dumps(invoices)})));")
    out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")


@needs_node
def test_pp_109_total_billed_includes_the_cancelled_invoice():
    invoices = [
        {"amount": "5000.00", "status": "pending"},
        {"amount": "1200.00", "status": "paid"},
        {"amount": "100.00", "status": "cancelled"},
    ]
    assert _billed(invoices) == 6300


@needs_node
def test_pp_109_no_invoices_bills_nothing():
    assert _billed([]) == 0


def test_pp_109_the_tile_uses_it_and_outstanding_still_skips_cancelled():
    page = PAGE.read_text()
    assert "const billed = totalBilled(invoices);" in page
    assert 'const isPayable = (s: string) => s !== "paid" && s !== "cancelled";' in page
    assert "const open = invoices.filter((i) => isPayable(i.status));" in page
