"""Teacher bug sheet: one Account page instead of Profile and Settings.

Teacher TEST 2 BUG-023: "remove the Quick Actions card from Profile." It held
Change Password (also on Settings) and "Account details" (which opened
Settings). The card is gone; Change Password is on Account's Security tab, and
"Account details" was Settings, which is this page now.

Teacher TEST 2 BUG-024: "Profile and Settings are nearly the same." Settings
opened with a Profile card repeating Profile's name, email, phone, employee
number, designation and status. They are one page now, /account, with a
Profile and a Security tab; /profile and /settings redirect to them.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
APP = ERP / "frontend" / "website" / "app" / "(staff)" / "staff" / "(app)"
ACCOUNT = (APP / "account" / "page.tsx").read_text(encoding="utf-8")
PROFILE = (APP / "profile" / "page.tsx").read_text(encoding="utf-8")
SETTINGS = (APP / "settings" / "page.tsx").read_text(encoding="utf-8")
NAV = (ERP / "frontend" / "website" / "portals" / "staff" / "lib" / "nav.ts").read_text(encoding="utf-8")


# --- BUG-023: no Quick Actions card ------------------------------------------


def test_bug_023_the_quick_actions_card_is_gone() -> None:
    assert ">Quick Actions<" not in ACCOUNT
    assert "quickActions" not in ACCOUNT
    assert 'router.push("/settings")' not in ACCOUNT


def test_bug_023_what_it_held_is_still_reachable() -> None:
    # Change Password: once, on the Security tab.
    assert ACCOUNT.count(">Change Password<") == 1
    assert "onClick={() => setPwModal(true)}" in ACCOUNT
    assert "api.changePassword(" in ACCOUNT
    # "Account details" opened /settings, which now redirects to this page.
    assert 'redirect("/account?tab=security")' in SETTINGS


# --- BUG-024: one page -------------------------------------------------------


def test_bug_024_old_addresses_redirect_to_their_tab() -> None:
    assert 'redirect("/account?tab=profile")' in PROFILE
    assert 'redirect("/account?tab=security")' in SETTINGS
    for old in (PROFILE, SETTINGS):
        assert "useStaff" not in old and "ChangePasswordModal" not in old


def test_bug_024_the_sidebar_has_one_entry() -> None:
    assert '{ href: "/account", label: "My Profile", icon: UserRound },' in NAV
    assert 'href: "/profile"' not in NAV
    assert 'href: "/settings"' not in NAV


def test_bug_024_two_tabs_read_from_the_address() -> None:
    assert '{ key: "profile", label: "Profile" }' in ACCOUNT
    assert '{ key: "security", label: "Security" }' in ACCOUNT
    assert 'new URLSearchParams(window.location.search).get("tab")' in ACCOUNT
    assert "window.location.hash" in ACCOUNT


def test_bug_024_the_staff_record_is_shown_once() -> None:
    """Settings' own Profile card (Full Name / Email Address / Employee No...) is gone."""
    assert '"Employee No"' not in ACCOUNT
    assert '"Email Address"' not in ACCOUNT
    # One staff-record panel: the employee ID is shown once, on the Profile tab.
    assert ACCOUNT.count('label="Employee ID"') == 1
    # No inner Security tab of dashes beside the real one: Security is one of the
    # page's own tabs, alongside Personal and Professional.
    assert '{ key: "personal", label: "Personal" }' in ACCOUNT
    assert '{ key: "professional", label: "Professional"' in ACCOUNT
    assert '{ label: "Two-Factor Auth", value: "—"' not in ACCOUNT


def test_bug_024_the_sign_in_identity_is_shown_once() -> None:
    assert "Signed in as" not in ACCOUNT, "Linked Accounts already shows the sign-in email"
    assert ">Linked Accounts<" in ACCOUNT


def test_bug_024_nothing_either_page_could_do_is_lost() -> None:
    for needle in (
        "Edit Profile",
        "api.updateMyStaffRecord(",
        ">Account Summary<",
        ">Linked Accounts<",
        "Staff details are maintained by the school office",
        "Your login isn&apos;t linked to a staff record yet",
        "Two-factor authentication isn&apos;t available on this portal yet",
    ):
        assert needle in ACCOUNT, f"lost in the merge: {needle}"


def test_bug_024_the_security_tab_does_not_wait_on_the_staff_record() -> None:
    """Settings let a teacher change their password with no staff record; so must Account."""
    assert 'pageTab !== "security" && staffQ.isError ?' in ACCOUNT


def test_bug_024_no_preferences_tab_of_dashes() -> None:
    """Language, Time Zone, Email Notifications and Theme all read "—" with
    nothing behind them, and the staff portal has no per-user preference store
    to link to instead. No dead UI: the tab is gone."""
    assert "const preferences: Row[]" not in ACCOUNT
    assert "Preferences: preferences" not in ACCOUNT
    for row in ("Language", "Time Zone", "Email Notifications", "Theme"):
        assert f'{{ label: "{row}", value: "—"' not in ACCOUNT, f"the dead {row} row is back"


def test_bug_024_a_password_change_signs_the_portal_out() -> None:
    """The server revokes every refresh token on a change; the portal must
    follow, the same way the parent page does (shared modal's onChanged)."""
    assert "const { user, activeSchool, logout } = useAuth();" in ACCOUNT
    modal = ACCOUNT[ACCOUNT.index("<ChangePasswordModal"):]
    modal = modal[: modal.index("/>")]
    assert "onSubmit={(cur, next) => api.changePassword({ current_password: cur, new_password: next })}" in modal
    assert "onChanged={() => logout()}" in modal
