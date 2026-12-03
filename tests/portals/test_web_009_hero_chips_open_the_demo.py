"""WEB-009: every product chip in the hero opens the live demo.

The hero carries two rows of cards. The five along its foot - School ERP, AI
Tutors, Live Classes, Study Materials, Multi-Portals - were always links to
/demo. The four over the photograph - Live Classes, AI Tutor, Study Materials,
Progress Tracking - were a `<span>`: a card with a chevron on it, hover shadow
and all, that went nowhere when it was clicked.

The tester reported it three times and each time read it as "the chips only
cycle the headline": they do not, the headline rotates on a 2.4s timer of its
own and the click simply did nothing. Nothing on the page said so, because the
card looks exactly like the five underneath it that do navigate.

FeatureCard is now the same Link to /demo. There is no JS test runner in this
frontend (CI for erp-web is typecheck + build), so the first test reads the
source the way TRN-050's does; the second checks the served page when the
website happens to be running.
"""

from __future__ import annotations

import os
import pathlib
import re

import httpx
import pytest

HERO = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "components"
    / "site"
    / "Hero.tsx"
)

WEBSITE = os.environ.get("SKOLAR_WEBSITE_URL", "http://localhost:3000").rstrip("/")

#: The four cards over the photograph, as the case names them, each with the
#: second line that tells it apart from the product row's card of the same name.
CHIPS = (
    ("Live Classes", "Learn Anytime"),
    ("AI Tutor", "Smart Help 24/7"),
    ("Study Materials", "All in One Place"),
    ("Progress Tracking", "Stay Ahead"),
)


def _feature_card() -> str:
    """The body of FeatureCard, which renders one chip."""
    source = HERO.read_text()
    start = source.index("function FeatureCard(")
    return source[start : source.index("\nexport function Hero(", start)]


def test_a_hero_chip_is_a_link_to_the_demo() -> None:
    """The defect exactly: the chip rendered as a span, so it went nowhere."""
    card = _feature_card()
    assert "<Link" in card, "FeatureCard renders a span again - the chips navigate nowhere"
    assert 'href="/demo"' in card, "a hero chip must open the live demo, like the product row"
    assert not re.search(r"^\s*<span\b[^>]*className=\{`min-w-0", card, re.M), (
        "the outer element of a chip is the link, not a span"
    )


def test_every_chip_the_case_names_is_still_in_the_hero() -> None:
    """A chip renamed out of existence would pass the test above and fail the case."""
    source = HERO.read_text()
    for title, line in CHIPS:
        assert f'title: "{title}", line: "{line}"' in source, (
            f"the hero no longer offers a {title!r} chip"
        )


def test_the_product_row_under_the_hero_still_opens_the_demo() -> None:
    """The half of the case that already worked, pinned so a fix cannot trade one for the other."""
    source = HERO.read_text()
    products = source[source.index("const PRODUCTS") :]
    assert products.count('href="/demo"') >= 1


@pytest.mark.parametrize("chip,line", CHIPS)
def test_the_served_home_page_wraps_each_chip_in_a_demo_link(chip: str, line: str) -> None:
    """What the tester clicks: the anchor around the chip title on the real page."""
    try:
        page = httpx.get(f"{WEBSITE}/", timeout=20, follow_redirects=True)
    except Exception:
        pytest.skip(f"no website at {WEBSITE} - start it, or set SKOLAR_WEBSITE_URL")
    if page.status_code != 200:
        pytest.skip(f"{WEBSITE}/ answered {page.status_code}")

    html = page.text
    anchors = [m for m in re.finditer(r'<a\b[^>]*href="/demo"[^>]*>(.*?)</a>', html, re.S)]
    assert anchors, "the home page has no link to /demo at all"
    # Both lines, because the product row under the hero has cards called
    # "Live Classes" and "Study Materials" too - and those already linked.
    assert any(f">{chip}<" in m.group(1) and f">{line}<" in m.group(1) for m in anchors), (
        f"the {chip!r} chip is not inside a link to /demo"
    )
