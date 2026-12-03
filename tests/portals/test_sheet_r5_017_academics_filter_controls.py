"""Principal TEST 2 BUG-017: the Classes & Sections filters sat at the bottom with their text cut off.

The Session and Sort selects (and the search boxes) were `${inp} h-9 w-auto py-1`.
`inp` carries w-full and py-2.5, and Tailwind emits w-full after w-auto and
py-2.5 after py-1, so `inp` won both: every control took a whole row and wrapped
under the heading, and 20px of padding in a 36px box left 16px for 20px text.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "academics" / "page.tsx").read_text(encoding="utf-8")


def _ctl() -> str:
    m = re.search(r'const ctl =\s*"([^"]+)"', PAGE)
    assert m, "the compact control style is defined"
    return m.group(1)


def test_sheet_r5_017_no_compact_control_is_built_on_the_full_width_input() -> None:
    assert "className={`${inp} h-9" not in PAGE


def test_sheet_r5_017_the_compact_style_has_no_width_or_padding_to_lose_to() -> None:
    classes = _ctl().split()
    assert "h-9" in classes
    assert not [c for c in classes if c.startswith(("w-", "py-", "p-"))]


def test_the_header_filters_use_it() -> None:
    for label in ('aria-label="Session"', 'aria-label="Sort classes"', 'placeholder="Search class..."'):
        tag = PAGE[PAGE.index(label):PAGE.index(">", PAGE.index(label))]
        assert "${ctl}" in tag, label
