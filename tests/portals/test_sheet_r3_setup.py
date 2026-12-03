"""Principal bug sheet, round 3: the sidebar and Setup.

* BUG-019: the sidebar has a search box over its modules and pages, the menu as
  this user sees it (plan, role and institution filters kept); arrow keys, Enter
  and Escape work in it.
* BUG-038: School Profile's Country and State lists are A to Z (Other last).
* BUG-039: a typed city naming another state ("South Delhi" under Uttar Pradesh)
  is refused, as "Delhi" already was.
* BUG-040: Notification Templates show "[Student name]", not "{student_name}";
  what is stored and sent is unchanged.
* BUG-041: Edit Member sends the role only when it changed (the API failure
  itself is in tenancy-service's tests).

Helpers are run for real through Node (type annotations stripped).
"""

from __future__ import annotations

import json
import pathlib
import re
import shutil
import subprocess

import pytest

ERP = pathlib.Path(__file__).resolve().parents[2]
REPO = ERP.parent
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
SIDEBAR = (WEB / "portals" / "principal" / "components" / "shell" / "Sidebar.tsx").read_text(encoding="utf-8")
GENERAL = (APP / "setup" / "general" / "page.tsx").read_text(encoding="utf-8")
OPTIONS = (WEB / "portals" / "principal" / "lib" / "admission-options.ts").read_text(encoding="utf-8")
PROFILE_TS = WEB / "portals" / "principal" / "lib" / "school-profile.ts"
PLACES_TS = WEB / "portals" / "principal" / "lib" / "india-places.ts"
TEMPLATES = (APP / "setup" / "notifications" / "page.tsx").read_text(encoding="utf-8")
MEMBERS = (APP / "members" / "page.tsx").read_text(encoding="utf-8")
ENDPOINTS = (ERP / "packages" / "shared-api" / "src" / "endpoints.ts").read_text(encoding="utf-8")
DART_FORMS = (REPO / "mobile" / "skolar_app" / "lib" / "core" / "settings_forms.dart").read_text(encoding="utf-8")
DART_MEMBERS = (REPO / "mobile" / "skolar_app" / "lib" / "features" / "access" / "members_access_screen.dart").read_text(encoding="utf-8")


def _node(tmp: pathlib.Path, files: dict[str, str], main: str, arg: object) -> object:
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not installed")
    for name, text in files.items():
        (tmp / name).write_text(text, encoding="utf-8")
    run = subprocess.run([node, "--experimental-strip-types", "--no-warnings", str(tmp / main), json.dumps(arg)],
                         capture_output=True, text=True, timeout=60)
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout)


# ---- BUG-019: search the sidebar --------------------------------------------
SEARCH = SIDEBAR[SIDEBAR.index("/* ---- Menu search"):SIDEBAR.index("/* ---- end menu search ---- */")]
ENTRIES = [
    {"href": "/school-setup", "label": "School Setup", "section": "Setup"},
    {"href": "/fees/collect", "label": "Collect Fee", "section": "Fees"},
    {"href": "/fees/structure", "label": "Fee Structure", "section": "Fees"},
    {"href": "/transport/routes", "label": "Routes & Stops", "section": "Transport & Tracking"},
    {"href": "/students/id-print", "label": "ID Card Print", "section": "College"},
    {"href": "/students/id-print", "label": "ID Card Print", "section": "Students"},
    {"href": "/analytics/fees", "label": "Fees & Billing Reports", "section": "Reports"},
    {"href": "/setup/notifications", "label": "Notification Templates", "section": "Setup"},
]


def test_menu_search_finds_pages_by_name_or_section(tmp_path) -> None:
    harness = SEARCH + "\nconst [entries, qs] = JSON.parse(process.argv[2]);\n" \
        "console.log(JSON.stringify(qs.map((q: string) => searchNav(entries, q).map((h: NavHit) => h.href))));\n"
    queries = ["fee", "transport", "routes and", "id card", "  ", "notif temp", "zzz"]
    got = _node(tmp_path, {"search.mts": harness}, "search.mts", [ENTRIES, queries])
    fee, transport, routes, idcard, blank, notif, none = got
    # A name starting with the query comes first, then the rest in menu order.
    assert fee == ["/fees/structure", "/analytics/fees", "/fees/collect"]
    assert transport == ["/transport/routes"]  # by its section
    assert routes == ["/transport/routes"]  # "&" reads as "and"
    assert idcard == ["/students/id-print"]  # one page once, even listed twice
    assert blank == [] and none == []
    assert notif == ["/setup/notifications"]  # every word, anywhere


