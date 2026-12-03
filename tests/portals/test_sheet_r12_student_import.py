"""Bug sheet round 12 (Principal Portal TEST 1), BUG-005: Search Student's Add
Student form and the student import sheet carry the same information.

Retested on 30 Nov: "looks incomplete as the data is not matching in the upload
section". Search Student's Import Students opens Bulk Import, whose template
now has the Add Student form's fields under the form's own labels (Search
Student's dialog, plus what Start Admission adds), one Full Name column as on
the form, each old header still read, and the school's Aadhaar setting making
the three Aadhaar columns required as on the form. The old Upload Student page,
which an old link still reaches, points to Import Students.
There is no JS test runner in this frontend, so these read the source.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
APP = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)"
PAGE = (APP / "migration" / "page.tsx").read_text(encoding="utf-8")
DIALOG = (APP / "students" / "page.tsx").read_text(encoding="utf-8")  # Search Student > Add Student
START = (APP / "admissions" / "start" / "page.tsx").read_text(encoding="utf-8")  # Start Admission
UPLOAD = (APP / "students" / "upload" / "page.tsx").read_text(encoding="utf-8")
SCHEMAS = (ERP / "backend" / "erp-service" / "app" / "schemas.py").read_text(encoding="utf-8")


def _fields() -> list[dict]:
    block = PAGE[PAGE.index("const TARGET_FIELDS"):PAGE.index("const ONE_OF")]
    out = []
    for line in re.findall(r"\{ key: \"[a-z_]+\".*\},", block):
        out.append({
            "key": re.search(r'key: "([a-z_]+)"', line).group(1),
            "label": re.search(r'label: "([^"]+)"', line).group(1),
            "required": "required: true" in line,
            "oneOf": (m.group(1) if (m := re.search(r'oneOf: "([a-z]+)"', line)) else None),
            "aadhaar": "aadhaar: true" in line,
            "aliases": re.findall(r'"([^"]+)"', line.split("aliases: [", 1)[1]),
        })
    return out


FIELDS = _fields()
BY_KEY = {f["key"]: f for f in FIELDS}


def _norm(s: str) -> str:
    """As the page's normHeader: case, spaces, punctuation and a trailing * do not count."""
    return re.sub(r"[^a-z0-9]+", "", s.lower())


def _guess(header: str) -> str:
    """As the page's guessField: the first field whose label, key or alias matches."""
    h = _norm(header)
    return next((f["key"] for f in FIELDS if h and h in {_norm(a) for a in [f["label"], f["key"], *f["aliases"]]}), "")


# The form's label for each column, and which form shows it.
DIALOG_LABELS = {
    "name": "Full Name", "date_of_birth": "Date of Birth", "gender": "Gender", "blood_group": "Blood Group",
    "category": "Category", "nationality": "Nationality", "religion": "Religion", "aadhaar": "Aadhaar / ID No.",
    "session": "Session", "class_name": "Class", "section_name": "Section", "admission_no": "Admission No.",
    "roll_no": "Roll No.", "orig_admission_date": "Admission Date", "admission_type": "Admission Type",
    "previous_school": "Previous School", "email": "Email", "phone": "Contact No.", "address": "Residential Address",
    "state": "State", "city": "City", "pincode": "Pincode", "father_name": "Father's Name",
    "father_phone": "Father's Contact", "father_occupation": "Father's Occupation", "mother_name": "Mother's Name",
    "mother_phone": "Mother's Contact",
    "guardian_name": "Guardian (if different)", "father_aadhaar": "Father's Aadhaar", "mother_aadhaar": "Mother's Aadhaar",
}
START_LABELS = {
    "height": "Height (In Feet)", "weight": "Weight (In Kg)", "pen": "Student P.E.N", "apaar": "Student APAAR No",
    "smart_card": "Smart Card Number", "remarks": "Remarks", "reg_no": "Registration No", "fee_plan": "Fee Plan",
    "prev_course": "Course / Class Name", "prev_passing_year": "Passing Year", "prev_marks": "Total Marks / Grade",
    "prev_institution": "College / School Name", "permanent_address": "Permanent Address",
    "hostel_required": "Hostel Required", "hostel_name": "Hostel Name", "hostel_room": "Hostel Room No",
    "transport_required": "Transport Required", "transport_route": "Transport Route Name", "bus_no": "Bus No",
    "guardian_phone": "Guardian Phone", "guardian_email": "Guardian Email",
}


def test_the_template_uses_the_add_student_forms_labels() -> None:
    for key, label in DIALOG_LABELS.items():
        assert f'label="{label}"' in DIALOG, f"{label} is not a label on Search Student's Add Student"
        assert BY_KEY[key]["label"] == label, (key, BY_KEY[key]["label"])
    for key, label in START_LABELS.items():
        assert re.search(rf'(<Lbl( req)?>|label="){re.escape(label)}(</Lbl>|")', START), f"{label} not on Start Admission"
        assert BY_KEY[key]["label"] == label, (key, BY_KEY[key]["label"])
    # Start Admission says "Father Qualification"; the sheet writes these in the dialog's style and reads either.
    for who in ("Father", "Mother"):
        for what in ("Qualification", "Occupation"):
            assert f"<Lbl>{who} {what}</Lbl>" in START
            key = f"{who.lower()}_{what.lower()}"
            assert BY_KEY[key]["label"] == f"{who}'s {what}" and _guess(f"{who} {what}") == key


