"""COM-020: a notice filed with Enabled unticked is listed as Disabled, not as one that
ran and Expired, and the toast says nobody sees it."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "communication" / "notice-board" / "page.tsx").read_text(encoding="utf-8")


def test_a_disabled_notice_has_its_own_status() -> None:
    assert 'const DISABLED_END = "2000-01-01";' in PAGE
    assert 'if (!a.starts_on && a.ends_on === DISABLED_END) return "Disabled";' in PAGE
    # Checked before the window, which would otherwise call it Expired.
    assert PAGE.index('return "Disabled";') < PAGE.index('return "Expired";')
    assert "ends_on: enabled ? endDate || null : DISABLED_END," in PAGE


def test_the_status_filter_offers_disabled() -> None:
    assert '(["Active", "Scheduled", "Expired", "Disabled"] as const)' in PAGE


def test_the_toast_says_nobody_sees_a_disabled_notice() -> None:
    assert 'if (status === "Disabled" || status === "Expired") return "Notice saved, but it is not enabled — nobody sees it";' in PAGE
