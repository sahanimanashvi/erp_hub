"""No Quick Actions card on five more pages, and no action lost with it.

The rule the teacher Account page (Teacher TEST 2 BUG-023), principal Library
(BUG-047) and Houses (BUG-307) already follow: a quick action that repeats one on
the page, or a link to a page the sidebar lists, is dropped; one found nowhere
else moves to the page's top action area.

  Teacher dashboard   all six were links to sidebar pages
  Lesson Plans        Upload Lesson Plan and Refresh are header buttons already
  Student profile     Edit Profile is a header button, Report Card opened Grades
                      (sidebar); Download ID Card and View Documents moved up
  Parent My Children  Attendance, Grades, Fees, Messages: sidebar pages
  Super-admin school  Manage subscription is the Subscription tab, Suspend /
                      Reactivate its Status select; Open Principal portal and
                      Reset owner password moved up (Principal portal since
                      dropped: it opened a sign-in the super admin cannot use,
                      BUG-023)
"""

from __future__ import annotations

import pathlib

APP = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website" / "app"
WEB = APP.parent


def _read(*parts: str) -> str:
    return APP.joinpath(*parts, "page.tsx").read_text(encoding="utf-8")


TEACHER_DASH = _read("(staff)", "staff", "(app)", "dashboard")
LESSON_PLANS = _read("(staff)", "staff", "(app)", "lesson-plans")
STUDENT_PROFILE = _read("(student)", "student", "(app)", "profile")
MY_CHILDREN = _read("(parent)", "parent", "(app)", "my-children")
SA_SCHOOLS = _read("(super-admin)", "super-admin", "(app)", "schools")

STAFF_NAV = (WEB / "portals" / "staff" / "lib" / "nav.ts").read_text(encoding="utf-8")
STUDENT_NAV = (WEB / "portals" / "student" / "components" / "shell" / "Sidebar.tsx").read_text(encoding="utf-8")
PARENT_NAV = (WEB / "portals" / "parent" / "lib" / "nav-groups.ts").read_text(encoding="utf-8")


def test_teacher_dashboard_has_no_quick_actions() -> None:
    assert ">Quick Actions<" not in TEACHER_DASH and "quickActions" not in TEACHER_DASH
    # AI Studio's tools are in the menu themselves; /ai (and /ai-tools) open the first (Teacher TEST 2 BUG-011).
    for href in ("/attendance", "/gradebook", "/assignments", "/timetable", "/announcements", "/ai/assistant"):
        assert f'href: "{href}"' in STAFF_NAV, href


def test_lesson_plans_has_no_quick_actions() -> None:
    assert ">Quick Actions<" not in LESSON_PLANS
    header = LESSON_PLANS[: LESSON_PLANS.index("Left column")]
    assert "onClick={openUpload}" in header and "Upload Lesson Plan" in header
    assert "onClick={() => listQ.refetch()}" in header


def test_student_profile_has_no_quick_actions() -> None:
    assert ">Quick Actions<" not in STUDENT_PROFILE and "quickActions" not in STUDENT_PROFILE
    # The header panel of the profile layout (PR #1141): from the page title to the load-error note.
    header = STUDENT_PROFILE[STUDENT_PROFILE.index(">My Profile</h1>") : STUDENT_PROFILE.index("profileQ.isError &&")]
    for action in ('setPanel("edit")', 'setPanel("idCard")', 'setPanel("documents")'):
        assert action in header, action
    # Both panels the moved buttons open are still drawn.
    assert 'panel === "idCard" &&' in STUDENT_PROFILE and 'panel === "documents" &&' in STUDENT_PROFILE
    assert 'href: "/grades"' in STUDENT_NAV


def test_my_children_has_no_quick_actions() -> None:
    assert ">Quick Actions<" not in MY_CHILDREN
    for href in ("/attendance", "/grades", "/fees", "/messages"):
        assert f'href: "{href}"' in PARENT_NAV, href


def test_super_admin_school_has_no_quick_actions() -> None:
    assert ">Quick Actions<" not in SA_SCHOOLS
    # The two actions sit in the profile's page header, as Back and Portfolio do
    # on a student's profile, not in a card of their own.
    header = SA_SCHOOLS[SA_SCHOOLS.index("{/* Page header: what this page is, and the ways out of it */}") : SA_SCHOOLS.index("{/* Identity */}")]
    assert "onClick={resetOwnerPassword}" in header
    assert "openPortal" not in SA_SCHOOLS
    # What it repeated: the Subscription tab, whose Status select suspends and reactivates.
    assert "onClick={() => setTab(t.key)}" in SA_SCHOOLS
    assert 'onChange={(e) => changeStatus(e.target.value)}' in SA_SCHOOLS
    # Trial is one of its options too (BUG-021).
    assert '["active", "trial", "suspended", "archived"]' in SA_SCHOOLS
