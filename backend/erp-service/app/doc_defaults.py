"""The templates a school starts with, before it edits anything.

Master spec §65 forbids dead UI, and a document builder with no template in it is
exactly that: a school clicks Issue on a bonafide certificate and nothing comes
out. So every document type has a built-in default, written in the same template
language a school edits, and "Start from the default" copies one into a real,
editable version.

These are deliberately plain. A school's letterhead, seal and wording are its own,
and a default that looked designed would be harder to replace than one that
obviously wants replacing.
"""

from __future__ import annotations

HEADER = """<div style="display:flex;align-items:center;gap:14px;border-bottom:2px solid var(--brand);padding-bottom:10px">
  {{#if school.logo_url}}<img src="{{school.logo_url}}" alt="" style="height:64px">{{/if}}
  <div>
    <div style="font-size:18pt;font-weight:700;color:var(--brand)">{{school.name}}</div>
    <div style="font-size:9.5pt;color:var(--muted)">{{school.address}}</div>
    <div style="font-size:9.5pt;color:var(--muted)">
      {{#if school.phone}}{{school.phone}}{{/if}}
      {{#if school.email}} · {{school.email}}{{/if}}
      {{#if school.affiliation_no}} · Affiliation {{school.affiliation_no}}{{/if}}
    </div>
  </div>
</div>"""

FOOTER = """<div style="display:flex;justify-content:space-between">
  <span>{{document.type_label}} {{document.number}} · issued {{document.issue_date}}</span>
  <span>{{school.name}}</span>
</div>"""

SIGNATURES = """<div class="signatures">
  <div class="signature">{{#if student.class_teacher}}{{student.class_teacher}}<br>{{/if}}Class teacher</div>
  <div class="signature">
    {{#if school.signature_url}}<img src="{{school.signature_url}}" alt="" style="height:38px"><br>{{/if}}
    {{school.principal_name}}<br>Principal
  </div>
</div>"""

_CERT_TITLE = """<h1 style="text-align:center;font-size:16pt;letter-spacing:.06em;
  text-transform:uppercase;margin:26px 0 6px">{{document.type_label}}</h1>
<div style="text-align:center;color:var(--muted);font-size:10pt;margin-bottom:26px">
  No. {{document.number}} · {{document.issue_date}}</div>"""

# How a certificate can be checked after it has left the office: the token in
# the address opens this document's entry on the school's own /verify page. The
# invoice template has carried this line since the document builder arrived; the
# certificates it issues had no way of being verified at all (CERT-048). It is
# conditional, so a document issued without a verify base prints nothing here
# rather than a dead address.
_VERIFY_LINE = """
{{#if document.verify_url}}<p style="font-size:9pt;color:var(--muted);text-align:center">
  Verify at {{document.verify_url}}</p>{{/if}}"""

_STUDENT_FACTS = """<table class="doc-table">
  <tr><th style="width:38%">Name</th><td>{{student.name}}</td></tr>
  <tr><th>Admission number</th><td>{{student.admission_no}}</td></tr>
  {{#if student.father_name}}<tr><th>Father's name</th><td>{{student.father_name}}</td></tr>{{/if}}
  {{#if student.mother_name}}<tr><th>Mother's name</th><td>{{student.mother_name}}</td></tr>{{/if}}
  <tr><th>Date of birth</th><td>{{student.dob}}</td></tr>
  <tr><th>Class</th><td>{{student.class}}{{#if student.section}} — {{student.section}}{{/if}}</td></tr>
  <tr><th>Academic session</th><td>{{session.name}}</td></tr>
</table>"""

