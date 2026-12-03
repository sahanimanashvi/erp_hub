"""Principal bug sheet, round 6 (re-tested Fail rows): admission, academics, exams.

BUG-001  The wheel did not scroll the page, and a dropdown sent it to the bottom.
         The shell now: blurs a focused number box on the wheel (Chrome changed
         the number instead of scrolling); keeps dialogs, option lists and menus'
         scrolling to themselves (overscroll-behavior), so the page behind does
         not run to its bottom; SearchSelect focuses without scrolling and opens
         upwards near the bottom of the screen.
BUG-004  One class teacher per section. A co-class teacher sits beside the class
         teacher (sections.assistant_teacher_id, no migration), on Classes &
         Subjects' Sections panel and Add Class's section editor, and the teacher
         portal treats them as a class teacher of the section.
BUG-005  Add Student (Search Student) and Upload Student were not linked. The
         sheet's columns are the form's fields, the sample is a real .xlsx, rows
         get the form's lists and rules, the same profile keys and guardian
         records; each page links to the other.
BUG-007  "Primary Sources" -> "Enquiry Sources" everywhere it shows.
BUG-010  Campaign naming: menu, heading and form all say Admission Campaigns /
         New Campaign.
TEST 2 BUG-044  Exam dates inside the exam's session, in Manage Exam, Schedule
         Exam and the datesheet (the API test is backend/erp-service/tests/
         test_sheet_r6_044_exam_dates_in_session.py).
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
PORTAL = WEB / "portals" / "principal"
STAFF = WEB / "portals" / "staff"


def _read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


SIDEBAR = _read(PORTAL / "components" / "shell" / "Sidebar.tsx")


# ---- BUG-001 ----------------------------------------------------------------

def test_sheet_r6_001_the_shell_mounts_the_wheel_guard() -> None:
    layout = _read(APP / "layout.tsx")
    assert 'import { WheelGuard } from "@principal/components/shell/WheelGuard";' in layout
    assert "<WheelGuard />" in layout
    guard = _read(PORTAL / "components" / "shell" / "WheelGuard.tsx")
    assert 'el instanceof HTMLInputElement && el.type === "number" && el === document.activeElement) el.blur();' in guard
    assert '{ capture: true, passive: true }' in guard


def test_sheet_r6_001_dialogs_lists_and_menus_keep_their_scroll() -> None:
    css = _read(WEB / "app" / "(principal)" / "globals.css")
    assert re.search(r':where\(\[role="dialog"\], \[role="dialog"\] \*, \[role="listbox"\], \[role="menu"\]\) \{\s*overscroll-behavior: contain;', css)


def test_sheet_r6_001_search_select_never_moves_the_page() -> None:
    ss = _read(PORTAL / "components" / "SearchSelect.tsx")
    assert "inputRef.current?.focus()" not in ss
    assert ss.count("inputRef.current?.focus({ preventScroll: true })") == 2
    assert 'role="listbox" className="max-h-60 overflow-y-auto overscroll-contain py-1"' in ss
    assert "setUpward(!!r && window.innerHeight - r.bottom < PANEL_H && r.top > window.innerHeight - r.bottom);" in ss
    assert '${upward ? "bottom-full mb-1.5" : "mt-1.5"}' in ss


# ---- BUG-004 ----------------------------------------------------------------

def test_sheet_r6_004_sections_panel_takes_a_co_class_teacher() -> None:
    page = _read(APP / "academics" / "page.tsx")
    assert '<th className="py-2 pr-3 font-medium">Co-class Teacher</th>' in page
    assert "aria-label={`Co-class teacher for section ${sec.name}`}" in page
    # Never the class teacher a second time, and only once there is one.
    assert "staff.filter((s) => s.id !== teacherId)" in page and "disabled={!teacherId}" in page
    assert "assistant_teacher_id: (teacherId && coTeacherId) || null" in page
    assert "api.updateSection(id, { class_teacher_id, assistant_teacher_id })" in page
    # The class list names both.
    assert "${co ? ` & ${co}` : \"\"}" in page


def test_sheet_r6_004_add_class_section_editor_takes_it_too() -> None:
    page = _read(APP / "academics" / "class" / "page.tsx")
    assert "class_teacher_id: editTeacher || null, assistant_teacher_id: (editTeacher && editCoTeacher) || null" in page
    assert "teachers.filter((t) => t.id !== editTeacher)" in page
    assert "setEditCoTeacher(sec.assistant_teacher_id ?? \"\")" in page


def test_sheet_r6_004_api_types_and_teacher_portal() -> None:
    types = _read(ERP / "packages" / "shared-api" / "src" / "types.ts")
    assert "assistant_teacher_id?: string | null;" in types
    endpoints = _read(ERP / "packages" / "shared-api" / "src" / "endpoints.ts")
    assert "class_teacher_id?: string | null; assistant_teacher_id?: string | null }) =>" in endpoints
    mine = _read(STAFF / "lib" / "my-classes.ts")
    assert mine.count("s.class_teacher_id === teacherId || s.assistant_teacher_id === teacherId") == 2
    att = _read(WEB / "app" / "(staff)" / "staff" / "(app)" / "attendance" / "page.tsx")
    assert "s.class_teacher_id === teacherId || s.assistant_teacher_id === teacherId" in att


# ---- BUG-005 ----------------------------------------------------------------

SHEET = _read(PORTAL / "lib" / "student-sheet.ts")
UPLOAD = _read(APP / "students" / "upload" / "page.tsx")
STUDENTS = _read(APP / "students" / "page.tsx")


def _form_labels() -> list[str]:
    """Every <Fld label="..."> on the Add Student form, in order."""
    start = STUDENTS.index("function AddStudentModal(")
    end = STUDENTS.find("\nfunction ", start + 10)
    form = STUDENTS[start:] if end == -1 else STUDENTS[start:end]
    return re.findall(r'<Fld label="([^"]+)"', form)


def _sheet_headers() -> list[str]:
    return re.findall(r'header: "([^"]+)"', SHEET)


def test_sheet_r6_005_every_form_field_is_a_sheet_column() -> None:
    labels = _form_labels()
    headers = _sheet_headers()
    # Session, Class and Section are picked on the page for the whole sheet; the
    # login password is the form's own business.
    picked_on_the_page = {"Session", "Class", "Section", "Password"}
    missing = [l for l in labels if l not in picked_on_the_page and l not in headers]
    assert not missing, f"Add Student fields with no column on Upload Student: {missing}"
    # In the form's order.
    in_form = [l for l in labels if l in headers]
    assert in_form == [h for h in headers if h in in_form]


def test_sheet_r6_005_the_sheet_writes_what_the_form_writes() -> None:
    form_payload = STUDENTS[STUDENTS.index("function toStudentPayload("):STUDENTS.index("function changedStudentPayload(")]
    form_keys = set(re.findall(r"\b([a-zA-Z]+): f\.", form_payload)) | {"contact", "phone", "parent"}
    sheet_payload = SHEET[SHEET.index("export function sheetRowToStudent("):]
    for key in form_keys - {"photoUrl"}:
        assert re.search(rf"\b{key}[:,]", sheet_payload), f"profile key {key} is not written by the sheet"


def test_sheet_r6_005_one_set_of_choice_lists() -> None:
    assert 'import { ADMISSION_TYPES, BLOOD_GROUPS, CATEGORIES, RELIGIONS } from "@principal/lib/student-sheet";' in STUDENTS
    assert "const RELIGIONS = [" not in STUDENTS
    assert '{["", ...BLOOD_GROUPS].map((b) =>' in STUDENTS
    assert "{CATEGORIES.map((c) =>" in STUDENTS and "{ADMISSION_TYPES.map((t) =>" in STUDENTS


def test_sheet_r6_005_upload_uses_the_sheet_and_gives_guardians() -> None:
    assert "const COLUMNS = STUDENT_SHEET_COLUMNS.map((c) => c.header);" in UPLOAD
    assert "const sheet = readStudentSheet(rows);" in UPLOAD
    assert "sheetRowToStudent(fields, { sectionId, yearId, session, className: klass, feePlan })" in UPLOAD
    assert "await syncGuardians(st.id, parentsFrom(fields))" in UPLOAD
    assert 'downloadXlsx("students-sample.xlsx", sampleSheet(), "Students")' in UPLOAD
    assert "downloadCsv(" not in UPLOAD
    # The old seven columns still read, for a file a school saved before.
    assert 'const LEGACY_ORDER: (keyof StudentSheetFields)[] = ["fullName", "contact", "email", "gender", "dob", "rollNo", "admissionNo"];' in SHEET


def test_sheet_r6_005_rows_get_the_form_rules() -> None:
    reader = SHEET[SHEET.index("export function readStudentSheet("):SHEET.index("export function sheetRowToStudent(")]
    for rule in ("Full Name is required", "is in the future", "must be Male, Female or Other",
                 "is not a valid 10-digit mobile number", "is not an e-mail address", "is repeated (also on row"):
        assert rule in reader
    assert '["bloodGroup", "Blood Group", BLOOD_GROUPS, ""]' in reader
    assert '["category", "Category", CATEGORIES, "General"]' in reader


def test_sheet_r6_005_the_two_pages_link_to_each_other() -> None:
    assert '<Link href="/students?add=1"' in UPLOAD and "Add one student with the form" in UPLOAD
    assert '<Link href="/migration" data-testid="add-upload-link"' in STUDENTS
    assert 'new URLSearchParams(window.location.search).get("add") === "1") setModal("add");' in STUDENTS


# ---- BUG-007 ----------------------------------------------------------------

def test_sheet_r6_007_enquiry_sources_everywhere() -> None:
    assert '{ href: "/admissions/source", label: "Enquiry Sources", stage: "Set up" },' in SIDEBAR
    source = _read(APP / "admissions" / "source" / "page.tsx")
    assert 'title="Enquiry Sources"' in source and 'addLabel="Add Enquiry Source"' in source
    setup = _read(APP / "setup" / "admission" / "page.tsx")
    assert "Managed under Admissions → Enquiry Sources." in setup
    left = [
        str(p.relative_to(WEB)) for root in (APP, PORTAL) for p in root.rglob("*.tsx")
        if re.search(r"Primary Sources?\b", _read(p))
    ] + [str(p.relative_to(WEB)) for p in PORTAL.rglob("*.ts") if re.search(r"Primary Sources?\b", _read(p))]
    assert not left, left
    app_nav = _read(ERP.parent / "mobile" / "skolar_app" / "lib" / "core" / "modules.dart")
    assert "ModuleEntry('/admissions/source', 'Enquiry Sources'" in app_nav


# ---- BUG-010 ----------------------------------------------------------------

def test_sheet_r6_010_campaign_names_match() -> None:
    assert '{ href: "/admissions/campaigns", label: "Admission Campaigns", stage: "Set up" },' in SIDEBAR
    page = _read(APP / "admissions" / "campaigns" / "page.tsx")
    assert 'title="Admission Campaigns"' in page
    assert "<Plus className=\"h-4 w-4\" /> New Campaign" in page
    assert '{draft.id ? "Edit Campaign" : "New Campaign"}' in page
    assert 'aria-label={draft.id ? "Edit Campaign" : "New Campaign"}' in page
    reg = _read(ERP.parent / "mobile" / "skolar_app" / "lib" / "core" / "registry" / "admissions_records_registry.dart")
    assert "ModuleEntry('/admissions/campaigns', 'Admission Campaigns'" in reg


# ---- TEST 2 BUG-044 (third half: dates inside the session) ---------------------

def test_sheet_r6_044_the_shared_rule() -> None:
    lib = _read(PORTAL / "lib" / "exam-session.ts")
    assert "is after the ${session.name} session ends" in lib and "is before the ${session.name} session starts" in lib


def test_sheet_r6_044_manage_exam_bounds_start_and_end() -> None:
    page = _read(APP / "exam-management" / "manage-exam" / "page.tsx")
    assert 'max={session?.end_date ?? undefined}' in page
    assert 'min={laterOf(new Date().toLocaleDateString("en-CA"), session?.start_date)}' in page
    assert "const outside = sessionDateProblem(modalSession," in page
    assert "session={modalSession}" in page
    assert "yearId: e.academic_year_id ?? null" in page


def test_sheet_r6_044_datesheet_and_schedule_exam_bound_their_dates() -> None:
    page = _read(APP / "exam-management" / "manage-schedule" / "page.tsx")
    assert "max={session?.end_date ?? undefined}" in page
    assert "const outside = moved ? sessionDateProblem(session, [[name, r.paper_date]]) : null;" in page
    assert '{ name: "start_date", label: "Start Date", type: "date", min: startMin, max: selYear?.end_date ?? undefined' in page
    assert '{ name: "end_date", label: "End Date", type: "date", min: (v) => v.start_date || startMin, max: selYear?.end_date ?? undefined' in page


# ---- TEST 2 BUG-018 ------------------------------------------------------------
# Classes & Subjects (the tester's screen) already sorts by compareClasses on main
# (#1088; tests/portals/test_sheet_r3_misc.py). The student pages this round touches
# re-sorted the server's order by the stored level, so a "Class 13" kept at level 9
# still sat between Class 9 and Class 10 in their class pickers.

def test_sheet_r6_018_student_pages_keep_class_order() -> None:
    for page in (STUDENTS, UPLOAD):
        assert 'import { compareClasses } from "@principal/lib/class-order";' in page
        assert "a.level - b.level" not in page
    assert STUDENTS.count(".sort(compareClasses)") == 2


# ---- Run the two new libraries under node ---------------------------------------
import json  # noqa: E402
import shutil  # noqa: E402
import subprocess  # noqa: E402

import pytest  # noqa: E402

FORMS = _read(PORTAL / "components" / "forms.tsx")


def _helper(name: str) -> str:
    """One exported one-liner/function from forms.tsx, as plain TS."""
    start = FORMS.index(f"export const {name}") if f"export const {name}" in FORMS else FORMS.index(f"export function {name}")
    end = FORMS.index("\nexport ", start + 1)
    return FORMS[start:end]


def _run(tmp: pathlib.Path, main: str, files: dict[str, str]) -> object:
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not installed")
    for n, text in files.items():
        (tmp / n).write_text(text, encoding="utf-8")
    run = subprocess.run([node, "--experimental-strip-types", "--no-warnings", str(tmp / main)],
                         capture_output=True, text=True, timeout=60)
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout)


def test_sheet_r6_005_the_sheet_reads_the_form_fields(tmp_path: pathlib.Path) -> None:
    stub = "\n".join(_helper(n) for n in ("INDIAN_PHONE_RE", "isIndianPhone", "isEmailish", "today", "sanitizePhone"))
    sheet = SHEET.replace('import { isEmailish, isIndianPhone, sanitizePhone, today } from "@principal/components/forms";', 'import { isEmailish, isIndianPhone, sanitizePhone, today } from "./forms.ts";')
    sheet = sheet.replace('import { stateValue } from "@principal/lib/admission-options";', "const stateValue = (s: string) => s;")
    main = """
