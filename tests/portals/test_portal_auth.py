"""The gate: who gets in, where they land, and what is not offered on the way.

This is the part that broke twice while it was being built, which is why it is
a file of its own:

  * the hub used to hand off to /login?auto=1, a whole second sign-in page
    between pressing Sign In and seeing a dashboard;
  * the portals used to carry a login form of their own, so the platform had
    two sign-ins that looked alike and behaved differently.

Both are behaviour no unit test can see — they live in a redirect, a query
parameter and what a page renders after hydration. So these drive a real
browser, and only for the handful of cases that need one.

Headless Chrome is required and the tests SKIP without it. On this machine a
--user-data-dir hangs the browser, so each case is a fresh profile and a single
page load; that also means each ?auto=1 load is a real sign-in, and the backend
allows five per window. Nine loads here is deliberate, not accidental.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess

import pytest

from conftest import PORTALS, Portal

CHROME = os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or (
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
)
WEBSITE = os.environ.get("SKOLAR_WEBSITE_URL", "http://localhost:3000").rstrip("/")


def _text(url: str, budget_ms: int = 25000) -> str:
    """Load a URL in headless Chrome and return the rendered page as text.

    --dump-dom rather than a screenshot because what is being asserted is what
    the page SAYS. Scripts are stripped first: the RSC payload inlines the
    strings being searched for, so "is the login form gone?" would match its
    own serialised props and always answer no.
    """
    if not os.path.exists(CHROME):
        pytest.skip(f"no headless Chrome at {CHROME} — set CHROME_BIN")
    out = subprocess.run(
        [CHROME, "--headless=new", "--disable-gpu", "--no-sandbox",
         f"--virtual-time-budget={budget_ms}", "--dump-dom", url],
        capture_output=True, text=True, timeout=budget_ms / 1000 + 60,
    ).stdout
    body = re.sub(r"<script.*?</script>", " ", out, flags=re.S)
    body = re.sub(r"<[^>]+>", " ", body)
    return re.sub(r"\s+", " ", body)


@pytest.mark.parametrize("portal", PORTALS, ids=[p.role for p in PORTALS])
def test_arriving_from_the_hub_lands_on_the_dashboard(portal: Portal) -> None:
    """One sign-in. Not a dashboard behind a second sign-in page."""
    page = _text(f"{portal.url}/dashboard?auto=1")
    assert "Signing you in" not in page, (
        f"{portal.label} still shows an interstitial between the hub and the "
        f"dashboard"
    )
    assert "Enter password" not in page and "Demo credentials" not in page, (
        f"{portal.label} showed a login form to someone the hub already signed in"
    )
    assert "Dashboard" in page, (
        f"{portal.label} did not reach its dashboard: {page[:200]}"
    )


@pytest.mark.parametrize("portal", PORTALS, ids=[p.role for p in PORTALS])
def test_the_portal_has_no_login_form_of_its_own(portal: Portal) -> None:
    """/login is a handoff to the one sign-in, not a second one."""
    page = _text(f"{portal.url}/login")
    assert "Demo credentials" not in page, (
        f"{portal.label} /login is offering credentials again"
    )
    assert "Sign in to open the" not in page, (
        f"{portal.label} /login is still rendering its own sign-in form"
    )


def test_the_hub_sends_you_to_a_dashboard_not_a_login() -> None:
    """The website's Sign In must target a dashboard.

    Asserted against the SERVED bundle rather than the source, because the
    value is compiled in — the source can be right while the running site is a
    stale build, which is exactly how this went unnoticed for a while.
    """
    import httpx

    try:
        html = httpx.get(f"{WEBSITE}/demo", timeout=30, follow_redirects=True).text
    except Exception:
        pytest.skip(f"website is not running at {WEBSITE}")

    chunks = set(re.findall(r"/_next/static/chunks/[A-Za-z0-9_./-]+\.js", html))
    joined = ""
    for c in chunks:
        try:
            joined += httpx.get(f"{WEBSITE}{c}", timeout=30).text
        except Exception:
            continue
    assert "/dashboard?auto=1" in joined, (
        "the served website does not target a portal dashboard — either the "
        "build is stale, or Sign In points somewhere else"
    )
    assert "/login?auto=1" not in joined, (
        "the served website still sends people to a portal login page"
    )
