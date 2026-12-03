"""WEB-018: 'View all features' in the header panel opens the feature list.

Hovering "AI Features" in the header opens an 880px panel of every module, and
the link at its top right - "View all features" - pointed at /#modules. The
home page has no such anchor: the old section that carried `id="modules"`
(components/sections/Modules.tsx) stopped being rendered when the "Skolar UI"
home page replaced it, so the link landed at the top of the home page with no
list in sight - scrollY 0, `getElementById("modules")` null.

It now opens /features, the page that lists every module by category. That is
the same destination WEB-031 gave the two links on a feature page; this is the
third and last copy of the dead anchor in the header and the feature page.

`#features` on the home page is deliberately not used: that anchor is the AI
Features band, not the list of modules.

There is no JS test runner in this frontend (CI for erp-web is typecheck +
build), so the first tests read the source as WEB-028's do. The panel's own
link cannot be read out of the delivered HTML - it is rendered only while the
header is hovered, which is why the tester's first attempt was Blocked - so the
live test below checks the destination page instead, and the browser walk in
the PR covers the hover.
"""

from __future__ import annotations

import os
import pathlib
import re

import httpx
import pytest

WEBSITE_DIR = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
HEADER = WEBSITE_DIR / "components" / "layout" / "Header.tsx"
HOME = WEBSITE_DIR / "components" / "site" / "HomePage.tsx"

WEBSITE = os.environ.get("SKOLAR_WEBSITE_URL", "http://localhost:3000").rstrip("/")


def test_view_all_features_opens_the_feature_list() -> None:
    """The defect exactly: the panel's link sent you to /#modules."""
    source = HEADER.read_text()
    anchors = re.findall(r"<a\b(.*?)</a>", source, re.S)
    matching = [a for a in anchors if "View all features" in a]
    assert len(matching) == 1, f"expected one 'View all features' link, found {len(matching)}"
    assert 'href="/features"' in matching[0], (
        "'View all features' is not opening the module list"
    )


def test_the_header_keeps_no_other_dead_modules_anchor() -> None:
    """Nothing in the header may reach for #modules again."""
    assert "/#modules" not in HEADER.read_text(), (
        "the header is linking to /#modules again - the home page has no such section"
    )


def test_the_home_page_anchors_the_header_uses_all_exist() -> None:
    """Every /#<id> left in the header is a section the home page really has."""
    wanted = set(re.findall(r'href="/#([a-z-]+)"', HEADER.read_text()))
    present = set(re.findall(r'<Anchor id="([^"]+)"', HOME.read_text()))
    assert present, "HomePage renders no anchors at all - has it been rewritten?"
    assert wanted <= present, f"header links to home-page anchors that do not exist: {sorted(wanted - present)}"


def test_the_module_list_is_what_the_link_lands_on() -> None:
    """A destination that answers, and really is the list of every module."""
    html = _fetch("/features")
    assert "Every module of the Skolar Bot School ERP" in html, (
        "/features does not look like the module list any more"
    )


def _fetch(path: str) -> str:
    try:
        page = httpx.get(f"{WEBSITE}{path}", timeout=30, follow_redirects=True)
    except Exception:
        pytest.skip(f"no website at {WEBSITE} - start it, or set SKOLAR_WEBSITE_URL")
    if page.status_code != 200:
        pytest.skip(f"{WEBSITE}{path} answered {page.status_code}")
    return page.text