def test_every_form_field_is_a_template_column() -> None:
    columns = set(re.findall(r'"([a-z_]+)"', PAGE[PAGE.index("const TEMPLATE_COLUMNS"):PAGE.index("] as const;")]))
    assert set(DIALOG_LABELS) | set(START_LABELS) | {"father_qualification", "mother_qualification", "mother_occupation"} <= columns
    # One Full Name, as on the form, instead of First Name and Last Name.
    assert "name" in columns and "first_name" not in columns and "last_name" not in columns


def test_the_new_columns_are_rows_of_the_import() -> None:
    raw = SCHEMAS[SCHEMAS.index("class RawRow"):SCHEMAS.index("class BatchCreate")]
    for key in BY_KEY:
        assert re.search(rf"\n    {key}: ", raw), f"RawRow has no {key}"


# Each header an earlier template wrote, and the column it went to.
OLD_TEMPLATE = {
    "Admission No": "admission_no", "First Name": "first_name", "Last Name": "last_name", "Gender": "gender",
    "Date of Birth": "date_of_birth", "Roll No": "roll_no", "Class": "class_name", "Section": "section_name",
    "Legacy ID": "legacy_id", "Admission Date": "orig_admission_date", "Guardian Name": "guardian_name",
    "Guardian Phone": "guardian_phone", "Guardian Email": "guardian_email", "Relation": "guardian_relation",
    "Prior Dues": "prior_dues", "Session": "session", "Session Status": "session_status", "Blood Group": "blood_group",
    "Category": "category", "Religion": "religion", "Nationality": "nationality", "Student Aadhaar": "aadhaar",
    "P.E.N": "pen", "APAAR No": "apaar", "Smart Card No": "smart_card", "Registration No": "reg_no",
    "Admission Type": "admission_type", "Previous School": "previous_school", "Student Email": "email",
    "Student Phone": "phone", "Address": "address", "City": "city", "State": "state", "Pincode": "pincode",
    "Father's Name": "father_name", "Father's Phone": "father_phone", "Father's Email": "father_email",
    "Father's Occupation": "father_occupation", "Father's Aadhaar": "father_aadhaar", "Mother's Name": "mother_name",
    "Mother's Phone": "mother_phone", "Mother's Email": "mother_email", "Mother's Occupation": "mother_occupation",
    "Mother's Aadhaar": "mother_aadhaar", "Remarks": "remarks",
    # Start Admission's other spellings
    "Name": "name", "Aadhar Number": "aadhaar", "Joining Date": "orig_admission_date", "Phone": "phone",
    "Current Address": "address", "Father Name": "father_name", "Roll Number": "roll_no",
}


def test_a_file_made_from_an_older_template_still_maps() -> None:
    for header, key in OLD_TEMPLATE.items():
        assert _guess(header) == key, (header, _guess(header), key)


def test_each_header_means_one_column() -> None:
    seen: dict[str, str] = {}
    for f in FIELDS:
        for name in {_norm(a) for a in [f["label"], f["key"], *f["aliases"]]}:
            assert seen.setdefault(name, f["key"]) == f["key"], f"{name!r} is read as {seen[name]} and {f['key']}"


def test_the_downloaded_header_marks_required_columns_and_still_maps() -> None:
    assert 'return f ? `${f.label}${isRequired(f, requireAadhaar) || f.oneOf === "name" ? " *" : ""}` : k;' in PAGE
    assert _guess("Full Name *") == "name" and _guess("Aadhaar / ID No. *") == "aadhaar"
    assert "const normHeader = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, \"\");" in PAGE


def test_a_full_name_is_split_like_the_form() -> None:
    assert 'if (o.name && !o.first_name) {' in PAGE
    assert "const [first, ...rest] = String(o.name).trim().split(/\\s+/);" in PAGE
    assert BY_KEY["name"]["oneOf"] == BY_KEY["first_name"]["oneOf"] == "name"


def test_the_schools_aadhaar_setting_makes_the_three_columns_required() -> None:
    assert [k for k, f in BY_KEY.items() if f["aadhaar"]] == ["aadhaar", "father_aadhaar", "mother_aadhaar"]
    assert 'import { useRequireAadhaar } from "@principal/lib/aadhaar";' in PAGE
    assert "const requireAadhaar = useRequireAadhaar();" in PAGE
    assert "const isRequired = (f: TargetField, requireAadhaar: boolean) => !!f.required || (requireAadhaar && !!f.aadhaar);" in PAGE
    modal = PAGE[PAGE.index("function TemplateModal"):PAGE.index("function UploadModal")]
    assert "isRequired(f, requireAadhaar)" in modal and 'data-testid="aadhaar-rule"' in modal
    # The form's own required fields are required on the sheet too.
    for key in ("admission_no", "class_name", "section_name"):
        assert BY_KEY[key]["required"], key
    assert BY_KEY["phone"]["oneOf"] == "mobile"


def test_a_row_refused_for_a_new_rule_can_be_fixed_in_place() -> None:
    fix = PAGE[PAGE.index("const FIX_FIELDS"):PAGE.index("] as const;", PAGE.index("const FIX_FIELDS"))]
    for key in ("phone", "aadhaar", "father_aadhaar", "mother_aadhaar", "fee_plan", "hostel_required", "transport_required"):
        assert f'"{key}"' in fix, key


def test_the_old_upload_page_points_to_import_students() -> None:
    notice = UPLOAD[UPLOAD.index('data-testid="upload-moved-notice"'):]
    notice = notice[:notice.index("</div>")]
    assert '<Link href="/migration"' in notice and "Go to Import Students" in notice
    # Kept, not deleted: the page still works for anyone who uses it.
    assert "const st = await api.createStudent(body, { source: \"import\" });" in UPLOAD
