"""SA-041: a refused member email says why on the school's profile.

`addMember()` already sent its messages to the page's toast, but the school
profile is drawn by an early return, before the list page and its toast, so
every message the profile sent was set and never drawn. This reads the source
rather than a running portal; the walk itself is in the pull request.
"""

from __future__ import annotations

import pathlib

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "app"
    / "(super-admin)"
    / "super-admin"
    / "(app)"
    / "schools"
    / "page.tsx"
).read_text()


def test_sa041_the_profile_view_draws_the_toast():
    # One for the list, one in the profile's early return.
    assert PAGE.count("{toastEl}") == 2
    assert "Enter a valid email address." in PAGE
