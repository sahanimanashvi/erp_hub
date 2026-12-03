"""Super admin Schools page: the directory and Add School (BUG-006, -007, -014,
-015, -017, -019, -020, -021, -022, -023, -025, -029).

Reads the page source, as the other portal checks here do; the backend half
(the profile seed, the board, the phone) is tested in tenancy-service and the
control plane.
"""

from __future__ import annotations

import pathlib

WEB = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "website"
PAGE = (WEB / "app" / "(super-admin)" / "super-admin" / "(app)" / "schools" / "page.tsx").read_text(encoding="utf-8")
PLACES = (WEB / "portals" / "super-admin" / "lib" / "places.ts").read_text(encoding="utf-8")


def test_the_status_pill_is_the_switch_and_trial_comes_back_as_trial():
    # BUG-006: no separate Active toggle; the pill asks first and keeps trial.
    assert 'role="switch"' not in PAGE
    assert "onClick={() => toggleStatus(t)}" in PAGE
    assert "window.confirm(msg)" in PAGE[PAGE.index("async function toggleStatus"):]
    assert 'subscription_status === "trialing" ? "trial" : "active"' in PAGE


def test_the_table_fits_its_card():
    # BUG-007: no minimum width forcing a sideways scroll.
    directory = PAGE[PAGE.index("{/* Tenant directory */}"):PAGE.index("{/* CSV import result")]
    assert "min-w-[" not in directory and "overflow-x-auto" not in directory


def test_add_school_asks_the_place_with_the_principal_profiles_lists():
    # BUG-014 / BUG-015: India's states and cities and the India Post check,
    # shared with the School Profile; the place is sent to start that profile.
    for name in ("STATE_OPTIONS", "cityOptions", "usePincodeCheck", "PinNote", "COUNTRY_CURRENCY"):
        assert name in PLACES and name in PAGE, name
    assert "@principal/" in PLACES
    assert "profile," in PAGE and "pinCheck.blocks" in PAGE


def test_the_contact_mobile_is_digits_only():
    # BUG-017.
    assert r"const PHONE_RE = /^\+?[0-9]{10,12}$/;" in PAGE


def test_add_school_has_a_board_and_real_plans():
    # BUG-019 and BUG-029: boards from the content bank, plans from the control plane.
    assert "api.libraryBoards()" in PAGE and "Board affiliated" in PAGE
    assert "cp.plans()" in PAGE and "PLAN_API" not in PAGE
    assert '<option value="basic">' not in PAGE


def test_the_directory_filters_and_sorts():
    # BUG-020 / BUG-022: type, plan, payment and board filters, clearable; sort by newest.
    for v in ('value="college">Type: Colleges', "Board: Not set", 'value="newest"', "planFilter.map", "PAY_ORDER.map"):
        assert v in PAGE, v
    assert "onClick={clearFilters}" in PAGE


def test_trial_is_counted_and_settable():
    # BUG-021: a fifth card, and Trial in the profile's status list.
    assert 'label: "Trial"' in PAGE
    assert 'const SETTABLE_STATUSES = ["active", "trial", "suspended", "archived"];' in PAGE


def test_select_all_takes_what_the_filters_show():
    # BUG-025.
    assert "onChange={toggleAll}" in PAGE
    assert "const selectable = filtered.filter" in PAGE
    assert "const targets = shownSelected;" in PAGE


def test_new_opens_add_school():
    # The dashboard's Add School links to /schools?new=1.
    assert 'searchParams.get("new") === "1"' in PAGE


# ---- round 2 of the audit ----
def test_deleted_schools_are_listed_and_restored():
    # The dialogs promised a restore; the directory now lists archived schools
    # (Status: Archived) and puts one back, as trial while its subscription is.
    assert '<option value="archived">Status: Archived (deleted)</option>' in PAGE
    assert "includeArchived: false" not in PAGE
    restore = PAGE[PAGE.index("async function restoreSchool"):]
    assert "window.confirm(" in restore[:600] and "reopenStatus(payOf(t))" in restore[:600]
    assert "onClick={() => restoreSchool(t)}" in PAGE


def test_an_archived_slug_points_to_restore():
    assert "archivedSlugs" in PAGE and "which was deleted (archived). Restore it instead" in PAGE
    assert "onClick={onShowArchived}" in PAGE


def test_the_csv_import_takes_the_add_school_path_and_parses_quotes():
    csv = PAGE[PAGE.index("async function onCsv"):PAGE.index("const toastEl")]
    assert "cp.provisionSchool(" in csv and "deployment_id: server.id" in csv
    assert 'subscription_status: status === "trial" ? "trialing" : "active"' in csv
    # The shared reader (quotes, doubled quotes, CRLF), not a split on every comma.
    assert 'from "@principal/lib/sheet"' in PAGE and '.split(",")' not in PAGE


def test_emailed_is_only_claimed_when_the_server_says_so():
    assert "Also emailed to {tenant.admin}." not in PAGE
    assert "resetPw.emailed" in PAGE and "created.emailed" in PAGE
    assert "These have also been emailed to the principal. They sign in" not in PAGE


def test_a_failed_status_change_is_not_shown_as_made():
    profile = PAGE[PAGE.index("const changeStatus"):PAGE.index("const changeKind")]
    assert "setStatus(" not in profile
    assert profile.index("await writeStatus(") < profile.index("onUpdate(")


def test_the_logo_is_saved_to_the_school_not_this_browser():
    assert "localStorage.getItem" not in PAGE and "localStorage.setItem" not in PAGE
    assert "logo_url: logo" in PAGE and "api.schoolLogo(" in PAGE


def test_member_changes_refresh_the_directory():
    assert PAGE.count("onMembersChanged?.()") == 2 and "async function refreshTenant" in PAGE


def test_the_directory_reads_every_page_and_other_servers():
    assert "api.schools({ offset })" in PAGE and "has_next" in PAGE
    assert "cpToTenant" in PAGE and "if (t.remote) return cp.updateSchool(" in PAGE


def test_no_status_due_and_a_slug_for_other_scripts():
    assert 'value="due"' not in PAGE
    assert "The name has no English letters or digits to make a slug from" in PAGE
