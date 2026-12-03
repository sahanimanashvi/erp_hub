"""The controlled variable schema for document templates.

Master spec §24: "variables must come from a controlled schema". This is that
schema — what a school may put in a template, what each variable means, and which
document types offer it. The template editor reads it to offer a picker, the
resolver reads it to know what to fill in, and the renderer reports anything a
template asks for that is not here.

Kept as data rather than as a docstring so the three cannot drift: a variable
nobody resolves is a variable that prints blank on a real certificate.
"""

from __future__ import annotations

from dataclasses import dataclass

# The documents a school can hold a template for (master spec §23).
DOCUMENT_TYPES: dict[str, str] = {
    "invoice": "Fee invoice",
    "receipt": "Fee receipt",
    "fee_certificate": "Fee certificate",
    "bonafide": "Bonafide certificate",
    "transfer": "Transfer certificate",
    "character": "Character certificate",
    "study": "Study certificate",
    "migration": "Migration certificate",
    "conduct": "Conduct certificate",
    "attendance": "Attendance certificate",
    "admission_letter": "Admission letter",
    "id_card": "ID card",
    "report_card": "Report card",
    "marksheet": "Marksheet",
    "payslip": "Salary slip",
    "custom_certificate": "Custom certificate",
    "custom_letter": "Custom letter",
}


@dataclass(frozen=True)
class Variable:
    path: str
    label: str
    example: str
    # Which document types offer it; empty means every type.
    types: tuple[str, ...] = ()
    # True for a list a template repeats with {{#each}}.
    repeated: bool = False


# Always available: the school, the session and the document's own identity.
COMMON: tuple[Variable, ...] = (
    Variable("school.name", "School name", "Skolar Public School"),
    Variable("school.legal_name", "Legal name", "Skolar Education Society"),
    Variable("school.address", "Address", "12 MG Road, Bengaluru 560001"),
    Variable("school.city", "City", "Bengaluru"),
    Variable("school.state", "State", "Karnataka"),
    Variable("school.phone", "Phone", "+91 80 4000 1234"),
    Variable("school.email", "Email", "office@skolar.example"),
    Variable("school.website", "Website", "https://skolar.example"),
    Variable("school.board", "Board", "CBSE"),
    Variable("school.affiliation_no", "Affiliation number", "1234567"),
    Variable("school.registration_no", "Registration number", "REG/2004/889"),
    Variable("school.principal_name", "Principal's name", "Dr A Iyer"),
    Variable("school.logo_url", "Logo (image URL)", "https://…/logo.png"),
    Variable("school.stamp_url", "Stamp (image URL)", "https://…/stamp.png"),
    Variable("school.signature_url", "Signature (image URL)", "https://…/sign.png"),
    Variable("session.name", "Academic session", "2026-27"),
    Variable("session.start_date", "Session starts", "01 Apr 2026"),
    Variable("session.end_date", "Session ends", "31 Mar 2027"),
    Variable("document.number", "Document number", "CERT/2026/0042"),
    Variable("document.issue_date", "Issue date", "26 Sep 2026"),
    Variable("document.type_label", "Document type", "Bonafide certificate"),
    Variable("document.verify_url", "Verification link", "https://…/verify/abc123"),
    Variable("document.issued_by", "Issued by", "Front office"),
    Variable("today", "Today's date", "26 Sep 2026"),
)

STUDENT: tuple[Variable, ...] = (
    Variable("student.name", "Student's name", "Riya Sharma"),
    Variable("student.first_name", "First name", "Riya"),
    Variable("student.admission_no", "Admission number", "ADM-2026-00114"),
    Variable("student.roll_no", "Roll number", "12"),
    Variable("student.dob", "Date of birth", "09 Apr 2014"),
    Variable("student.gender", "Gender", "female"),
    Variable("student.class", "Class", "Class 7"),
    Variable("student.stream", "Stream", "Science"),
    Variable("student.section", "Section", "A"),
    Variable("student.house", "House", "Blue"),
    Variable("student.category", "Category", "General"),
    Variable("student.address", "Address", "44 Park Lane, Bengaluru"),
    Variable("student.phone", "Contact number", "+91 98765 43210"),
    Variable("student.photo_url", "Photograph", "https://…/riya.jpg"),
    Variable("student.admission_date", "Date of admission", "04 Apr 2022"),
    Variable("student.blood_group", "Blood group", "B+"),
    Variable("student.parent_name", "Parent's name", "S Sharma"),
    Variable("student.father_name", "Father's name", "Suresh Sharma"),
    Variable("student.mother_name", "Mother's name", "Anita Sharma"),
    Variable("student.guardian_phone", "Parent's phone", "+91 98765 43210"),
    # A school's own fields (custom_field_definitions) arrive under here, so a
    # template can print an Aadhaar number the school chose to collect without a
    # developer adding a variable for it.
    Variable("student.custom.<field_key>", "A school's own student field", "1234 5678 9012"),
)

