"""Parent TEST 2 BUG-12: "every page has an arrow at the top right that does nothing".

The only top-right arrow is Sign out: a grey LogOut icon (an arrow leaving a
box) with no words and only a hover title. It does sign out, so it stays, and
now says so: "Sign out" beside the icon on wider screens, an aria-label, and a
bordered button. The Staff and Student topbars had the same icon-only button.
"""

from __future__ import annotations

import pathlib

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
PORTALS = ERP / "frontend" / "website" / "portals"


@pytest.mark.parametrize("portal", ["parent", "staff", "student"])
def test_sheet_r5_parent_012_sign_out_says_sign_out(portal: str) -> None:
    src = (PORTALS / portal / "components" / "shell" / "Topbar.tsx").read_text(encoding="utf-8")
    i = src.index("onClick={logout}")
    button = src[src.rindex("<button", 0, i):src.index("</button>", i)]
    assert 'aria-label="Sign out"' in button
    assert '<span className="hidden sm:inline">Sign out</span>' in button
    assert "<LogOut" in button
    # The old icon-only square.
    assert "grid h-10 w-10 place-items-center rounded-xl text-slate-400" not in button


def test_sheet_r7_parent_012_no_bare_arrow_on_a_phone() -> None:
    """Re-test, 25 Nov: still "an arrow with no role". On a phone the word is
    hidden, so the top bar showed the bare icon. There it is not shown at all,
    and Sign out (icon and word) is at the foot of the menu drawer instead."""
    top = (PORTALS / "parent" / "components" / "shell" / "Topbar.tsx").read_text(encoding="utf-8")
    i = top.index("onClick={logout}")
    button = top[top.rindex("<button", 0, i):top.index("</button>", i)]
    assert 'className="hidden h-10 items-center' in button and "sm:inline-flex" in button

    side = (PORTALS / "parent" / "components" / "shell" / "Sidebar.tsx").read_text(encoding="utf-8")
    j = side.index('data-testid="drawer-sign-out"')
    drawer = side[side.rindex("<div", 0, j):side.index("</div>", j)]
    assert "sm:hidden" in drawer
    assert "onClick={logout}" in drawer
    assert "<LogOut" in drawer and "Sign out" in drawer
