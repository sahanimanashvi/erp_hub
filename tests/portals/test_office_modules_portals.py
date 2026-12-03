"""Office modules granted on Employee -> Designation reach the employee.

Ticking Transport, Health, Fees or another module with no staff-portal page for a
teacher used to change nothing (Principal TEST 2 BUG-76). Now the staff portal
lists them under "School office", and the principal portal opens for the
employee with only those modules. The server half (token permissions, the
settings lock) is tested in py-common, tenancy-service and erp-service.
"""

from __future__ import annotations

import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[2]
WEB = ROOT / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"


def read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


PRIV = read(ROOT / "packages" / "shared-api" / "src" / "privileges.ts")
OFFICE = PRIV[PRIV.index("export const OFFICE_MODULES"):
              PRIV.index("export function officeModuleForPath")]


STAFF_SHELL = WEB / "portals" / "staff" / "components" / "shell"
STAFF_APP = WEB / "app" / "(staff)" / "staff" / "(app)"


def test_the_staff_menu_lists_the_granted_office_modules():
    side = read(STAFF_SHELL / "Sidebar.tsx")
    links = read(STAFF_SHELL / "OfficeLinks.tsx")
    assert "<OfficeLinks" in side
    assert "api.myOfficeAccess()" in links and "School office" in links
    # The session is carried across, not the password and not a second sign-in.
    frame = read(STAFF_SHELL / "OfficeFrame.tsx")
    assert "stashLoginAs(" in frame and 'refresh: ""' in frame


def test_office_pages_open_inside_the_staff_portal():
    # A School office link used to leave for the principal portal (/app), with
    # its own menu and top bar. Now it stays at /staff/office/<page>, where the
    # page is framed under the staff portal's menu and top bar.
    links = read(STAFF_SHELL / "OfficeLinks.tsx")
    assert "href={officeHref(" in links
    assert "window.location" not in links and '"/app' not in links
    # The pages ticked, grouped and named as the principal's menu does it.
    assert "officeMenuGroups()" in links and "officePageAllowed(grants, p.href, menu)" in links
    layout = read(STAFF_APP / "office" / "layout.tsx")
    assert "<OfficeFrame />" in layout
    assert (STAFF_APP / "office" / "[[...path]]" / "page.tsx").exists()
    frame = read(STAFF_SHELL / "OfficeFrame.tsx")
    assert "<iframe" in frame and "${PRINCIPAL_BASE}${wanted.current}" in frame
    # Only messages from its own frame, on this origin, move the staff address.
    assert "e.source !== frame.current?.contentWindow || e.origin !== window.location.origin" in frame
    assert "window.history.replaceState(null, \"\", next)" in frame


def test_the_principal_portal_draws_only_the_page_inside_the_frame():
    layout = read(APP / "layout.tsx")
    assert "if (framed && status !== \"loading\") return <OfficeFramePage>{children}</OfficeFramePage>;" in layout
    # No sign-in page inside the frame: the staff portal hands its session over.
    assert "if (framed) return;" in layout
    page = read(WEB / "portals" / "principal" / "components" / "shell" / "OfficeFramePage.tsx")
    assert "<OfficeGuard>{children}</OfficeGuard>" in page and "<PlanGuard>" in page
    for chrome in ("<Sidebar", "<Topbar", "<ChatWidget", "DemoBanner"):
        assert chrome not in page, chrome
    assert "e.source !== window.parent || e.origin !== window.location.origin" in page
    frame = read(WEB / "lib" / "office-frame.ts")
    assert 'OFFICE_BASE = "/staff/office"' in frame


def test_an_office_session_never_replaces_a_principal_signed_in_elsewhere():
    auth = read(WEB / "portals" / "principal" / "lib" / "auth.tsx")
    # Framed, the session is kept in this tab's sessionStorage, not localStorage.
    assert "return inStaffFrame() ? sessionStorage : localStorage;" in auth
    assert "localStorage.setItem(LS_TOKEN" not in auth and "localStorage.getItem(LS_TOKEN" not in auth
    # The frame and the staff page share one refresh token: spent one at a time.
    assert "withStaffRefreshLock(spend)" in auth
    staff = read(WEB / "portals" / "staff" / "lib" / "auth.tsx")
    assert "await withStaffRefreshLock(async () => {" in staff


def test_the_principal_portal_keeps_an_employee_to_their_modules():
    layout = read(APP / "layout.tsx")
    assert "<OfficeGuard>{children}</OfficeGuard>" in layout
    side = read(WEB / "portals" / "principal" / "components" / "shell" / "Sidebar.tsx")
    assert "if (!officeAllows(href)) return false;" in side
    access = read(WEB / "portals" / "principal" / "lib" / "office-access.tsx")
    assert "api.myOfficeAccess()" in access and "token_current" in access


def test_the_principal_assistant_is_the_principals_only():
    layout = read(APP / "layout.tsx")
    assert re.search(r'activeSchool\?\.role === "principal" && <ChatWidget', layout)


def test_who_gets_what_is_never_an_office_page():
    # Members & Access, the Designation page and the School Profile save through
    # routes the server keeps for the principal's role.
    for page in ('"/members"', '"/staff/designation"', '"/setup/general"'):
        assert page not in OFFICE, page


def test_transport_fee_pages_are_fees_not_transport():
    transport = OFFICE[OFFICE.index('key: "transport"'):OFFICE.index('key: "discipline"')]
    assert "/fees/transport-fee" not in transport


def test_an_employee_never_gets_a_dead_login_button():
    staff = read(APP / "staff" / "page.tsx")
    assert "const wantsLogin = asked && isHead;" in staff
    # Login details is only in the row's More menu now (sheet round 9, BUG-16
    # took the row icon out), and only the head of school is offered it.
    login_details = r'\{isHead && <button onClick=\{\(\) => \{ const r = rawById\(menu\.id\); setMenu\(null\); if \(r\) setCreds\(r\); \}\}[^>]*>Login details</button>\}'
    assert re.search(login_details, staff)
    assert 'title="Login details"' not in staff
    add = read(APP / "staff" / "add" / "page.tsx")
    assert "const wantsLogin = isHead && v.enableLogin" in add
    start = read(APP / "admissions" / "start" / "page.tsx")
    assert "if (emailValid && isHead) {" in start
