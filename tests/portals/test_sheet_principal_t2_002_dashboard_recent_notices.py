"""Principal bug sheet, second round, BUG-002: "on the Recent Notices tile it
does not show the created notices".

The tile reads real announcements (`api.announcements()`), the feed the
student, parent and staff boards read. But the dashboard's "Add Notice" quick
action and "View All Notices" link both opened /app/notices, a second Notices
page over the generic records store (module "notices") that nothing reads. A
notice created from the dashboard was saved there and showed nowhere.

Now /app/notices redirects to the Notice Board, which posts announcements; the
dashboard, its v2 and the topbar's notice notifications link to the Notice Board
directly; notices already saved on the old page are listed there with a Publish
button, so none is lost; and publishing or deleting refreshes the dashboard's
cached notices, which otherwise stayed a minute old.

There is no JS test runner in this frontend (CI for erp-web is typecheck +
build), so these read the source, as the other dashboard tests do.
"""

from __future__ import annotations

import pathlib
import re

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
BOARD = "/communication/notice-board"


def _read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def test_the_old_notices_page_redirects_to_the_notice_board() -> None:
    src = _read(APP / "notices" / "page.tsx")
    assert f'redirect("{BOARD}")' in src
    assert "RecordsModule" not in src, "/notices must no longer save to the records store"


def test_the_dashboard_links_open_the_notice_board() -> None:
    for page in (APP / "dashboard" / "page.tsx", APP / "dashboard" / "v2" / "page.tsx"):
        src = _read(page)
        assert '"/notices"' not in src, f"{page.name} still links to the old page"
        assert BOARD in src
    topbar = _read(WEB / "portals" / "principal" / "components" / "shell" / "Topbar.tsx")
    assert f'announcement: "{BOARD}"' in topbar
    assert f'notice: "{BOARD}"' in topbar


def test_the_tile_still_reads_real_announcements() -> None:
    src = _read(APP / "dashboard" / "page.tsx")
    assert re.search(r'queryKey: \["dashboard", "announcements"\], queryFn: \(\) => api\.announcements\(\)', src)


def test_publishing_and_deleting_refresh_the_dashboard_tile() -> None:
    src = _read(APP / "communication" / "notice-board" / "page.tsx")
    # post, delete one, delete many
    assert src.count('qc.invalidateQueries({ queryKey: ["dashboard", "announcements"] })') >= 3


def test_notices_saved_on_the_old_page_can_be_published() -> None:
    board = _read(APP / "communication" / "notice-board" / "page.tsx")
    assert "<OldNoticesToPublish" in board
    comp = _read(WEB / "portals" / "principal" / "components" / "OldNoticesToPublish.tsx")
    assert 'useModuleRecords<OldNotice>("notices")' in comp
    assert "api.postAnnouncement(" in comp
    # Marked as published, not deleted.
    assert "published_announcement_id: created.id" in comp
    assert "remove(" not in comp
    for word in ('"School-wide"', "Students:", "Parents:", "Staff:"):
        assert word in comp, f"old audience {word} must map to the API"
