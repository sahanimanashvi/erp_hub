"""Teacher bug sheet, TEST 2, BUG-020: the dashboard had no panel for new
important announcements, only a "Post Announcement" link.

It now has Latest Announcements: the newest notices on the board today, newest
first, pinned ones marked, "New" on those whose announcement notification the
teacher has not read (opening one from here marks it read), and View all.
"""

from __future__ import annotations

import pathlib

PAGE = (pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "app"
        / "(staff)" / "staff" / "(app)" / "dashboard" / "page.tsx")


def _src() -> str:
    return PAGE.read_text(encoding="utf-8")


def test_the_panel_reads_the_announcements_newest_first() -> None:
    src = _src()
    assert "api.announcements()" in src
    assert "noticeShowsToday(a.starts_on, a.ends_on)" in src
    assert ".sort((a, b) => b.created_at.localeCompare(a.created_at))" in src
    assert ".slice(0, LATEST_NOTICES)" in src


def test_new_means_an_unread_announcement_notification() -> None:
    src = _src()
    assert 'n.kind === "announcement" && n.reference_id && !n.read_at' in src
    assert "api.markNotificationRead(nid)" in src


def test_the_panel_has_view_all() -> None:
    panel = _src().split("Latest Announcements", 1)[1].split("</Card>", 1)[0]
    assert '<Link href="/announcements"' in panel and "View all" in panel


def test_posting_an_announcement_is_still_reachable() -> None:
    # The Quick Actions card (and its "Post Announcement" link) is gone; posting
    # is on /announcements, which the panel's View all and the sidebar open.
    src = _src()
    assert ">Quick Actions<" not in src and "quickActions" not in src
    assert '<Link href="/announcements"' in src
