"""Principal BUG-323 (re-test): Setup > Print Header / Footer, footer text.

A 400-character footer filled about nine lines. The earlier limit (200) still
let it run to five; it is 120 now (about two printed lines), the same on the
screen and in erp-service, with a counter that turns amber near the limit and
red over it. A footer saved before the limit is shown red, Save is refused until
it is cut, and the printed footer never runs past three lines.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
PAGE = (WEB / "app" / "(principal)" / "app" / "(app)" / "setup" / "print" / "page.tsx").read_text(encoding="utf-8")
LETTERHEAD = (WEB / "portals" / "principal" / "components" / "shell" / "PrintLetterhead.tsx").read_text(encoding="utf-8")
RULES = (ERP / "backend" / "erp-service" / "app" / "setting_rules.py").read_text(encoding="utf-8")


def test_the_screen_and_the_api_hold_the_same_limit() -> None:
    ui = re.search(r"^const FOOTER_MAX = (\d+);", PAGE, re.M)
    api = re.search(r"^PRINT_FOOTER_MAX = (\d+)$", RULES, re.M)
    assert ui and api and ui.group(1) == api.group(1) == "120"


def test_the_counter_and_the_over_limit_message() -> None:
    assert "data-footer-counter" in PAGE and "{footerText.length} / {FOOTER_MAX}" in PAGE
    assert "characters over the limit: shorten it to save." in PAGE
    assert "aria-invalid={footerText.length > FOOTER_MAX}" in PAGE
    assert "if (footerText.length > FOOTER_MAX) return" in PAGE  # Save refuses it


def test_typing_stops_at_the_limit_but_an_old_long_footer_can_be_cut() -> None:
    assert "maxLength={Math.max(FOOTER_MAX, footerText.length)}" in PAGE


def test_the_printed_footer_is_at_most_three_lines() -> None:
    assert 'data-footer-text className="line-clamp-3 break-words"' in LETTERHEAD
