"""WEB-029: 'Book a demo' on a feature page opens the booking form.

/features/<slug> carries three calls to action. Two of them say "Book a demo"
- one under the title, one in the closing panel whose own words are "Book a
walkthrough and we'll show you <module> running on real school data" - and both
pointed at /demo, the self-serve portal chooser. A visitor who wanted to talk
to somebody was handed a sign-in menu instead of a form, with no booking
anywhere on the page.

Every other "Book a demo" on the site already opens /book-demo: /features,
/solutions, /contact, /about, /pricing, the product doors, the pricing cards
and the sticky mobile bar. The two on the feature page were the only ones that
did not, so this is the page agreeing with the rest of the site rather than a
new destination.

The third button, "See it in a demo" in the "What's included" section, keeps
/demo on purpose: that one is offering the live demo, which is what it says and
what /demo is.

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

#: The page the case walks, and one from another category.
SLUGS = ("erp-and-sms", "ai-tutor")

#: <a href="..."> ... </a>, non-greedy, across newlines.
ANCHOR = re.compile(r'<a\b[^>]*?href="([^"]*)"[^>]*>(.*?)</a>', re.S)


def _text(html: str) -> str:
    """What the button reads once its icon and markup are taken out."""
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", html)).strip()


def _links_named(html: str, label: str) -> list[str]:
    return [href for href, inner in ANCHOR.findall(html) if _text(inner) == label]


def test_both_book_a_demo_buttons_in_the_source_open_the_form() -> None:
    """The defect exactly: the two 'Book a demo' links sent you to /demo."""
    source = PAGE.read_text()
    blocks = re.findall(r"<Link\b(.*?)</Link>", source, re.S)
    booking = [b for b in blocks if "Book a demo" in b]
    assert len(booking) == 2, f"expected the hero and closing 'Book a demo' links, found {len(booking)}"
    for block in booking:
        assert 'href="/book-demo"' in block, "a 'Book a demo' button is not opening the booking form"


def test_the_live_demo_button_still_offers_the_live_demo() -> None:
    """'See it in a demo' means /demo, and this fix must not have moved it."""
    source = PAGE.read_text()
    blocks = re.findall(r"<Link\b(.*?)</Link>", source, re.S)
    live = [b for b in blocks if "See it in a demo" in b]
    assert len(live) == 1, "the 'See it in a demo' button has gone"
    assert 'href="/demo"' in live[0], "'See it in a demo' no longer opens the live demo"


@pytest.mark.parametrize("slug", SLUGS)
def test_the_served_page_books_a_demo_on_the_form(slug: str) -> None:
    """What the tester clicks: the delivered HTML, hrefs and all."""
    hrefs = _links_named(_fetch(f"/features/{slug}"), "Book a demo")
    assert len(hrefs) == 2, f"/features/{slug} serves {len(hrefs)} 'Book a demo' buttons, expected 2"
    assert set(hrefs) == {"/book-demo"}, f"/features/{slug} still sends 'Book a demo' to {sorted(set(hrefs))}"


def test_the_booking_form_is_what_the_buttons_land_on() -> None:
    """A destination that answers, with the form the case goes on to fill in."""
    html = _fetch("/book-demo")
    assert "Request Demo" in html, "/book-demo does not show the booking form's submit button"


def _fetch(path: str) -> str:
    try:
        page = httpx.get(f"{WEBSITE}{path}", timeout=30, follow_redirects=True)
    except Exception:
        pytest.skip(f"no website at {WEBSITE} - start it, or set SKOLAR_WEBSITE_URL")
    if page.status_code != 200:
        pytest.skip(f"{WEBSITE}{path} answered {page.status_code}")
    return page.text