INVOICE: tuple[Variable, ...] = (
    Variable("invoice.number", "Invoice number", "INV-2026-00231",
             types=("invoice", "receipt", "fee_certificate")),
    Variable("invoice.period", "Period billed", "April 2026",
             types=("invoice", "receipt", "fee_certificate")),
    Variable("invoice.issue_date", "Issued on", "01 Apr 2026", types=("invoice", "receipt")),
    Variable("invoice.due_date", "Due on", "10 Apr 2026", types=("invoice", "receipt")),
    Variable("invoice.subtotal", "Subtotal", "12,500.00", types=("invoice", "receipt")),
    Variable("invoice.discount", "Discount", "1,250.00", types=("invoice", "receipt")),
    Variable("invoice.tax", "Tax", "0.00", types=("invoice", "receipt")),
    Variable("invoice.late_fee", "Late fee", "200.00", types=("invoice", "receipt")),
    Variable("invoice.total", "Total payable", "11,450.00",
             types=("invoice", "receipt", "fee_certificate")),
    Variable("invoice.paid", "Paid", "11,450.00",
             types=("invoice", "receipt", "fee_certificate")),
    # Computed by the fee service and passed in — §50: a template must not be able
    # to work out a balance, or it becomes a second fee engine.
    Variable("invoice.balance", "Balance", "0.00",
             types=("invoice", "receipt", "fee_certificate")),
    Variable("invoice.amount_in_words", "Amount in words",
             "Eleven thousand four hundred fifty only", types=("invoice", "receipt")),
    Variable("invoice.items", "Fee lines (repeat with #each)", "", types=("invoice", "receipt"),
             repeated=True),
    Variable("this.description", "Line: what it is", "Tuition — April 2026",
             types=("invoice", "receipt")),
    Variable("this.unit_amount", "Line: amount before discount", "10,000.00",
             types=("invoice", "receipt")),
    Variable("this.amount", "Line: payable", "9,000.00", types=("invoice", "receipt")),
    Variable("this.discount", "Line: discount", "1,000.00", types=("invoice", "receipt")),
)

RECEIPT: tuple[Variable, ...] = (
    Variable("receipt.number", "Receipt number", "REC-2026-00098", types=("receipt",)),
    Variable("receipt.date", "Paid on", "08 Apr 2026", types=("receipt",)),
    Variable("receipt.amount", "Amount received", "11,450.00", types=("receipt",)),
    Variable("receipt.method", "Paid by", "UPI", types=("receipt",)),
    Variable("receipt.reference", "Reference", "UPI/4471190", types=("receipt",)),
    Variable("receipt.collected_by", "Received by", "Fee counter 1", types=("receipt",)),
)

RESULT: tuple[Variable, ...] = (
    Variable("exam.name", "Exam", "Half Yearly 2026", types=("report_card", "marksheet")),
    Variable("result.total", "Total marks", "462", types=("report_card", "marksheet")),
    Variable("result.max_total", "Out of", "500", types=("report_card", "marksheet")),
    Variable("result.percentage", "Percentage", "92.40", types=("report_card", "marksheet")),
    Variable("result.grade", "Grade", "A1", types=("report_card", "marksheet")),
    Variable("result.rank", "Rank", "3", types=("report_card", "marksheet")),
    Variable("result.remarks", "Remarks", "An excellent year's work.",
             types=("report_card", "marksheet")),
    Variable("result.outcome", "Result (Pass / Fail)", "Pass", types=("report_card", "marksheet")),
    Variable("result.class_teacher", "Class teacher", "L Rathore", types=("report_card",)),
    Variable("attendance.present", "Days present", "186",
             types=("report_card", "attendance")),
    Variable("attendance.total", "Working days", "196", types=("report_card", "attendance")),
    Variable("attendance.percentage", "Attendance %", "94.90",
             types=("report_card", "attendance")),
    Variable("result.subjects", "Subjects (repeat with #each)", "",
             types=("report_card", "marksheet"), repeated=True),
    Variable("this.subject", "Subject", "Mathematics", types=("report_card", "marksheet")),
    Variable("this.marks", "Marks", "96", types=("report_card", "marksheet")),
    Variable("this.max_marks", "Out of", "100", types=("report_card", "marksheet")),
    Variable("this.grade", "Grade", "A1", types=("report_card", "marksheet")),
    Variable("result.co_scholastic", "Co-scholastic areas (repeat with #each)", "",
             types=("report_card",), repeated=True),
    Variable("this.area", "Area", "Work Education", types=("report_card",)),
)

