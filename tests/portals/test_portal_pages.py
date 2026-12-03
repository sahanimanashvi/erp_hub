"""Every page each portal claims to have is actually served.

A portal route is a directory under app/(app). If the page is deleted, renamed
or fails to build, Next answers 404 — so the status code alone separates "this
page exists" from "this page is gone", and it does so without a browser.

What this does NOT prove is that the page renders anything: these are client
components behind an auth gate, so a 200 here is the shell. test_portal_auth.py
covers what a signed-in visitor actually sees.
"""

from __future__ import annotations

import functools
import os
import time

import httpx
import pytest

from conftest import PORTALS, TIMEOUT, Portal

CASES = [(p, route) for p in PORTALS for route in p.routes]


@functools.lru_cache(maxsize=None)
def _portal_up(url: str) -> bool:
    """Is this portal answering? Asked once per portal, not once per route.

    Cached and generous with its timeout for a reason found by running this:
    the principal portal on `next dev` compiles each of its 257 routes on first
    request, which pegs the machine long enough that a short probe against the
    OTHER three portals timed out — and 72 perfectly good pages were reported
    as "not running".
    """
    try:
        httpx.get(url, timeout=TIMEOUT, follow_redirects=True)
        return True
    except Exception:
        return False


#: Page requests get their own, longer budget. `next dev` compiles a route the
#: first time it is asked for, and under a full sweep that can take far longer
#: than an API call ever should.
PAGE_TIMEOUT = float(os.environ.get("SKOLAR_PAGE_TIMEOUT", "90"))


def _fetch(url: str) -> httpx.Response | None:
    """GET a page, with backoff. None means it never answered.

    The retries are not superstition. A first sweep reported 23 principal pages
    as missing; every one returned 200 when asked again on a quiet machine. On
    `next dev` the first request to a route triggers a compile, and while 257 of
    them compile back to back the queue outlasts any sensible timeout — so a
    timeout says nothing about whether the page exists, and must not be reported
    as though it did.
    """
    for attempt in (1, 2, 3):
        try:
            return httpx.get(url, timeout=PAGE_TIMEOUT, follow_redirects=True)
        except (httpx.TimeoutException, httpx.TransportError):
            if attempt == 3:
                return None
            time.sleep(2 * attempt)  # let the compile queue drain
    return None


def _still_responsive(portal_url: str) -> bool:
    """Is the portal answering at all right now?

    This is what separates "this page hangs" from "this machine is busy", and
    the suite needs the distinction: a sweep that times out under its own load
    must not report missing pages, but a route that genuinely never answers is
    a real bug and has to stay a failure. So on a timeout, ask for a route that
    is certainly compiled by now. If THAT answers, the server is fine and the
    page under test is the problem.
    """
    try:
        httpx.get(f"{portal_url}/dashboard", timeout=PAGE_TIMEOUT, follow_redirects=True)
        return True
    except Exception:
        return False


@pytest.mark.parametrize(
    "portal,route",
    CASES,
    ids=[f"{p.role}:{route}" for p, route in CASES],
)
def test_route_is_served(portal: Portal, route: str) -> None:
    if not _portal_up(portal.url):
        pytest.skip(f"{portal.label} portal is not running at {portal.url}")
    r = _fetch(f"{portal.url}/{route}")
    if r is None:
        if not _still_responsive(portal.url):
            pytest.skip(
                f"{portal.label} stopped answering anything while /{route} was "
                f"under test — the dev server is saturated, so this proves "
                f"nothing either way. Point the suite at a `next start` build."
            )
        pytest.fail(
            f"{portal.label} /{route} never answered in 3 tries of "
            f"{PAGE_TIMEOUT:.0f}s, while the portal was still serving other "
            f"routes. This route hangs."
        )
    assert r.status_code == 200, (
        f"{portal.label} /{route} -> {r.status_code}. The page is missing, "
        f"renamed, or failed to build."
    )


@pytest.mark.parametrize("portal", PORTALS, ids=[p.role for p in PORTALS])
def test_unknown_route_is_a_404(portal: Portal) -> None:
    """The counterpart to the test above: proves 200 above means something.

    Without this, a portal that answered 200 to everything — a catch-all route,
    a misconfigured rewrite — would make the whole file pass while every page
    was broken.
    """
    if not _portal_up(portal.url):
        pytest.skip(f"{portal.label} portal is not running at {portal.url}")
    r = httpx.get(f"{portal.url}/definitely-not-a-page", timeout=TIMEOUT)
    assert r.status_code == 404, (
        f"{portal.label} answered {r.status_code} for a route that does not "
        f"exist, so a 200 from any other route proves nothing."
    )