def test_the_search_covers_the_menu_as_this_user_sees_it() -> None:
    body = SIDEBAR[SIDEBAR.index("const navEntries: NavHit[] = ["):SIDEBAR.index("const hits = searching")]
    # `nav` is NAV after useNavVisible (plan, role, institution); Reports only with reports.view.
    assert "...nav.flatMap(" in body and 'can("reports.view")' in body and "setupItems.map(" in body
    assert "const nav = NAV" in SIDEBAR and ".filter((c) => visible(c.href))" in SIDEBAR


def test_the_search_box_is_keyboard_friendly_and_clears_back_to_the_menu() -> None:
    assert 'aria-label="Search the menu"' in SIDEBAR and 'role="combobox"' in SIDEBAR and 'role="listbox"' in SIDEBAR
    keys = SIDEBAR[SIDEBAR.index("const onSearchKey"):SIDEBAR.index("const activeChildHref")]
    for key in ('"ArrowDown"', '"ArrowUp"', '"Enter"', '"Escape"'):
        assert key in keys
    assert "openHit(hits[pick]!)" in keys and "clearSearch()" in keys
    assert "router.push(hit.href)" in SIDEBAR and 'aria-label="Clear menu search"' in SIDEBAR
    # While searching, the results replace the modules, Reports and Setup; cleared, they are back.
    assert '<div className={cn("space-y-0.5", searching && "hidden")}>' in SIDEBAR
    assert '{can("reports.view") && !rail && !searching && (' in SIDEBAR
    assert '<div className={cn("space-y-1", (rail || searching) && "hidden")}>' in SIDEBAR
    assert "const searching = !rail && navQuery.trim() !== \"\";" in SIDEBAR
    assert "No menu page matches" in SIDEBAR


# ---- BUG-038: A to Z ----------------------------------------------------------
def test_countries_and_states_are_a_to_z() -> None:
    assert '].sort((a, b) => a.localeCompare(b)).concat("Other");' in GENERAL
    assert "export const STATE_OPTIONS: Option[] = [...INDIAN_STATES].sort((a, b) => a.localeCompare(b))" in OPTIONS
    assert "group:" not in OPTIONS[OPTIONS.index("export const STATE_OPTIONS"):OPTIONS.index("export const stateValue")]


def test_the_app_lists_them_a_to_z_too() -> None:
    def items(name: str) -> list[str]:
        block = DART_FORMS[DART_FORMS.index(f"const {name} = ["):]
        return re.findall(r"'([^']+)'", block[:block.index("];")])

    states, countries = items("kIndianStates"), items("kCountries")
    assert len(states) == 36 and states == sorted(states)
    assert countries[-1] == "Other" and countries[:-1] == sorted(countries[:-1])


# ---- BUG-039: a city of another state, typed --------------------------------
def test_a_typed_city_naming_another_state_is_refused(tmp_path) -> None:
    places = PLACES_TS.read_text(encoding="utf-8")
    profile = PROFILE_TS.read_text(encoding="utf-8").replace('from "./india-places";', 'from "./india-places.ts";')
    harness = 'import { profileFieldProblem } from "./school-profile.ts";\n' \
        "const [base, cities] = JSON.parse(process.argv[2]);\n" \
        "console.log(JSON.stringify(cities.map(([state, city]: [string, string]) => profileFieldProblem({ ...base, state, city })?.message ?? null)));\n"
    base = {"schoolName": "Green Valley School", "schoolCode": "GVS01", "board": "CBSE", "address": "12 MG Road",
            "country": "India", "phone": "9876543210", "email": "office@gvs.edu.in", "principalName": "Asha Rao"}
    cases = [["Uttar Pradesh", "Delhi"], ["Uttar Pradesh", "South Delhi"], ["Uttar Pradesh", "Delhi NCR"],
             ["Uttar Pradesh", "Lucknow"], ["Uttar Pradesh", "Sitapur"], ["Delhi", "South Delhi"]]
    got = _node(tmp_path, {"india-places.ts": places, "school-profile.ts": profile, "main.mts": harness}, "main.mts", [base, cases])
    assert got == [
        "Delhi is in Delhi, not Uttar Pradesh.",
        "South Delhi names Delhi, not a town in Uttar Pradesh.",
        "Delhi NCR names Delhi, not a town in Uttar Pradesh.",
        None, None, None,
    ]


