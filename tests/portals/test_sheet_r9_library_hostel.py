"""Bug sheet round 9 (Principal Portal), Library and Hostel; Student BUG-009.

BUG-127: Issue Book (the dashboard form and Issue (Scan)) picks the student by Class -> Student.
BUG-128: Import Books takes a .csv / .xlsx file (the paste box stays).
BUG-129: a room type has a number of rooms and AC / Non-AC.
BUG-130: a warden's mobile number is required, 10 digits (PhoneInput / isIndianPhone).
BUG-131: giving a bed lists the students of a chosen class.
BUG-132: giving a bed picks the session; From starts in it and cannot leave it.
BUG-133: the monthly fee is the room charge + the mess charge, shown added up.
Student BUG-009 (My Courses called Subjects) was already done: test_sheet_student_009_*.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
LIB = APP / "library"
SETUP = APP / "setup" / "hostel" / "page.tsx"
ROOMS = APP / "hostel" / "rooms" / "page.tsx"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def _allocate() -> str:
    src = _r(ROOMS)
    return src[src.index("function Allocate("):src.index("function ResidentPanel(")]


def test_127_issue_book_form_has_class_then_student() -> None:
    src = _r(LIB / "page.tsx")
    assert '{ name: "class", label: "Class", type: "select", full: true,' in src
    assert 'options: [ALL_CLASSES, ...classLabels] },' in src
    assert 'resetOn: "class", options: (v) => studentsInClass(v.class).map(studentLabel) },' in src
    assert "const student = studentsInClass(v.class).find((st) => studentLabel(st) === (v.member ?? \"\"));" in src


def test_127_scan_page_can_pick_by_class() -> None:
    src = _r(LIB / "issue" / "page.tsx")
    assert 'data-testid="issue-pick-class"' in src and 'data-testid="issue-pick-student"' in src
    assert "students.filter((s) => placeOf.get(s.id)?.classId === pickClass)" in src
    assert "onChange={(e) => pickStudent(e.target.value)}" in src


def test_128_import_books_takes_a_file() -> None:
    page = _r(LIB / "page.tsx")
    assert '<ImportBooksModal onClose={() => setModal(null)} onImport={importBooks} />' in page
    assert "async function importBooks(lines: BookRow[])" in page
    mod = _r(LIB / "import-books.tsx")
    assert 'type="file"' in mod and 'accept=".csv,.xlsx,' in mod
    assert 'import { parseCsv, readSheet } from "@principal/lib/sheet";' in mod
    assert "booksFromRows(await readSheet(f))" in mod
    # The paste box is still there when no file is chosen.
    assert "{!file && (" in mod and "<textarea" in mod
    assert 'downloadCsv("library-books-template", [...BOOK_COLUMNS], [])' in mod


def test_129_room_type_has_rooms_and_ac() -> None:
    src = _r(SETUP)
    assert 'rooms?: number; ac?: "AC" | "Non-AC";' in src
    assert '<Field label="Number of Rooms" req>' in src
    assert '<Field label="AC / Non-AC" req>' in src
    assert "rooms: n, ac, status:" in src
    assert "<th className={th}>AC / Non-AC</th><th className={th}>Rooms</th>" in src


def test_130_warden_mobile_is_required_and_ten_digits() -> None:
    src = _r(SETUP)
    warden = src[src.index("function WardenModal("):]
    assert 'import { PhoneInput, isIndianPhone, sanitizePhone } from "@principal/components/forms";' in src
    assert '<Field label="Mobile Number" req><PhoneInput' in warden
    assert 'if (!phone) return setError("Mobile number is required.");' in warden
    assert "if (!isIndianPhone(phone))" in warden
    assert 'phone.trim() || "—"' not in warden


def test_131_give_a_bed_lists_a_class_students() -> None:
    a = _allocate()
    assert 'data-testid="alloc-class"' in a and 'data-testid="alloc-student"' in a
    assert "api.studentsInSections(sectionIds)" in a
    # No one who already has a bed, or whom the room's Boys / Girls rule refuses.
    assert ".filter((st) => st.status === \"active\" && !housed.has(st.id) && fits(st))" in a
    assert "<StudentPicker value={student} onChange={setStudent} />" in a
    assert "housed={housed}" in _r(ROOMS)


def test_132_give_a_bed_is_for_a_session() -> None:
    a = _allocate()
    assert 'data-testid="alloc-session"' in a
    assert "years.find((y) => y.is_current)?.id" in a
    assert "min={year?.start_date ?? undefined} max={year?.end_date ?? undefined}" in a
    assert "disabled={save.isPending || !student || !!fromProblem}" in a


def test_133_monthly_fee_is_room_plus_mess() -> None:
    a = _allocate()
    assert "const total = (Number(roomAmt) || 0) + (Number(messAmt) || 0);" in a
    assert "monthly_fee: total" in a
    assert '<Field label="Room charge (₹)"' in a and '<Field label="Mess charge (₹)"' in a
    assert 'data-testid="alloc-total"' in a
    # The meal plan is one of Setup's, not free text.
    assert 'data-testid="alloc-meal"' in a and '<option value="">No mess</option>' in a
