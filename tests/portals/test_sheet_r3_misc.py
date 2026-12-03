"""Principal bug sheet, TEST 2 round 3: Academics, payroll, attendance, certificates, ID cards.

BUG-018  Classes & Subjects: a class renamed to "Class 13" sat between Class 9 and
         Class 10. Every class list sorts by the shared compareClasses: the
         name's number first, the stored level only for a name without one.
BUG-020  Assign Salary Structure (Payroll Details > "Assign salary to many"): one
         employee plus "also" boxes ticked one by one, with no Select all. Now one
         list with search, designation filter, Select all over what is shown,
         Clear all, a count, and a title that says the form is for many.
BUG-021  Attendance Overview: six buttons wrapped in a ragged cluster beside the
         tiles. Now one toolbar above them, every button one height.
BUG-022  Attendance Certificate: a chosen student's working days and days present
         were typed. Now they come from the register for a period (read-only);
         typing them is an explicit by-hand mode that hides the period.
BUG-023  ID Card Print: six fixed template columns were narrower than the 165px
         card, which spilled out of its tile; the print sheet was 1024px wide and
         its scroll box cut cards off.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
LIB = WEB / "portals" / "principal" / "lib"


def _read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


# ---- BUG-018 ----------------------------------------------------------------

ORDER = _read(LIB / "class-order.ts")


def test_the_shared_sort_reads_the_grade_from_the_name() -> None:
    assert 'const PRE_PRIMARY = ["nursery", "lkg", "ukg"];' in ORDER
    assert "const m = c.name.match(/\\d{1,9}/);" in ORDER
    assert "return m ? Number(m[0]) : c.level ?? 0;" in ORDER
    assert "classGrade(a) - classGrade(b) || pre(a) - pre(b) || (a.level ?? 0) - (b.level ?? 0) || natural(a.name, b.name)" in ORDER


def test_every_class_list_on_the_way_uses_it() -> None:
    academics = _read(APP / "academics" / "page.tsx")
    assert ".sort(compareClasses);" in academics
    assert "a.level - b.level" not in academics
    assert "options: [...classes].sort(compareClasses).map((c) => c.name) }" in academics
    assert "[...(classesQ.data?.items ?? [])].sort(compareClasses)" in _read(LIB / "filters.ts")
    assert "[...(q.data?.items ?? [])].sort(compareClasses)" in _read(LIB / "academics.ts")
    form = _read(WEB / "portals" / "principal" / "components" / "CertificateForm.tsx")
    assert ".sort(compareClasses),  // Principal BUG-018" in form


# ---- BUG-020 ----------------------------------------------------------------

ASSIGN = _read(APP / "employee-salary" / "assign-structure" / "page.tsx")


def test_the_form_says_it_is_for_many() -> None:
    assert "Assign Salary Structure to Employees" in ASSIGN
    assert "Tick one or many employees" in ASSIGN
    assert "{ids.length} of {active.length} selected" in ASSIGN
    assert '`Assign to ${ids.length} employees`' in ASSIGN
    # The single "Select Employee" box and the "also" list are gone.
    assert "Select Employee" not in ASSIGN and "alsoIds" not in ASSIGN


def test_select_all_works_on_what_the_search_and_designation_show() -> None:
    assert 'aria-label="Select all employees shown"' in ASSIGN
    assert "onChange={(e) => pickAllShown(e.target.checked)}" in ASSIGN
    assert "const shownIds = new Set(shown.map((s) => s.id));" in ASSIGN
    assert "(!pickDesignation || (s.designation ?? \"\").trim() === pickDesignation)" in ASSIGN
    assert "Clear all" in ASSIGN


def test_every_ticked_employee_is_saved_and_amounts_are_unchanged() -> None:
    assert "saveMut.mutate(ids.map((id) => ({ id, profile: merged(id) })));" in ASSIGN
    assert 'if (!ids.length) return notify("Please select at least one employee");' in ASSIGN
    # How a salary is worked out is untouched.
    assert "basicSalary: basicN, // number" in ASSIGN
    assert "allowances: hraN + daN + otherN," in ASSIGN


def test_edit_opens_one_employee_with_their_structure() -> None:
    assert "onClick={() => editEmployee(r.id)}" in ASSIGN
    assert "setIds([id]);\n    fillFrom(id);" in ASSIGN


# ---- BUG-021 ----------------------------------------------------------------

ATT = _read(APP / "attendance" / "page.tsx")


def test_the_toolbar_sits_above_the_tiles_in_one_style() -> None:
    bar = ATT[ATT.index('data-testid="attendance-toolbar"'):ATT.index("<StatsBar>")]
    assert "actions={" not in ATT[ATT.index("<StatsBar"):ATT.index("</StatsBar>")]
    for label in ("Mark Attendance", "Parent Alert Rules", "Monthly Report", "All Classes Report", "Download a Date Range", "Export Register"):
        assert label in bar, label
    assert bar.count("className={toolBtnOutline}") == 5
    assert 'const toolBtn =\n  "inline-flex min-h-10 items-center' in ATT
    assert 'className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center' in bar


def test_the_filters_line_up() -> None:
    assert '<Card className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap">' in ATT
    assert "&nbsp;" not in ATT
    assert ">Search</label>" in ATT


# ---- BUG-022 ----------------------------------------------------------------

FORM = _read(WEB / "portals" / "principal" / "components" / "CertificateForm.tsx")
CERT = _read(APP / "certificate" / "attendance" / "page.tsx")


def test_the_attendance_certificate_counts_over_a_period() -> None:
    assert 'register: "start"' in CERT and 'register: "end"' in CERT
    assert 'register: "workingDays"' in CERT and 'register: "present"' in CERT
    assert 'notBefore: "periodFrom"' in CERT


def test_a_chosen_students_counts_are_read_from_the_register_not_typed() -> None:
    assert "api.studentAttendanceTotals(pickedId, periodFrom, periodTo)" in FORM
    assert "const readOnlyCount = (f: CField) => fromRegister && (f.register === \"workingDays\" || f.register === \"present\");" in FORM
    assert "readOnly tabIndex={-1} aria-readonly data-from-register" in FORM
    # Not required to be typed, and sent as a period the API counts again.
    assert "!readOnlyCount(f) && !(values[f.key] ?? \"\").trim()" in FORM
    assert "if (fromRegister) return { present, total, start: periodFrom, end: periodTo };" in FORM


def test_by_hand_is_a_separate_choice_without_the_period() -> None:
    assert "Enter the counts by hand instead" in FORM
    assert '!(usesRegister && byHand && (f.register === "start" || f.register === "end"))' in FORM


def test_the_api_client_sends_the_period() -> None:
    ep = _read(ERP / "packages" / "shared-api" / "src" / "endpoints.ts")
    assert "studentAttendanceTotals: (studentId: string, start: string, end: string) =>" in ep
    assert "/api/erp/attendance/student-totals?student_id=" in ep
    assert "attendance?: { present?: number; total?: number; percentage?: string; start?: string; end?: string };" in ep


# ---- BUG-023 ----------------------------------------------------------------

def test_template_tiles_are_never_narrower_than_the_card() -> None:
    for who in ("students", "staff"):
        page = _read(APP / who / "id-print" / "page.tsx")
        assert 'className="grid grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] gap-3"' in page, who
        assert "lg:grid-cols-6" not in page, who
        # Portrait 165px, landscape 168px (round 9, BUG-03): both inside the 11.5rem (184px) column.
        assert 'className="mx-auto max-w-full overflow-hidden" style={horizontal ? { width: 168, height: 107 } : { width: 165, height: 261 }}' in page, who


def test_the_print_sheet_fits_the_page() -> None:
    card = _read(ERP / "packages" / "shared-ui" / "src" / "id-card.tsx")
    assert ".id-print-scroll { overflow: visible !important; height: auto !important; }" in card
    assert ".id-print-sheet { max-width: none !important;" in card
    assert 'className="id-print-sheet mx-auto flex max-w-5xl flex-wrap justify-center gap-5"' in card
    assert 'className="id-print-toolbar flex flex-wrap items-center' in card
