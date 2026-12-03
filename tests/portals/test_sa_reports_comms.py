"""Super admin Reports, Communication, the Topbar school picker and the login.

Read from the source rather than a running portal; the backend halves are
tested in analytics-service (tests/test_sa_reports_ignore_picked_school.py)
and comm-service (tests/test_sa_superadmin_sees_every_notice.py).
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
SA = WEB / "app" / "(super-admin)" / "super-admin"
REPORTS = (SA / "(app)" / "reports" / "[[...category]]" / "page.tsx").read_text()
COMMS = (SA / "(app)" / "communication" / "page.tsx").read_text()
LOGIN = (SA / "login" / "page.tsx").read_text()
SHELL = WEB / "portals" / "super-admin" / "components" / "shell"
SIDEBAR = (SHELL / "Sidebar.tsx").read_text()
TOPBAR = (SHELL / "Topbar.tsx").read_text()
LOGIN_CARD = (ERP / "packages" / "shared-ui" / "src" / "portal-login.tsx").read_text()


def _block(src: str, start: str, length: int = 900) -> str:
    i = src.index(start)
    return src[i:i + length]


# ---- Reports ----------------------------------------------------------------

def test_a_schedule_keeps_the_chosen_day_and_time():
    sched = _block(REPORTS, "const scheduleMut")
    for field in ("at_time: v.at_time", "weekday: v.weekday", "month_day: v.month_day"):
        assert field in sched


def test_opening_a_category_or_a_tile_is_not_logged_as_generated():
    assert "runMut.mutate({ reportKey, filters: {}, auto: true })" in _block(REPORTS, "function selectAndRun")
    # Generate is the one run without `auto`, so it is the one that is logged…
    gen = _block(REPORTS, "const handleGenerate", 300)
    assert "auto" not in gen
    # …and Recent Reports is refreshed after it.
    on_success = _block(REPORTS, "const runMut", 500)
    assert re.search(r'if \(!vars\.auto\) qc\.invalidateQueries\(\{ queryKey: \["reports", "audit"\] \}\)', on_success)


def test_print_is_recorded():
    pdf = _block(REPORTS, 'if (fmt === "pdf")', 600)
    assert "window.print()" in pdf and "api.reportPrinted(" in pdf
    assert '["reports", "audit"]' in pdf


def test_only_built_reports_get_a_tile():
    assert ".filter((r) => r.live)" in REPORTS
    assert "reports={builtReports}" in REPORTS
    assert "activeCategory.reports.find((r) => r.live)" in REPORTS


def test_the_sidebar_hides_categories_with_no_built_report():
    # By the catalog's live flags, not a list, so a category returns once built.
    assert 'queryKey: ["reports", "catalog"]' in SIDEBAR
    assert "k.reports.some((r) => r.live)" in SIDEBAR
    assert "shownReportCategories.map(" in SIDEBAR
    assert "reportCategories.map(" not in SIDEBAR.replace("shownReportCategories.map(", "")


# ---- Topbar school picker -----------------------------------------------------

def test_the_picker_lists_every_school():
    assert "fetchAllPages(" in TOPBAR
    assert "api.schools()" not in TOPBAR


def test_a_failed_switch_says_so():
    pick = _block(TOPBAR, "async function pick", 900)
    assert "try {" in pick and "catch (e)" in pick
    assert "Could not return to platform scope" in pick
    assert 'role="alert"' in TOPBAR


def test_the_picker_says_what_it_is_for_now():
    assert "routes an\n * import" not in TOPBAR and "import into" not in TOPBAR
    assert "Communication" in TOPBAR and "assistant" in TOPBAR


# ---- Communication ----------------------------------------------------------

def test_notices_outside_their_window_are_marked():
    assert "function hiddenReason(" in COMMS
    assert "Not showing yet: starts" in COMMS and "Not showing: ended" in COMMS


def test_a_several_role_notice_is_labelled_by_its_roles():
    assert '.split(",")' in _block(COMMS, "const labelOf", 300)


# ---- Login --------------------------------------------------------------------

def test_a_failed_school_choice_is_shown():
    choose = _block(LOGIN, "async function onChooseSchool", 500)
    assert "await chooseSchool(schoolId)" in choose and "catch (err)" in choose and "setError(" in choose
    # The card shows the error beside the school list, where the form is not.
    needs = _block(LOGIN_CARD, "Choose your school", 1600)
    assert "{error && " in needs
