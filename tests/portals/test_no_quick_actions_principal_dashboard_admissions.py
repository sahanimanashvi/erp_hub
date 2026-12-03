"""No Quick Actions card on the principal dashboard, dashboard v2 and Admissions.

Each card repeated buttons already on its page; the actions found nowhere else
moved to the page's top action area, so none is lost. The dashboard's card was
a configurable widget: "Quick Actions" is off the widget list, and a saved
layout that still names it is ignored rather than breaking anything.
(HR has its own test: test_hr_142_attendance_report_quick_action.py.)
"""

from __future__ import annotations

import pathlib

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
DASH = (APP / "dashboard" / "page.tsx").read_text(encoding="utf-8")
V2 = (APP / "dashboard" / "v2" / "page.tsx").read_text(encoding="utf-8")
ADM = (APP / "admissions" / "page.tsx").read_text(encoding="utf-8")
CONFIG = (WEB / "portals" / "principal" / "lib" / "dashboard-config.ts").read_text(encoding="utf-8")


# ---- dashboard -----------------------------------------------------------------

def test_dashboard_has_no_quick_actions_card() -> None:
    assert ">Quick Actions<" not in DASH
    assert "const quickActions" not in DASH
    assert 'show("Quick Actions")' not in DASH


def test_dashboard_unique_actions_are_at_the_top() -> None:
    header = DASH[DASH.index("<PageTitle>{hello}</PageTitle>"):DASH.index("{overviewQ.isError && (")]
    assert "topActions.map(" in header
    actions = DASH[DASH.index("const topActions = ["):]
    actions = actions[:actions.index("];")]
    assert '{ label: "Generate Report", href: "/analytics"' in actions
    assert '{ label: "Add Homework", href: "/homework/create"' in actions


def test_dashboard_other_actions_are_links_already_on_the_page() -> None:
    for href in ("/attendance", "/communication/notice-board", "/events", "/students", "/billing", "/communication/student"):
        assert f'href="{href}"' in DASH or f'href: "{href}"' in DASH, href


def test_notices_and_events_fill_two_columns() -> None:
    row = DASH[DASH.index("{/* Notices / Events."):DASH.index("{/* Recent Notices")]
    assert 'className="mt-6 grid grid-cols-1 gap-4 sm:gap-6 md:grid-cols-2">' in row


def test_quick_actions_is_off_the_widget_list_and_stale_rows_are_ignored() -> None:
    widgets = CONFIG[CONFIG.index("export const DASHBOARD_WIDGETS = ["):CONFIG.index("] as const;")]
    assert '"Quick Actions"' not in widgets
    assert "(DASHBOARD_WIDGETS as readonly string[]).includes(r.item)" in CONFIG


# ---- dashboard v2 --------------------------------------------------------------

def test_v2_has_no_quick_actions_card() -> None:
    assert ">Quick Actions<" not in V2
    assert "const quick = [" not in V2


def test_v2_links_are_in_the_hero() -> None:
    hero = V2[V2.index("{/* Hero */}"):V2.index("{/* KPI band */}")]
    assert "topLinks.map(" in hero and 'href="/dashboard"' in hero
    links = V2[V2.index("const topLinks = ["):]
    links = links[:links.index("];")]
    for href in ("/admissions", "/staff/add", "/billing", "/exam-management/manage-exam", "/analytics"):
        assert f'href: "{href}"' in links, href
    # Notices is the notices panel's View All Notices.
    assert 'href="/communication/notice-board"' in V2


# ---- admissions ----------------------------------------------------------------

def test_admissions_has_no_quick_actions_card() -> None:
    assert ">Quick Actions<" not in ADM
    assert "const quickActions" not in ADM


def test_admissions_applicant_actions_are_top_buttons() -> None:
    top = ADM[ADM.index("<StatsBar"):ADM.index("{stats.map((s) => (")]
    assert "applicantActions.map((a) => (" in top
    assert "onClick={() => setQuickAction(a.label)}" in top
    actions = ADM[ADM.index("const applicantActions = ["):]
    actions = actions[:actions.index("];")]
    for label in ("Schedule Visit", "Upload Documents", "Assign Interview", "Generate Offer"):
        assert f'label: "{label}"' in actions, label
    # Each still opens the picker that applies the update.
    assert "<QuickActionModal action={quickAction}" in ADM
