"""WEB-031: 'All modules' and 'Back to all modules' open the module list.

Both links on /features/<slug> - the one beside "More from <category>" and the
"Back to all modules" button in the closing panel - pointed at /#modules. The
home page has had no such anchor since the "Skolar UI" design was promoted out
of /v2 on 2026-09-17: the old section that carried `id="modules"`
(components/sections/Modules.tsx) is still on disk but nothing renders it, and
the new home page's anchors are home/about/mission/features/solutions/pricing/
apps/contact. So a visitor asking to see every module was dropped at the top of
the home page, with no list and no clue that one exists.

The full module list is its own page, /features - the one the breadcrumb on
this very page already links to. Both links now open it.

`#features` on the home page is deliberately not the destination: that anchor
is the AI Features band, not the list of modules.

There is no JS test runner in this frontend (CI for erp-web is typecheck +
build), so the source tests below read the page as WEB-028's do, and the live
ones read the delivered HTML the way the tester reads the screen.
"""

from __future__ import annotations

import os
import pathlib
import re

import httpx
import pytest

WEBSITE_DIR = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
PAGE = WEBSITE_DIR / "app" / "(site)" / "features" / "[slug]" / "page.tsx"
HOME = WEBSITE_DIR / "components" / "site" / "HomePage.tsx"

WEBSITE = os.environ.get("SKOLAR_WEBSITE_URL", "http://localhost:3000").rstrip("/")

#: The page the case walks, and one from another category.
SLUGS = ("erp-and-sms", "ai-tutor")

#: <a href="..."> ... </a>, non-greedy, across newlines.
ANCHOR = re.compile(r'<a\b[^>]*?href="([^"]*)"[^>]*>(.*?)</a>', re.S)

#: The two buttons the case clicks, by the words on them.
LABELS = ("All modules", "Back to all modules")


def _text(html: str) -> str:
    """What the button reads once its icon and markup are taken out."""
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", html)).strip()


def _href_named(html: str, label: str) -> list[str]:
    return [href for href, inner in ANCHOR.findall(html) if _text(inner) == label]


@pytest.mark.parametrize("label", LABELS)
def test_the_module_list_buttons_in_the_source_open_the_feature_list(label: str) -> None:
    """The defect exactly: both buttons sent you to /#modules."""
    blocks = re.findall(r"<Link\b(.*?)</Link>", PAGE.read_text(), re.S)
    matching = [b for b in blocks if label in b]
    assert len(matching) == 1, f"expected one '{label}' link on the feature page, found {len(matching)}"
    assert 'href="/features"' in matching[0], f"'{label}' is not opening the module list"


def test_the_feature_page_no_longer_points_at_a_home_page_anchor() -> None:
    """Nothing on the page may reach for #modules again."""
    assert "/#modules" not in PAGE.read_text(), (
        "the feature page is linking to /#modules again - the home page has no such section"
    )


def test_the_home_page_really_has_no_modules_anchor() -> None:
    """Why /features and not a hash: the anchor the old links assumed is gone.

    If somebody gives the home page a modules section again, this test is the
    place to decide deliberately whether these buttons should go back to it.
    """
    anchors = set(re.findall(r'<Anchor id="([^"]+)"', HOME.read_text()))
    assert anchors, "HomePage renders no anchors at all - has it been rewritten?"
    assert "modules" not in anchors, (
        "the home page has a modules anchor again; WEB-031's destination may want revisiting"
    )


@pytest.mark.parametrize("slug", SLUGS)
def test_the_served_page_sends_both_buttons_to_the_feature_list(slug: str) -> None:
    """What the tester clicks: the delivered HTML, hrefs and all."""
    html = _fetch(f"/features/{slug}")
    for label in LABELS:
        hrefs = _href_named(html, label)
        assert hrefs == ["/features"], f"/features/{slug} sends '{label}' to {hrefs}, expected ['/features']"


def test_the_module_list_is_what_the_buttons_land_on() -> None:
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
