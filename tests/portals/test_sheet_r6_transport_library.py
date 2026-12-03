"""Principal sheet round 6 re-test fails: Transport + Library.

Old BUG-353 (Transport Setup: no drop-off stop for a child on a route) and
TEST 2 BUG-036 (Assign Student To Route asked for "Stoppage", not pickup and
drop). On the web build the testers saw, Transport Setup's Students step had
"Boarding stop" and an optional "Drop-off stop" that read "Same as boarding";
Assign Student To Route had "Boarding Stoppage" / "Drop-off Stoppage". Main
(PR #1087, not yet deployed when the sheet was saved) asks for a Pickup stop and
a Drop stop, both required, on every web screen that seats a child. The Android
app still had no drop stop at all on its Transport Setup, its Assign Student To
Route ("Stoppage") and the route's Assign sheet; it now asks for both.

TEST 2 BUG-046 / 047 / 048 / 049 (Library) were fixed on the web in PR #1096,
merged while the build the testers used was still the old one. These pin the
web behaviour the tester checks, and the Android mirrors: Library Setup on the
app showed five built-in categories (Fiction, Reference ...) and saved them as
the school's on the first add; its two Issue Book date pickers allowed today
(and the scan screen any past date).

Source checks, like the other test_sheet_r* files; the API rules have their own
tests (erp-service test_sheet_r5_048_library_categories.py,
test_sheet_r5_049_due_after_issue_date.py, test_transport_drop_stop.py).
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
REPO = ERP.parent
WEB = ERP / "frontend" / "website"
PRIN = WEB / "app" / "(principal)" / "app" / "(app)"
STAGE = (WEB / "portals" / "principal" / "components" / "transport-setup" / "StudentsStage.tsx").read_text()
SETUP_PAGE = (PRIN / "transport-setup" / "page.tsx").read_text()
ASSIGN = (PRIN / "transport" / "assign-student" / "page.tsx").read_text()
LIB = PRIN / "library"
LIB_PAGE = (LIB / "page.tsx").read_text()
LIB_CATALOG = (LIB / "catalog" / "page.tsx").read_text()
LIB_SCAN = (LIB / "issue" / "page.tsx").read_text()
LIB_SETUP = (PRIN / "setup" / "library" / "page.tsx").read_text()
LIBRARY_PY = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "library.py").read_text()

APP = REPO / "mobile" / "skolar_app" / "lib"
WIZARD = (APP / "features" / "hostel_transport" / "transport_wizard_screen.dart").read_text()
SCREENS = (APP / "features" / "transport" / "transport_screens.dart").read_text()
APP_ASSIGN = SCREENS[SCREENS.index("class _AssignStudentScreenState"):SCREENS.index("// ═══ /setup/transport")]
APP_SHEET = SCREENS[SCREENS.index("class _AssignSheetState"):SCREENS.index("class ManageRouteScreen")]
APP_WIZ_STUDENTS = WIZARD[WIZARD.index("class _StudentsStageState"):WIZARD.index("class _GpsStage ")]
DOC_LISTS = (APP / "core" / "doc_list_configs.dart").read_text()
APP_LIB = (APP / "features" / "library" / "library_screen.dart").read_text()
APP_SCAN = (APP / "features" / "library" / "scan_issue_screen.dart").read_text()


# ---- BUG-353: the Transport Setup page itself --------------------------------

def test_353_transport_setup_students_step_asks_for_pickup_and_drop():
    # The page the sidebar's "Transport Setup" opens renders this step.
    assert '{key === "students" && <StudentsStage data={data} goTo={goKey} />}' in SETUP_PAGE
    assert '<Field label="Pickup stop">' in STAGE and '<Field label="Drop stop">' in STAGE
    assert "optional" not in STAGE[STAGE.index('<Field label="Drop stop">') - 40:STAGE.index('<Field label="Drop stop">') + 40]
    assert "Same as boarding" not in STAGE
    assert 'if (!dropStop) return setError("Choose the drop stop.");' in STAGE
    # A child already on the route: both stops shown and changeable.
    # Through tripLines since round 7: "Pickup: <stop> at <time> / Drop: <stop> at <time>".
    assert "tripLines(route?.stops, a.stop_name, a.drop_stop_name)" in STAGE and "`${trip.pickup} / ${trip.drop}`" in STAGE
    assert "Change ${a.student_name}'s stops" in STAGE and '<Field label="Drop stop" className="w-44">' in STAGE


def test_353_app_transport_setup_asks_for_a_drop_stop():
    s = APP_WIZ_STUDENTS
    assert "label: 'Pickup stop'" in s and "label: 'Drop stop'" in s
    assert "if (_drop.isEmpty && hasStops) return setState(() => _error = 'Choose the drop stop.');" in s
    assert "if (_drop.isNotEmpty && _drop != _stop) 'drop_stop_name': _drop," in s
    assert "if (!_dropTouched) _drop = _stop;" in s
    assert "'Pickup: ${a['stop_name']} · Drop: " in s and "Boards at" not in s


# ---- BUG-036: pickup and drop, not "stoppage" ---------------------------------

def test_036_web_assign_student_says_pickup_and_drop():
    assert "<Lbl req>Pickup Stop</Lbl>" in ASSIGN and "<Lbl req>Drop Stop</Lbl>" in ASSIGN
    assert not re.search(r"<Lbl[^>]*>[^<]*Stoppage", ASSIGN)
    assert 'if (!dropStop) return setError("Please select the drop stop.");' in ASSIGN


def test_036_app_assign_student_says_pickup_and_drop():
    assert "FieldLabel('Stoppage'" not in APP_ASSIGN
    assert "FieldLabel('Pickup Stop *'" in APP_ASSIGN and "FieldLabel('Drop Stop *'" in APP_ASSIGN
    assert "_error = 'Please select the drop stop.'" in APP_ASSIGN
    assert "if (_drop.isNotEmpty && _drop != _stop) 'drop_stop_name': _drop," in APP_ASSIGN
    assert "'Pickup: ${_txt(a['stop_name'])} · Drop: " in APP_ASSIGN


def test_036_app_route_assign_sheet_has_a_drop_stop():
    assert "FieldLabel('Pickup stop'" in APP_SHEET and "FieldLabel('Drop stop'" in APP_SHEET
    assert "_error = 'Pick the drop stop.'" in APP_SHEET
    assert "if (_drop.isNotEmpty && _drop != _stop) 'drop_stop_name': _drop," in APP_SHEET


# ---- BUG-046 / 048: the school's own categories, no built-in ones -------------

BUILT_IN = ("'Textbook'", '"Textbook"', '"Fiction"', "'Fiction'", '"Magazine"', '"Encyclopedia"')


def test_046_048_web_book_forms_offer_library_setup_categories_only():
    assert "categoryNames(libSettings)" in LIB_PAGE and "options: categoryOptions" in LIB_PAGE
    assert "useLibraryCategories()" in LIB_CATALOG and "options={categories.names}" in LIB_CATALOG
    for src in (LIB_PAGE, LIB_CATALOG, LIB_SETUP):
        assert not any(b in src for b in BUILT_IN)
    # A category added in Library Setup is saved at once, so the forms see it.
    assert "catsMut.mutate({ next, before: cats, done: `Category \"${c.name}\" added` });" in LIB_SETUP
    assert "def library_category(" in LIBRARY_PY


def test_048_app_library_setup_shows_no_built_in_categories():
    setup = DOC_LISTS[DOC_LISTS.index("'/setup/library': DocListConsole("):]
    cats_tab = setup[setup.index("listPath: 'cats'"):setup.index("label: 'Member Types'")]
    assert "seed:" not in cats_tab


# ---- BUG-047: no Quick Actions card; its one unique action at the top ---------

def test_047_library_has_no_quick_actions_and_return_is_at_the_top():
    assert "Quick Actions</" not in LIB_PAGE and "QUICK_ACTIONS" not in LIB_PAGE
    actions = LIB_PAGE[LIB_PAGE.index("<StatsBar"):LIB_PAGE.index("{stats.map((s) => (")]
    for label in ("Add New Book", "Import Books", "Return Book", "Issue Book"):
        assert label in actions


# ---- BUG-049: a book is due tomorrow at the earliest --------------------------

def test_049_web_issue_forms_refuse_today_and_the_past():
    assert 'min: earliestDue, minLabel: "tomorrow (the day after it is issued)"' in LIB_PAGE
    assert "if (v.due && v.due < earliestDue) return notify(" in LIB_PAGE
    assert 'min={firstDueDate(todayISO())}' in LIB_SCAN
    assert "dueDate < firstDueDate(todayISO())" in LIB_SCAN
    assert "if body.due_date and body.due_date <= issued_on:" in LIBRARY_PY


def test_049_app_issue_pickers_start_tomorrow():
    tomorrow = "DateUtils.dateOnly(DateTime.now()).add(const Duration(days: 1))"
    assert f"firstDate: {tomorrow}," in APP_LIB
    assert f"final first = {tomorrow};" in APP_SCAN and "firstDate: first," in APP_SCAN
    assert "firstDate: DateTime(2000)" not in APP_SCAN
    assert "firstDate: DateTime.now()," not in APP_LIB