import { readStudentSheet, sampleSheet, sheetRowToStudent } from "./student-sheet.ts";
const [head, example] = sampleSheet();
const rows = [head,
  example,
  ["Saanvi Gupta", "", "f", "o+", "obc", "", "hindu", "", "", "", "", "", "", "", "+91 98765 11111", "", "", "", "", "", "", "", "Anita Gupta", "98765 22222", "", ""],
  ["", "2099-01-01", "X", "Z+", "", "", "", "", "", "", "", "", "", "bad", "12345", "", "", "", "", "", "", "", "", "", "", ""],
];
const read = readStudentSheet(rows);
const legacy = readStudentSheet([["Old Kid", "9876543210", "", "Male", "2015-01-02", "4", ""]]);
console.log(JSON.stringify({
  head, read, legacy,
  student: sheetRowToStudent(read.rows[1].fields, { sectionId: "s", yearId: "y", session: "2026-2027", className: "Class 5", feePlan: "REGULAR" }),
}));
"""
    out = _run(tmp_path, "main.ts", {"forms.ts": stub, "student-sheet.ts": sheet, "main.ts": main})
    assert out["head"][:3] == ["Full Name", "Date of Birth", "Gender"] and "Father's Name" in out["head"]
    assert [r["rowNo"] for r in out["read"]["rows"]] == [2, 3]
    saanvi = out["read"]["rows"][1]["fields"]
    # The form's lists and defaults, whatever case the sheet used.
    assert (saanvi["gender"], saanvi["bloodGroup"], saanvi["category"], saanvi["religion"]) == ("female", "O+", "OBC", "Hindu")
    assert (saanvi["admissionType"], saanvi["nationality"], saanvi["contact"], saanvi["motherContact"]) == ("New", "Indian", "9876511111", "9876522222")
    [problem] = out["read"]["problems"]
    for bit in ("Row 4:", "Full Name is required", "is in the future", "must be Male, Female or Other",
                "Blood Group \"Z+\" must be one of", "Email \"bad\" is not an e-mail address", "Contact No. \"12345\""):
        assert bit in problem
    # An older seven-column file still reads.
    assert out["legacy"]["headerless"] and out["legacy"]["rows"][0]["fields"]["fullName"] == "Old Kid"
    prof = out["student"]["profile"]
    assert prof["motherName"] == "Anita Gupta" and prof["contact"] == prof["phone"] == "9876511111" and prof["category"] == "OBC"
    assert out["student"]["gender"] == "female" and out["student"]["admission_no"] is None


def test_sheet_r6_044_session_rule_runs(tmp_path: pathlib.Path) -> None:
    main = """
import { laterOf, sessionDateProblem } from "./exam-session.ts";
const y = { name: "2026-2027", start_date: "2026-04-01", end_date: "2027-03-31" };
console.log(JSON.stringify({
  after: sessionDateProblem(y, [["Maths", "2027-04-02"]]),
  before: sessionDateProblem(y, [["Start date", "2026-03-31"]]),
  inside: sessionDateProblem(y, [["Start date", "2026-04-01"], ["End date", "2027-03-31"], ["Art", null]]),
  none: sessionDateProblem(null, [["Maths", "2030-01-01"]]),
  later: [laterOf("2026-11-24", "2026-04-01"), laterOf(null, "2026-04-01"), laterOf("2026-11-24", null)],
}));
"""
    out = _run(tmp_path, "main.ts", {"exam-session.ts": _read(PORTAL / "lib" / "exam-session.ts"), "main.ts": main})
    assert out["after"].startswith("Maths: 02 Apr 2027 is after the 2026-2027 session ends (31 Mar 2027)")
    assert "before the 2026-2027 session starts (01 Apr 2026)" in out["before"]
    assert out["inside"] is None and out["none"] is None
    assert out["later"] == ["2026-11-24", "2026-04-01", "2026-11-24"]
