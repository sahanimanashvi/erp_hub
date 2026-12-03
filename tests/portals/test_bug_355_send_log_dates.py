"""Principal BUG-355: Recent sends on the communication screens has a From-To
date filter that refuses a range that cannot be meant, says why, and says "No
messages in these dates." when the days picked hold none."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
LIB = (WEB / "portals" / "principal" / "lib" / "communication.ts").read_text(encoding="utf-8")
LOG = (WEB / "portals" / "principal" / "components" / "SendLog.tsx").read_text(encoding="utf-8")
SCREENS = ["student", "student-app", "employee", "whatsapp"]


def test_the_rules_and_their_words() -> None:
    assert 'if (from && from > today) return "The From date cannot be in the future.";' in LIB
    assert 'if (to && to > today) return "The To date cannot be in the future.";' in LIB
    assert 'if (from && to && from > to) return "The From date cannot be after the To date.";' in LIB
    # An impossible range is not asked for.
    assert "enabled: !range?.error," in LIB


def test_the_log_draws_the_filter_and_its_empty_state() -> None:
    assert 'type="date"' in LOG
    assert "max={range.today}" in LOG
    # To starts at From, and neither end before the five-year floor (BUG-355, second round).
    assert "min={range.from && range.from > range.earliest ? range.from : range.earliest}" in LOG
    assert 'role="alert"' in LOG and "{range.error}" in LOG
    assert '"No messages in these dates."' in LOG


def test_every_send_screen_passes_its_range() -> None:
    for screen in SCREENS:
        page = (WEB / "app" / "(principal)" / "app" / "(app)" / "communication" / screen / "page.tsx").read_text(encoding="utf-8")
        assert "const range = useSendRange();" in page, screen
        # Round 9 (BUG-51) adds which sends a screen lists: ", range, \"staff\");".
        assert ", range);" in page or ", range, \"" in page, screen
        assert "range={range}" in page, screen