# ---- BUG-040: readable template details ------------------------------------
READABLE = TEMPLATES[TEMPLATES.index("/** What is wrong with the placeholders"):TEMPLATES.index("function formatWhen(")]


def test_the_editor_reads_and_writes_readable_details(tmp_path) -> None:
    harness = "type Variable = { name: string; label: string; hint: string };\n" + READABLE + """
const [vars, cases] = JSON.parse(process.argv[2]);
console.log(JSON.stringify({
  readable: cases.readable.map((t: string) => toReadable(t, vars)),
  stored: cases.stored.map((t: string) => toStored(t, vars)),
  problem: cases.problem.map((t: string) => readableProblem(t, vars)),
}));
"""
    vars_ = [{"name": "student_name", "label": "Student name", "hint": ""},
             {"name": "amount_due", "label": "Amount due", "hint": ""},
             {"name": "school_name", "label": "School name", "hint": ""}]
    cases = {
        "readable": ["{amount_due} is due for {student_name}. – {school_name}", "Hi {class}"],
        "stored": ["[Amount due] is due for [student name]. – [School  Name]", "[student_name] ok", "Room [B]"],
        "problem": ["Dear [Student name], pay [Amount due].", "Dear [Class]", "Ple[School name]ase pay", "Dear [Student name", "Hi {class}"],
    }
    got = _node(tmp_path, {"t.mts": harness}, "t.mts", [vars_, cases])
    assert got["readable"] == ["[Amount due] is due for [Student name]. – [School name]", "Hi {class}"]
    assert got["stored"] == ["{amount_due} is due for {student_name}. – {school_name}", "{student_name} ok", "Room [B]"]
    ok, unknown, glued, unpaired, braces = got["problem"]
    assert ok is None
    assert unknown.startswith("[Class] is not a detail this message fills in") and "[Student name], [Amount due], [School name]" in unknown
    assert glued.startswith("e[School name]: ") and "{" not in glued
    assert "left unpaired" in unpaired
    assert braces.startswith("{class} is not filled in") and "Use only: [Student name], [Amount due], [School name]." in braces


def test_the_page_shows_labels_and_saves_the_stored_form() -> None:
    modal = TEMPLATES[TEMPLATES.index("function EditTemplateModal("):]
    assert "useState(() => toReadable(row ? row.subject : event.suggestedSubject, vars))" in modal
    assert "const s = toStored(subject.trim(), vars);" in modal and "const m = toStored(message.trim(), vars);" in modal
    assert "const token = `[${v.label}]`;" in modal and "{v.label}</button>" in modal
    assert "How it reads (sample values)" in modal
    assert "font-mono" not in TEMPLATES and "{`{${v.name}}`}" not in TEMPLATES
    assert "return why ? toReadable(why, ev.variables) : null;" in TEMPLATES
    labels = re.findall(r'\{ name: "([a-z_]+)", label: "([^"]+)", hint:', TEMPLATES)
    names = re.findall(r'\{ name: "([a-z_]+)",', TEMPLATES[TEMPLATES.index("const EVENTS"):TEMPLATES.index("type StoredRow")])
    assert len(labels) == len(names) and all(lbl[:1].isupper() and "_" not in lbl for _, lbl in labels)


# ---- BUG-041: Edit Member's role --------------------------------------------
def test_edit_member_sends_the_role_only_when_it_changed() -> None:
    save = MEMBERS[MEMBERS.index("async function saveEdit("):MEMBERS.index("async function deleteMember(")]
    assert "...(role !== editing.role ? { role } : {})," in save
    assert "body: { status?: string; role?: string; department?: string; designation?: string }," in ENDPOINTS
    assert "role: v['role'] == m.role ? null : v['role']" in DART_MEMBERS
