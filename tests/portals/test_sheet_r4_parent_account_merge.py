"""Parent bug sheet: one Account page instead of Profile and Settings.

Parent TEST 2 BUG-07 and Parent BUG-124: "Profile and Settings repeat a lot."
The sign-in email and Change Password were on both pages, and so were the
linked children. They are one page now, /account, in tabs (Profile, Security,
Notifications, App preferences, Payments, Privacy & data), and each item is on
it once. /profile and /settings redirect to its tabs.

Parent TEST 2 BUG-06: "notification preferences have no master switch." The
matrix has an "All notifications" switch and one per channel column, and they
save through the same preference PUT as the row switches.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
APP = ERP / "frontend" / "website" / "app" / "(parent)" / "parent" / "(app)"
ACCOUNT = (APP / "account" / "page.tsx").read_text(encoding="utf-8")
PROFILE = (APP / "profile" / "page.tsx").read_text(encoding="utf-8")
SETTINGS = (APP / "settings" / "page.tsx").read_text(encoding="utf-8")
PREFS = (ERP / "frontend" / "website" / "portals" / "parent" / "lib" / "preferences.ts").read_text(encoding="utf-8")
NAV = (ERP / "frontend" / "website" / "portals" / "parent" / "lib" / "nav-groups.ts").read_text(encoding="utf-8")


# --- BUG-07 / BUG-124: one page, each item once ------------------------------


def test_bug_07_old_addresses_redirect_to_their_tab() -> None:
    assert 'redirect("/account?tab=profile")' in PROFILE
    assert 'redirect("/account?tab=security")' in SETTINGS
    # Nothing else is left on the old pages to drift out of step again.
    for old in (PROFILE, SETTINGS):
        assert "useQuery" not in old and "ChangePasswordModal" not in old


def test_bug_07_the_sidebar_opens_the_one_page() -> None:
    account = re.search(r'\{ key: "account".*\}', NAV)
    assert account is not None
    assert '{ href: "/account", label: "Account" }' in account.group(0)
    assert '"/profile"' not in NAV and '"/settings"' not in NAV


def test_bug_07_the_tabs_the_sheet_asked_for() -> None:
    for key, label in (
        ("profile", "Profile"),
        ("security", "Security"),
        ("notifications", "Notifications"),
        ("payments", "Payments"),
        ("privacy", "Privacy & data"),
    ):
        assert f'{{ key: "{key}", label: "{label}" }}' in ACCOUNT, f"no {label} tab"
    # The tab is read from ?tab= (what the redirects send) or a #hash.
    assert 'new URLSearchParams(window.location.search).get("tab")' in ACCOUNT
    assert "window.location.hash" in ACCOUNT


def test_bug_124_change_password_and_sign_in_email_appear_once() -> None:
    assert ACCOUNT.count(">Change Password<") == 1
    assert ACCOUNT.count("<ChangePasswordModal") == 1
    assert ACCOUNT.count('label="Sign-in email"') == 1
    assert "Signed in as" not in ACCOUNT, "the sign-in email is shown a second time"


def test_bug_124_the_children_are_listed_once() -> None:
    assert ACCOUNT.count(">My Children<") + ACCOUNT.count('title="My Children"') == 1
    assert ">Linked Children<" not in ACCOUNT
    assert ACCOUNT.count("g!.children.map(") == 1
    assert "guardian?.children" not in ACCOUNT, "a second children list reads the record again"


def test_bug_124_one_read_of_the_guardian_record() -> None:
    assert ACCOUNT.count("api.myGuardianProfile()") == 2  # the page, and the data export
    assert ACCOUNT.count("useQuery(") == 1


def test_bug_07_nothing_either_page_could_do_is_lost() -> None:
    """Every control from Profile and from Settings is still on Account."""
    for needle in (
        # Profile
        "Personal Information",
        "<AskOfficeLink />",
        "Your login isn&apos;t linked to a guardian record yet",
        # Settings: security
        "Two-factor authentication isn&apos;t available on this portal yet",
        "onClick={() => logout()}",
        # Settings: preferences
        'label="Language"',
        'label="Time zone"',
        'label="Date format"',
        'label="Default child"',
        # Settings: billing and privacy
        '"billing.preferredMethod"',
        '"privacy.teachersMayContact"',
        'downloadMyData("csv")',
        'downloadMyData("pdf")',
    ):
        assert needle in ACCOUNT, f"lost in the merge: {needle}"


def test_bug_07_the_ask_the_office_link_moved_with_profile() -> None:
    """Profile's "Ask the office" (BUG-117, which opens a chat with the office)
    came over to Account with the rest of Profile."""
    assert "The school office keeps these details. Something wrong?" in ACCOUNT
    assert "<AskOfficeLink />" in ACCOUNT


# --- BUG-06: the master and per-channel switches -----------------------------


def test_bug_06_there_is_an_all_notifications_switch() -> None:
    assert '<Toggle label="All notifications" on={allNotifOn} onChange={setAllNotifications} />' in ACCOUNT
    assert "const allNotifOn = notifOnCount === ALL_NOTIF_KEYS.length;" in ACCOUNT


def test_bug_06_every_channel_column_has_a_switch() -> None:
    assert 'const CHANNELS = ["email", "sms", "app"] as const;' in ACCOUNT
    assert "label={`All ${CHANNEL_LABEL[ch]} notifications`}" in ACCOUNT
    assert "onChange={(v) => setChannel(ch, v)}" in ACCOUNT
    channel_on = re.search(r"const channelOn = .*", ACCOUNT)
    assert channel_on and "NOTIF_ROWS.every(" in channel_on.group(0), "a column switch is on only when all its rows are"


def test_bug_06_master_switches_write_the_row_keys_through_the_same_store() -> None:
    """The keys notify_users reads, via the one preference PUT."""
    assert "const notifKey = (row: string, ch: string) => `notify.${row}.${ch}`;" in ACCOUNT
    # The row switches use the same key builder...
    assert "const key = notifKey(r.key, ch);" in ACCOUNT
    assert "onChange={(v) => prefs.set(key, v)}" in ACCOUNT
    # ...and the master/channel switches write those keys in one patch.
    assert "prefs.setMany(Object.fromEntries(ALL_NOTIF_KEYS.map((k) => [k, on])))" in ACCOUNT
    assert "prefs.setMany(Object.fromEntries(NOTIF_ROWS.map((r) => [notifKey(r.key, ch), on])))" in ACCOUNT
    # setMany is the same mutation as set: one PUT of the merged document.
    set_many = re.search(r"const setMany = useCallback\(\s*\(patch: [^)]*\) => (.*?),\s*\[save\]", PREFS, re.S)
    assert set_many is not None, "preferences has no setMany"
    assert set_many.group(1).strip() == "save.mutate(patch)"
    assert "api.putPreference<Prefs>(DOC_KEY, { ...(saved as Prefs), ...patch })" in PREFS
    assert re.search(r"\n    setMany,\n", PREFS), "setMany is not returned by usePreferences"
