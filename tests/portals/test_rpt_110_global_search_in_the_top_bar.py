"""RPT-110: the principal portal's global search box is back, and "/" focuses it.

Global search (§41) was built with its box in the principal top bar. The 21 Oct
top-bar redesign dropped the box, leaving /api/erp/search with no way in, so on
/app pressing "/" focused nothing and no 'Search students, staff, invoices… /'
box existed. The box now sits beside the page title again.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
PRINCIPAL = ERP / "frontend" / "website" / "portals" / "principal"
TOPBAR = PRINCIPAL / "components" / "shell" / "Topbar.tsx"
SEARCH = PRINCIPAL / "components" / "GlobalSearch.tsx"
ROUTE = ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "search.py"
PAGES = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)"


def test_rpt_110_the_top_bar_renders_the_search_box():
    bar = TOPBAR.read_text()
    assert 'import { GlobalSearch } from "@principal/components/GlobalSearch";' in bar
    assert "<GlobalSearch />" in bar


def test_rpt_110_slash_focuses_it_unless_typing_and_one_letter_asks_for_more():
    box = SEARCH.read_text()
    assert 'placeholder="Search students, staff, invoices…  /"' in box
    assert 'e.key === "/" && !typing' in box and "input.current?.focus()" in box
    assert "const MIN_QUERY = 2;" in box
    assert "Keep typing — at least {MIN_QUERY} letters." in box
    # Portal code navigates through the portal's own router, which adds /app.
    assert 'from "@principal/navigation"' in box and 'from "next/navigation"' not in box


def test_rpt_110_every_search_hit_opens_a_page_that_exists():
    hrefs = re.findall(r'f?"(/[a-z][^"{?]*)', ROUTE.read_text().split("@router.get", 1)[1])
    assert hrefs, "no hrefs found in search.py"
    for href in hrefs:
        path = href.rstrip("/")
        assert (PAGES / path.lstrip("/") / "page.tsx").exists() or \
            (PAGES / path.lstrip("/") / "[id]" / "page.tsx").exists(), f"{href} has no page"
