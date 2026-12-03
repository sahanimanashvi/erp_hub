"""PP-102: Portfolio's Print carries the portfolio alone.

P1's print preview of /parent/portfolio still had the portal's top bar (menu,
'Viewing QA Student One', Assistant, name, email, avatar, sign-out) and the round
floating assistant button; only the sidebar was gone, and only because a print
page is narrower than the rail's breakpoint. The shell around every parent page
now hides itself in print.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
LAYOUT = ERP / "frontend" / "website" / "app" / "(parent)" / "parent" / "(app)" / "layout.tsx"
SIDEBAR = ERP / "frontend" / "website" / "portals" / "parent" / "components" / "shell" / "Sidebar.tsx"
WIDGET = ERP / "packages" / "shared-ui" / "src" / "chat-widget.tsx"


def test_pp_102_the_top_bar_and_its_room_are_left_out_of_a_print():
    layout = LAYOUT.read_text()
    assert 'className="sticky top-0 z-30 print:hidden"' in layout  # DemoBanner + Topbar
    assert 'className="lg:pl-64 print:pl-0"' in layout


def test_pp_102_the_sidebar_is_left_out_at_any_print_width():
    assert re.search(r"fixed inset-y-0 left-0 z-50 flex w-64 flex-col \$\{shellAside\} print:hidden", SIDEBAR.read_text())


def test_pp_102_the_assistant_button_and_panel_are_left_out():
    widget = WIDGET.read_text()
    assert '"fixed bottom-5 right-5 z-40 grid h-14 w-14 place-items-center rounded-full text-white shadow-lg transition print:hidden"' in widget
    assert "shadow-2xl transition-all duration-200 print:hidden" in widget
