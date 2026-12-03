"""PP-109: the parent's Next Due Date is the next date still to come.

For QA Student One the tile read "10 Sept 2026" on 31 Oct — an unpaid invoice
already past due — because it took the earliest due date among unpaid invoices.
It now takes the first due date from today on, and counts the overdue ones in its
label instead of hiding them. These run the page's own helper under node.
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


def _next(dates, today):
    script = (f"import {{ nextDue }} from {json.dumps(str(FEES))};"
              f"console.log(JSON.stringify(nextDue({json.dumps(dates)}, {json.dumps(today)})));")
    out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")


@needs_node
def test_pp_109_a_past_due_date_is_not_the_next_one():
    assert _next(["2026-09-10", "2026-11-07", None, "2026-12-01"], "2026-10-31") == {"next": "2026-11-07", "overdue": 1}


@needs_node
def test_pp_109_due_today_counts_as_next_and_none_ahead_reads_none():
    assert _next(["2026-10-31T00:00:00", "2026-09-10"], "2026-10-31") == {"next": "2026-10-31", "overdue": 1}
    assert _next(["2026-09-10"], "2026-10-31") == {"next": None, "overdue": 1}
    assert _next([], "2026-10-31") == {"next": None, "overdue": 0}


def test_pp_109_the_tile_uses_it_and_names_the_overdue():
    page = PAGE.read_text()
    assert "nextDueOf(open.map((i) => i.due_date), localToday())" in page
    assert "${totals.overdue} overdue" in page
