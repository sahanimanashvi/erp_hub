"""Principal bug sheet, round 2, BUG-358: "at the saved notice template list
there is no edit option and disable option, and it does not update the notice
at the dashboard notice tile".

The template list (the same "comm-notice-print" records) has Use, Edit,
Disable / Enable and Delete; a disabled template is not offered to start a
notice from. Published notices have Edit (updated in place with PATCH) and
Disable / Enable, and every change - publish, update, disable, delete -
refreshes the dashboard's Recent Notices tile, which reads the same feed.
"""

from __future__ import annotations

import pathlib

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
BOARD = (WEB / "app" / "(principal)" / "app" / "(app)" / "communication" / "notice-board" / "page.tsx").read_text(encoding="utf-8")
TEMPLATES = BOARD[BOARD.index("Saved Notice Templates"):]


def test_each_template_can_be_used_edited_disabled_and_deleted() -> None:
    for action in ("openTemplate(r.id, false)", "openTemplate(r.id, true)", "toggleTemplate(r.id)", "setDelTpl({ id: r.id, name: r.name })"):
        assert action in TEMPLATES, action
    assert "await templates.update({ id, data: { ...data, enabled: !t.enabled } });" in BOARD
    assert 'editing?.kind === "template" ? "Update Template" : "Save as Template"' in BOARD


def test_a_disabled_template_is_not_offered() -> None:
    assert "const enabledTemplates = tplRows.filter((t) => t.enabled);" in BOARD
    assert "enabledTemplates.map((t) => <option" in BOARD


def test_published_notices_are_edited_and_disabled_in_place() -> None:
    assert "api.updateAnnouncement(editing.id, { audience_value: null, ...payload() })" in BOARD
    assert "api.updateAnnouncement(id, enable ? { starts_on: today, ends_on: null } : { starts_on: null, ends_on: DISABLED_END })" in BOARD


def test_every_change_refreshes_the_dashboard_tile() -> None:
    refresh = BOARD[BOARD.index("const refresh = () => {"):BOARD.index("};", BOARD.index("const refresh = () => {"))]
    assert 'qc.invalidateQueries({ queryKey: ["dashboard", "announcements"] })' in refresh
    # publish / update, and enable / disable
    assert BOARD.count("refresh();") >= 2
    dash = (WEB / "app" / "(principal)" / "app" / "(app)" / "dashboard" / "page.tsx").read_text(encoding="utf-8")
    assert '<NoticeBody body={n.body} inline className="line-clamp-1 block text-xs text-slate-500" />' in dash


def test_a_disabled_notice_leaves_the_principals_own_tile() -> None:
    # The API returns an author their own notices outside the display window,
    # so without this a disabled notice stayed on the principal's dashboard.
    for page in ("page.tsx", "v2/page.tsx"):
        dash = (WEB / "app" / "(principal)" / "app" / "(app)" / "dashboard" / page).read_text(encoding="utf-8")
        assert "(noticesQ.data?.items ?? []).filter((n) => noticeShowsToday(n.starts_on, n.ends_on))" in dash, page
    lib = (WEB.parents[1] / "packages" / "shared-ui" / "src" / "notice-html.tsx").read_text(encoding="utf-8")
    assert "return (!startsOn || startsOn <= today) && (!endsOn || endsOn >= today);" in lib
