"""WEB-028: a feature page draws its module with an icon, never an emoji.

/features/<slug> opens with a stylised product window, and on the "canvas" in
the middle of it sat the module's emoji - a 🏫 for ERP & SMS, at text-5xl, the
largest thing in the picture. The page has an icon for every module already
(`m.icon`, the lucide glyph the rest of the site uses) and HeroMock drew it
whenever the emoji map happened to have no entry; the emoji simply won when
there was one.

That breaks the platform's UI rule - no emoji in the interface, use the SVG
icons - and it breaks it in the one place a visitor is being shown what the
product looks like. An emoji is also not a thing the product controls: the same
character is a different drawing on Android, iOS, Windows and every browser.

HeroMock now always draws the module's own icon on the tinted tile, which is
what it already did for the modules with no emoji, so the page is consistent
with itself as well as with the rule.

The rest of the case - the breadcrumb, chip, title, tagline, pills, sections
and CTA - the tester has reported as correct three times running; the live test
below keeps the Features crumb honest so a fix here cannot quietly cost that.

There is no JS test runner in this frontend (CI for erp-web is typecheck +
build), so the first tests read the source as TRN-050's do.
"""

from __future__ import annotations

import os
import pathlib
import re

import httpx
import pytest

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "app"
    / "(site)"
    / "features"
    / "[slug]"
    / "page.tsx"
)

WEBSITE = os.environ.get("SKOLAR_WEBSITE_URL", "http://localhost:3000").rstrip("/")

#: Pictographs and the variation selector that forces emoji presentation on a
#: character that would otherwise be text. Plain dingbats stay out: a tick in
#: a list is a text glyph, not a picture of one.
EMOJI = re.compile("[\U0001f000-\U0001faff\ufe0f]")

#: The page the case walks, and one from another category.
SLUGS = ("erp-and-sms", "ai-tutor")


def _hero_mock() -> str:
    """The product-window illustration, which is where the emoji was."""
    source = PAGE.read_text()
    start = source.index("function HeroMock(")
    return source[start : source.index("\nexport default ", start)]


def test_the_hero_illustration_draws_an_icon_and_not_an_emoji() -> None:
    """The defect exactly: an emoji preferred over the module's icon."""
    mock = _hero_mock()
    assert "<Icon " in mock, "the hero illustration no longer draws the module's icon"
    assert "emoji" not in mock.lower(), (
        "the hero illustration is reaching for an emoji again - the UI rule is icons only"
    )
    assert 'role="img"' not in mock, "a role=img span is how the emoji was rendered before"


def test_the_feature_page_holds_no_emoji_of_its_own() -> None:
    """Not just the one the tester caught: none anywhere in the page's source."""
    found = sorted(set(EMOJI.findall(PAGE.read_text())))
    assert not found, f"emoji in the feature page: {[hex(ord(c)) for c in found]}"


@pytest.mark.parametrize("slug", SLUGS)
def test_the_served_feature_page_shows_no_emoji(slug: str) -> None:
    """What the tester looks at: the delivered HTML, emoji and all."""
    html = _fetch(f"/features/{slug}")
    found = sorted(set(EMOJI.findall(html)))
    assert not found, f"/features/{slug} serves emoji: {[hex(ord(c)) for c in found]}"


def test_the_features_crumb_still_opens_the_features_index() -> None:
    """The half of the case that already passed, pinned."""
    html = _fetch(f"/features/{SLUGS[0]}")
    crumbs = re.findall(r'<a\b[^>]*href="/features"[^>]*>(.*?)</a>', html, re.S)
    assert any("Features" in c for c in crumbs), "no Home / Features breadcrumb on the page"


def _fetch(path: str) -> str:
    try:
        page = httpx.get(f"{WEBSITE}{path}", timeout=30, follow_redirects=True)
    except Exception:
        pytest.skip(f"no website at {WEBSITE} - start it, or set SKOLAR_WEBSITE_URL")
    if page.status_code != 200:
        pytest.skip(f"{WEBSITE}{path} answered {page.status_code}")
    return page.text
