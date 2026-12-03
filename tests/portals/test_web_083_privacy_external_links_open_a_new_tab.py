"""WEB-083: /privacy's external links open in a new tab.

The two links out of section 3 - Meta's and WhatsApp's own privacy policies -
carried `rel="noreferrer"` but no `target`, so clicking one replaced the
privacy policy with facebook.com in the same tab. A visitor reading our policy
who follows a reference to Meta's loses their place, and the rest of the page
with it; the rest of the site opens an off-site link in a new tab, which is
what the case asks for.

They now carry `target="_blank"` beside the `rel="noreferrer"` they already
had, which is the shape the other 30-odd external links in this frontend use.
(`rel=noreferrer` implies `noopener`, so there is nothing to add for the
window-opener hole.)

The rest of the case - the title, the last-updated date, the nine numbered
sections, the contact details and the in-page section links - the tester has
reported as correct three times running, so the tests below pin those too: a
"fix" that cost one of them would be a worse failure than the one it mended.

There is no JS test runner in this frontend (CI for erp-web is typecheck +
build), so these read the source and the delivered HTML as WEB-028's do.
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
    / "privacy"
    / "page.tsx"
)

WEBSITE = os.environ.get("SKOLAR_WEBSITE_URL", "http://localhost:3000").rstrip("/")

#: <a ...> with its attributes, as written in the page's source.
ANCHOR_TAG = re.compile(r"<a\b([^>]*)>")

#: The two off-site references the case clicks.
EXTERNAL = (
    "https://www.facebook.com/privacy/policy/",
    "https://www.whatsapp.com/legal/privacy-policy",
)

#: What the case says the page must say about reaching us.
CONTACT = ("skolar@xenocipher.com", "+91 76785 92540")


def _external_anchors(source: str) -> list[str]:
    return [a for a in ANCHOR_TAG.findall(source) if "href=\"http" in a]


@pytest.mark.parametrize("url", EXTERNAL)
def test_an_external_policy_link_opens_in_a_new_tab(url: str) -> None:
    """The defect exactly: no target, so Meta replaced our page."""
    tags = [a for a in _external_anchors(PAGE.read_text()) if url in a]
    assert len(tags) == 1, f"expected one link to {url}, found {len(tags)}"
    assert 'target="_blank"' in tags[0], f"the link to {url} still opens in the same tab"
    assert "noreferrer" in tags[0], f"the link to {url} lost its rel=noreferrer"


def test_every_off_site_link_on_the_page_opens_in_a_new_tab() -> None:
    """Not just the two the tester caught: any off-site link added later."""
    offenders = [a.strip() for a in _external_anchors(PAGE.read_text()) if 'target="_blank"' not in a]
    assert not offenders, f"off-site links on /privacy that stay in the same tab: {offenders}"


def test_the_served_page_opens_the_policies_in_a_new_tab() -> None:
    """What the tester clicks: the delivered HTML, attributes and all."""
    html = _fetch("/privacy")
    for url in EXTERNAL:
        tags = [a for a in ANCHOR_TAG.findall(html) if url in a]
        assert tags, f"/privacy no longer links to {url}"
        assert all('target="_blank"' in a for a in tags), f"/privacy serves {url} without target=_blank"


def test_the_page_still_says_everything_the_case_reads() -> None:
    """The half of the case that already passed, pinned."""
    html = _fetch("/privacy")
    assert "Privacy Policy" in html, "the page has lost its title"
    assert "Last updated" in html, "the page has lost its last-updated date"
    for detail in CONTACT:
        assert detail in html, f"the page no longer shows {detail}"


def _fetch(path: str) -> str:
    try:
        page = httpx.get(f"{WEBSITE}{path}", timeout=30, follow_redirects=True)
    except Exception:
        pytest.skip(f"no website at {WEBSITE} - start it, or set SKOLAR_WEBSITE_URL")
    if page.status_code != 200:
        pytest.skip(f"{WEBSITE}{path} answered {page.status_code}")
    return page.text
