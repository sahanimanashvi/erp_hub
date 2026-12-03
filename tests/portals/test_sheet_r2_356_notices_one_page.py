"""Principal bug sheet, round 2, BUG-356: "there is no need of notices and
notice board section; notice print section can do both of their work so we can
merge three of them".

Notices (/notices), Notice Board and Notice Print are one page now, at
/communication/notice-board, titled Notices: it writes (rich text), publishes
to the boards and the dashboard, prints, and keeps templates. The sidebar lists
it once. /notices and /communication/notice-print redirect to it, so no link is
dead, and nothing is lost: templates are still the "comm-notice-print" records,
and notices saved on the old /notices page are still offered to publish.
"""

from __future__ import annotations

import pathlib

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
BOARD = APP / "communication" / "notice-board" / "page.tsx"
SIDEBAR = WEB / "portals" / "principal" / "components" / "shell" / "Sidebar.tsx"


def _read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def test_the_sidebar_has_one_notices_entry() -> None:
    src = _read(SIDEBAR)
    assert '{ href: "/communication/notice-board", label: "Notices", stage: "Notices" },' in src
    assert '"/communication/notice-print", label:' not in src
    assert '{ href: "/notices", label:' not in src
    assert 'label: "Notice Board"' not in src and 'label: "Notice Print"' not in src


def test_the_old_routes_redirect_to_it() -> None:
    for page in (APP / "notices" / "page.tsx", APP / "communication" / "notice-print" / "page.tsx"):
        src = _read(page)
        assert 'redirect("/communication/notice-board");' in src, page
        assert "use client" not in src


def test_the_one_page_does_all_three_jobs() -> None:
    src = _read(BOARD)
    assert '<PageTitle>{"Notices"}</PageTitle>' in src
    # Notice Board's job: publish to the feed the boards and the dashboard read.
    assert "api.postAnnouncement(payload())" in src
    assert 'qc.invalidateQueries({ queryKey: ["dashboard", "announcements"] })' in src
    # Notice Print's jobs: print, and templates over the same records.
    assert 'useModuleRecords<TemplateData>("comm-notice-print")' in src
    assert "printIsolated(" in src
    # The old /notices page's leftovers.
    assert "<OldNoticesToPublish" in src
