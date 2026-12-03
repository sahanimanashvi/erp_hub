"""RPT-128: the principal's top bar fits a phone, and the open drawer locks the page.

A long page title pushed Sign out past the edge of a 390 px screen, the school's name
was nowhere on the bar, and overflow:hidden alone left the window scrollable behind the
drawer. There is no JS test runner in this frontend, so this reads the source as
RPT-032's do; the browser walk in the PR covers the layout itself.
"""

from __future__ import annotations

import pathlib

WEBSITE = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
TOPBAR = (WEBSITE / "portals" / "principal" / "components" / "shell" / "Topbar.tsx").read_text(encoding="utf-8")
LAYOUT = (WEBSITE / "app" / "(principal)" / "app" / "(app)" / "layout.tsx").read_text(encoding="utf-8")


def test_rpt_128_the_title_gives_way_not_the_controls():
    assert '<div className="flex shrink-0 items-center gap-2 sm:gap-4">' in TOPBAR
    assert '<div className="flex min-w-0 flex-1 items-center gap-2 text-sm text-slate-500">' in TOPBAR


def test_rpt_128_the_school_name_is_on_the_bar_while_the_sidebar_is_a_drawer():
    assert '<p className="truncate text-xs text-slate-500 lg:hidden">{active.name}</p>' in TOPBAR


def test_rpt_128_the_open_drawer_pins_the_body():
    assert 'document.body.style.position = "fixed"' in LAYOUT
    assert "if (window.location.pathname === path) window.scrollTo(0, y);" in LAYOUT