_BODY: dict[str, str] = {
    "bonafide": _CERT_TITLE + """
<p>This is to certify that <strong>{{student.name}}</strong>, whose particulars are
given below, is a bonafide student of {{school.name}} and is studying in
{{student.class}}{{#if student.section}} ({{student.section}}){{/if}} during the
academic session {{session.name}}.</p>
""" + _STUDENT_FACTS + """
<p>This certificate is issued on the request of the student's parent or guardian
for the purpose stated in their application.</p>
""" + _VERIFY_LINE + SIGNATURES,

    "study": _CERT_TITLE + """
<p>This is to certify that <strong>{{student.name}}</strong> has been studying in
this school and is currently in {{student.class}} during the academic session
{{session.name}}.</p>
""" + _STUDENT_FACTS + _VERIFY_LINE + SIGNATURES,

    "character": _CERT_TITLE + """
<p>This is to certify that <strong>{{student.name}}</strong> was a student of this
school. Their conduct and character during their time here were
{{#if transfer.conduct}}<strong>{{transfer.conduct}}</strong>{{/if}}
{{#unless transfer.conduct}}found to be satisfactory{{/unless}}.</p>
""" + _STUDENT_FACTS + _VERIFY_LINE + SIGNATURES,

    "conduct": _CERT_TITLE + """
<p>This is to certify that the conduct of <strong>{{student.name}}</strong> of
{{student.class}} during the session {{session.name}} was
{{#if transfer.conduct}}{{transfer.conduct}}{{/if}}
{{#unless transfer.conduct}}satisfactory{{/unless}}.</p>
""" + _STUDENT_FACTS + _VERIFY_LINE + SIGNATURES,

    "transfer": _CERT_TITLE + """
<p>This is to certify that <strong>{{student.name}}</strong> has left this school.
The particulars below are taken from the school's records.</p>
""" + _STUDENT_FACTS + """
<table class="doc-table">
  <tr><th style="width:38%">Last date of attendance</th>
    <td>{{#if transfer.last_date}}{{transfer.last_date}}{{/if}}{{#unless transfer.last_date}}Not recorded{{/unless}}</td></tr>
  <tr><th>Reason for leaving</th>
    <td>{{#if transfer.reason}}{{transfer.reason}}{{/if}}{{#unless transfer.reason}}Not recorded{{/unless}}</td></tr>
  <tr><th>All dues cleared</th>
    <td>{{#if transfer.dues_cleared}}{{transfer.dues_cleared}}{{/if}}{{#unless transfer.dues_cleared}}Not recorded{{/unless}}</td></tr>
  <tr><th>Last class passed</th>
    <td>{{#if transfer.last_class_passed}}{{transfer.last_class_passed}}{{/if}}{{#unless transfer.last_class_passed}}Not recorded{{/unless}}</td></tr>
  <tr><th>Qualified for promotion to a higher class</th>
    <td>{{#if transfer.qualified}}{{transfer.qualified}}{{/if}}{{#unless transfer.qualified}}Not recorded{{/unless}}</td></tr>
  {{#if transfer.promoted_to}}<tr><th>Promoted to</th><td>{{transfer.promoted_to}}</td></tr>{{/if}}
  {{#if transfer.conduct}}<tr><th>Conduct</th><td>{{transfer.conduct}}</td></tr>{{/if}}
</table>
""" + _VERIFY_LINE + SIGNATURES,

    "migration": _CERT_TITLE + """
<p>This is to certify that <strong>{{student.name}}</strong> has passed out of this
school and is permitted to migrate to another institution or board.</p>
""" + _STUDENT_FACTS + _VERIFY_LINE + SIGNATURES,

    "attendance": _CERT_TITLE + """
<p>This is to certify that <strong>{{student.name}}</strong> of {{student.class}}
attended school on <strong>{{attendance.present}}</strong> of
<strong>{{attendance.total}}</strong> working days in the session {{session.name}},
an attendance of <strong>{{attendance.percentage}}%</strong>.</p>
""" + _STUDENT_FACTS + _VERIFY_LINE + SIGNATURES,

    "fee_certificate": _CERT_TITLE + """
<p>This is to certify that the fees of <strong>{{student.name}}</strong> of
{{student.class}} for the session {{session.name}} are as recorded below.</p>
<table class="doc-table">
  <tr><th style="width:60%">Total billed</th><td class="num">{{invoice.total}}</td></tr>
  <tr><th>Paid</th><td class="num">{{invoice.paid}}</td></tr>
  <tr><th>Balance</th><td class="num">{{invoice.balance}}</td></tr>
</table>
""" + _VERIFY_LINE + SIGNATURES,

    "admission_letter": """
<h1 style="text-align:center;font-size:15pt;margin:24px 0">Offer of admission</h1>
<p>Dear {{student.parent_name}},</p>
<p>We are pleased to offer <strong>{{student.name}}</strong> a place in
{{student.class}} at {{school.name}} for the academic session {{session.name}}.</p>
""" + _STUDENT_FACTS + """
<p>Please complete the admission formalities and pay the admission fee by the date
given in the accompanying fee schedule. We look forward to welcoming
{{student.first_name}}.</p>
""" + SIGNATURES,

    "invoice": """
<div style="display:flex;justify-content:space-between;margin:18px 0 8px">
  <div>
    <div style="font-size:13pt;font-weight:700">Fee invoice</div>
    <div style="color:var(--muted);font-size:10pt">{{invoice.number}}
      {{#if invoice.period}}· {{invoice.period}}{{/if}}</div>
  </div>
  <table style="font-size:10pt">
    <tr><td style="color:var(--muted)">Issued</td><td>&nbsp;{{invoice.issue_date}}</td></tr>
    <tr><td style="color:var(--muted)">Due</td><td>&nbsp;{{invoice.due_date}}</td></tr>
  </table>
</div>
<table class="doc-table">
  <tr><th style="width:38%">Student</th><td>{{student.name}}</td></tr>
  <tr><th>Admission number</th><td>{{student.admission_no}}</td></tr>
  <tr><th>Class</th><td>{{student.class}}{{#if student.section}} — {{student.section}}{{/if}}</td></tr>
</table>
<table class="doc-table">
  <thead><tr><th>Particulars</th><th class="num">Amount</th>
    <th class="num">Discount</th><th class="num">Payable</th></tr></thead>
  <tbody>{{#each invoice.items}}<tr>
    <td>{{this.description}}</td>
    <td class="num">{{this.unit_amount}}</td>
    <td class="num">{{this.discount}}</td>
    <td class="num">{{this.amount}}</td>
  </tr>{{/each}}</tbody>
  <tfoot>
    <tr><th colspan="3" class="num">Subtotal</th><td class="num">{{invoice.subtotal}}</td></tr>
    <tr><th colspan="3" class="num">Discount</th><td class="num">{{invoice.discount}}</td></tr>
    {{#if invoice.tax}}<tr><th colspan="3" class="num">Tax</th>
      <td class="num">{{invoice.tax}}</td></tr>{{/if}}
    {{#if invoice.late_fee}}<tr><th colspan="3" class="num">Late fee</th>
      <td class="num">{{invoice.late_fee}}</td></tr>{{/if}}
    <tr><th colspan="3" class="num">Total payable</th>
      <td class="num"><strong>{{invoice.total}}</strong></td></tr>
    <tr><th colspan="3" class="num">Paid</th><td class="num">{{invoice.paid}}</td></tr>
    <tr><th colspan="3" class="num">Balance</th>
      <td class="num"><strong>{{invoice.balance}}</strong></td></tr>
  </tfoot>
</table>
{{#if invoice.amount_in_words}}<p style="font-size:10pt"><em>Rupees
  {{invoice.amount_in_words}}</em></p>{{/if}}
{{#if document.verify_url}}<p style="font-size:9pt;color:var(--muted)">
  Verify at {{document.verify_url}}</p>{{/if}}
<div class="signatures"><div class="signature">Accounts</div>
  <div class="signature">{{school.principal_name}}<br>Principal</div></div>""",

    "receipt": """
<h1 style="text-align:center;font-size:15pt;margin:22px 0 4px">Fee receipt</h1>
<div style="text-align:center;color:var(--muted);font-size:10pt;margin-bottom:20px">
  {{receipt.number}} · {{receipt.date}}</div>
<table class="doc-table">
  <tr><th style="width:38%">Received from</th><td>{{student.parent_name}}</td></tr>
  <tr><th>Student</th><td>{{student.name}} ({{student.admission_no}})</td></tr>
  <tr><th>Class</th><td>{{student.class}}{{#if student.section}} — {{student.section}}{{/if}}</td></tr>
  <tr><th>Against invoice</th><td>{{invoice.number}}
    {{#if invoice.period}} · {{invoice.period}}{{/if}}</td></tr>
  <tr><th>Amount received</th><td class="num"><strong>{{receipt.amount}}</strong></td></tr>
  <tr><th>Paid by</th><td>{{receipt.method}}
    {{#if receipt.reference}} · {{receipt.reference}}{{/if}}</td></tr>
  <tr><th>Balance on invoice</th><td class="num">{{invoice.balance}}</td></tr>
</table>
{{#if receipt.amount_in_words}}<p style="font-size:10pt"><em>Rupees
  {{receipt.amount_in_words}}</em></p>{{/if}}
<div class="signatures"><div class="signature">{{receipt.collected_by}}<br>Received by</div>
  <div class="signature">{{school.name}}</div></div>""",

    "report_card": """
<h1 style="text-align:center;font-size:15pt;margin:20px 0 4px">Report card</h1>
<div style="text-align:center;color:var(--muted);font-size:10pt;margin-bottom:18px">
  {{exam.name}} · {{session.name}}</div>
<table class="doc-table">
  <tr><th style="width:24%">Name</th><td>{{student.name}}</td>
      <th style="width:24%">Class</th>
      <td>{{student.class}}{{#if student.section}} — {{student.section}}{{/if}}</td></tr>
  <tr><th>Admission no.</th><td>{{student.admission_no}}</td>
      <th>Roll no.</th><td>{{student.roll_no}}</td></tr>
</table>
<table class="doc-table">
  <thead><tr><th>Subject</th><th class="num">Marks</th>
    <th class="num">Out of</th><th>Grade</th></tr></thead>
  <tbody>{{#each result.subjects}}<tr>
    <td>{{this.subject}}</td><td class="num">{{this.marks}}</td>
    <td class="num">{{this.max_marks}}</td><td>{{this.grade}}</td>
  </tr>{{/each}}</tbody>
  <tfoot><tr><th class="num">Total</th><td class="num">{{result.total}}</td>
    <td class="num">{{result.max_total}}</td><td>{{result.grade}}</td></tr></tfoot>
</table>
{{#if result.co_scholastic}}<table class="doc-table">
  <thead><tr><th>Co-scholastic area</th><th>Grade</th></tr></thead>
  <tbody>{{#each result.co_scholastic}}<tr>
    <td>{{this.area}}</td><td>{{this.grade}}</td>
  </tr>{{/each}}</tbody>
</table>{{/if}}
<table class="doc-table">
  <tr><th style="width:38%">Percentage</th><td>{{result.percentage}}%</td></tr>
  {{#if result.outcome}}<tr><th>Result</th><td>{{result.outcome}}</td></tr>{{/if}}
  {{#if result.rank}}<tr><th>Rank</th><td>{{result.rank}}</td></tr>{{/if}}
  {{#if attendance.percentage}}<tr><th>Attendance</th>
    <td>{{attendance.present}} of {{attendance.total}} days
      ({{attendance.percentage}}%)</td></tr>{{/if}}
</table>
{{#if result.remarks}}<p><strong>Remarks:</strong> {{result.remarks}}</p>{{/if}}
{{#if result.class_teacher}}<p style="color:var(--muted);font-size:10pt">Class teacher:
  {{result.class_teacher}}</p>{{/if}}
""" + _VERIFY_LINE + SIGNATURES,

    "payslip": """
<h1 style="text-align:center;font-size:15pt;margin:20px 0 4px">Salary slip</h1>
<div style="text-align:center;color:var(--muted);font-size:10pt;margin-bottom:18px">
  {{payslip.month}}</div>
<table class="doc-table">
  <tr><th style="width:38%">Employee</th><td>{{employee.name}}
    ({{employee.employee_no}})</td></tr>
  <tr><th>Designation</th><td>{{employee.designation}}
    {{#if employee.department}} · {{employee.department}}{{/if}}</td></tr>
</table>
<table class="doc-table">
  <thead><tr><th>Particulars</th><th class="num">Amount</th></tr></thead>
  <tbody>{{#each payslip.lines}}<tr><td>{{this.label}}</td>
    <td class="num">{{this.amount}}</td></tr>{{/each}}</tbody>
  <tfoot>
    <tr><th class="num">Gross</th><td class="num">{{payslip.gross}}</td></tr>
    <tr><th class="num">Deductions</th><td class="num">{{payslip.deductions}}</td></tr>
    <tr><th class="num">Net pay</th><td class="num"><strong>{{payslip.net}}</strong></td></tr>
  </tfoot>
</table>
<div class="signatures"><div class="signature">Accounts</div>
  <div class="signature">{{school.principal_name}}<br>Principal</div></div>""",

    "id_card": """
<div style="width:54mm;border:1px solid var(--line);border-radius:3mm;overflow:hidden">
  <div style="background:var(--brand);color:#fff;padding:3mm;text-align:center;
       font-size:9pt;font-weight:700">{{school.name}}</div>
  <div style="padding:3mm;text-align:center">
    {{#if student.photo_url}}<img src="{{student.photo_url}}" alt=""
      style="width:22mm;height:26mm;object-fit:cover;border:1px solid var(--line)">{{/if}}
    <div style="font-size:10pt;font-weight:600;margin-top:2mm">{{student.name}}</div>
    <div style="font-size:8pt;color:var(--muted)">{{student.class}}
      {{#if student.section}} — {{student.section}}{{/if}}</div>
    <div style="font-size:8pt;margin-top:1mm">Adm. {{student.admission_no}}</div>
    {{#if student.blood_group}}<div style="font-size:8pt">Blood group
      {{student.blood_group}}</div>{{/if}}
  </div>
  <div style="font-size:7pt;color:var(--muted);text-align:center;padding:0 3mm 3mm">
    {{session.name}} · {{school.phone}}</div>
</div>""",
}

