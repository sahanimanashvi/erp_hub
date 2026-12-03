"""Parent sheet BUG-12: a stray up/down arrow at the top right of every tabbed page.

The page tab strip scrolls sideways (overflow-x-auto) while each tab is pulled
1px down onto the strip's border (-mb-px). That 1px makes the strip scroll up
and down as well, and Windows draws that as a small scrollbar with two arrows.
The strip must not scroll vertically.
"""
from pathlib import Path

TABS = Path(__file__).resolve().parents[2] / "frontend/website/portals/parent/components/shell/PageTabs.tsx"


def test_tab_strip_never_scrolls_vertically():
    src = TABS.read_text()
    nav = next(line for line in src.splitlines() if "<nav" in line)
    assert "overflow-x-auto" in nav
    assert "overflow-y-hidden" in nav