TRANSFER: tuple[Variable, ...] = (
    Variable("transfer.reason", "Reason for leaving", "Family relocating",
             types=("transfer", "migration")),
    Variable("transfer.last_date", "Last date of attendance", "20 Sep 2026",
             types=("transfer", "migration")),
    Variable("transfer.conduct", "Conduct", "Good", types=("transfer", "character")),
    Variable("transfer.promoted_to", "Promoted to", "Class 8", types=("transfer",)),
    Variable("transfer.dues_cleared", "All dues cleared", "Yes", types=("transfer",)),
    Variable("transfer.last_class_passed", "Last class passed", "Class 7", types=("transfer",)),
    Variable("transfer.qualified", "Qualified for promotion to a higher class", "Yes",
             types=("transfer",)),
)

STAFF: tuple[Variable, ...] = (
    Variable("employee.name", "Employee's name", "M Rao", types=("payslip",)),
    Variable("employee.employee_no", "Employee number", "EMP-0042", types=("payslip",)),
    Variable("employee.designation", "Designation", "Senior Teacher", types=("payslip",)),
    Variable("employee.department", "Department", "Science", types=("payslip",)),
    Variable("employee.joining_date", "Joined on", "01 Jun 2019", types=("payslip",)),
    Variable("payslip.month", "Month", "September 2026", types=("payslip",)),
    Variable("payslip.gross", "Gross pay", "62,000.00", types=("payslip",)),
    Variable("payslip.deductions", "Deductions", "4,800.00", types=("payslip",)),
    Variable("payslip.net", "Net pay", "57,200.00", types=("payslip",)),
    Variable("payslip.lines", "Pay lines (repeat with #each)", "", types=("payslip",),
             repeated=True),
)

ALL: tuple[Variable, ...] = COMMON + STUDENT + INVOICE + RECEIPT + RESULT + TRANSFER + STAFF


def variables_for(doc_type: str) -> list[Variable]:
    """The variables a template of this type may use.

    A payslip is about an employee, so the student block is left out: offering
    ``student.name`` on a salary slip would produce a blank line on a real
    document and a support call about it.
    """
    student_free = {"payslip"}
    out: list[Variable] = []
    for v in ALL:
        if v.types and doc_type not in v.types:
            continue
        if not v.types and doc_type in student_free and v.path.startswith("student."):
            continue
        if doc_type in student_free and v in STUDENT:
            continue
        if doc_type not in student_free and v in STAFF:
            continue
        out.append(v)
    return out


def sample_context(doc_type: str) -> dict:
    """A context built from the schema's own examples, for the preview.

    Preview data comes from here rather than from a real student on purpose: a
    school designing a template should not need to pick a child, and a half-built
    template should not be able to leak one.
    """
    context: dict = {}
    for v in variables_for(doc_type):
        if v.repeated or v.path.startswith("this.") or "<" in v.path:
            continue
        node = context
        parts = v.path.split(".")
        for part in parts[:-1]:
            node = node.setdefault(part, {})
        if isinstance(node, dict):
            node[parts[-1]] = v.example
    context.setdefault("invoice", {})["items"] = [
        {"description": "Tuition — April 2026", "unit_amount": "10,000.00",
         "discount": "1,000.00", "amount": "9,000.00"},
        {"description": "Transport — April 2026", "unit_amount": "1,500.00",
         "discount": "0.00", "amount": "1,500.00"},
    ]
    context.setdefault("result", {})["subjects"] = [
        {"subject": "Mathematics", "marks": "96", "max_marks": "100", "grade": "A1"},
        {"subject": "Science", "marks": "92", "max_marks": "100", "grade": "A1"},
        {"subject": "English", "marks": "88", "max_marks": "100", "grade": "A2"},
    ]
    context.setdefault("payslip", {})["lines"] = [
        {"label": "Basic", "amount": "40,000.00"},
        {"label": "HRA", "amount": "16,000.00"},
        {"label": "Provident fund", "amount": "-4,800.00"},
    ]
    context.setdefault("student", {})["custom"] = {"aadhaar": "1234 5678 9012"}
    return context


def known_paths(doc_type: str) -> set[str]:
    """Every variable path a template of this type may use, for validation.

    A school's own custom fields are wildcarded (``student.custom.*``), because the
    point of the custom-field engine is that nobody has to list them here.
    """
    return {v.path for v in variables_for(doc_type) if "<" not in v.path}


def unknown_paths(doc_type: str, used: list[str]) -> list[str]:
    """The paths a template uses that are not in the schema."""
    known = known_paths(doc_type)
    out = []
    for path in used:
        if path in known or path.startswith("this") or path.startswith("student.custom."):
            continue
        out.append(path)
    return out


__all__ = [
    "ALL", "DOCUMENT_TYPES", "Variable", "known_paths", "sample_context",
    "unknown_paths", "variables_for",
]