# A marksheet is a report card without the pastoral parts; a custom certificate and
# a custom letter start from something a school can obviously rewrite.
_BODY["marksheet"] = _BODY["report_card"]
_BODY["custom_certificate"] = _CERT_TITLE + """
<p>This is to certify that <strong>{{student.name}}</strong> of {{student.class}},
{{school.name}}, …</p>
<p style="color:var(--muted);font-size:10pt">Replace this wording with your own.
Use the variable picker to insert the student's or the school's details.</p>
""" + _VERIFY_LINE + SIGNATURES
_BODY["custom_letter"] = """
<p style="text-align:right">{{document.issue_date}}</p>
<p>Dear {{student.parent_name}},</p>
<p style="color:var(--muted)">Replace this wording with your own.</p>
<p>Yours sincerely,<br>{{school.principal_name}}<br>Principal, {{school.name}}</p>"""


def default_template(doc_type: str) -> dict:
    """The built-in template for a document type, ready to render or to copy."""
    landscape = doc_type in {"marksheet"}
    return {
        "page_size": "A5" if doc_type == "id_card" else "A4",
        "orientation": "landscape" if landscape else "portrait",
        "margins": ({"top": 8, "right": 8, "bottom": 8, "left": 8}
                    if doc_type == "id_card"
                    else {"top": 20, "right": 18, "bottom": 20, "left": 18}),
        "header": "" if doc_type == "id_card" else HEADER,
        "body": _BODY.get(doc_type, _BODY["custom_certificate"]),
        "footer": "" if doc_type == "id_card" else FOOTER,
        "watermark": "",
        "styles": "",
    }


def has_default(doc_type: str) -> bool:
    return doc_type in _BODY


__all__ = ["FOOTER", "HEADER", "SIGNATURES", "default_template", "has_default"]
