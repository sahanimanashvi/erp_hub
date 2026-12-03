"""Principal BUG-125 (re-test): every certificate form has a date to choose,
marked required, and nothing is issued without it (the API refuses too:
erp-service tests/test_sheet_r2_125_certificate_issue_date.py).

The earlier round made the dates a few certificates state required, but most
forms (Attendance, Migration, No Dues, Provisional, Salary, Study...) had no
date at all, and the register dated each certificate by the clock."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
FORM = (WEB / "portals" / "principal" / "components" / "CertificateForm.tsx").read_text(encoding="utf-8")
PAGES = WEB / "app" / "(principal)" / "app" / "(app)" / "certificate"
REGISTER = (WEB / "app" / "(principal)" / "app" / "(app)" / "certificates" / "page.tsx").read_text(encoding="utf-8")
APP = (ERP.parent / "mobile" / "skolar_app" / "lib" / "core" / "entity_forms.dart").read_text(encoding="utf-8")


def test_the_date_is_part_of_every_certificate_form() -> None:
    assert 'export const ISSUE_DATE: CField = { key: "issueDate", label: "Date of Issue", type: "date", required: true, notFuture: true };' in FORM
    assert "const allFields: CField[] = fields.some((f) => f.key === ISSUE_DATE.key) ? fields : [ISSUE_DATE, ...fields];" in FORM
    # The grid draws allFields (with its required marker) and Submit checks them;
    # visibleFields is allFields less the period an Attendance Certificate drops
    # when its counts are typed by hand (Principal BUG-022).
    assert "const visibleFields = allFields.filter(" in FORM
    assert "{visibleFields.map((f) => (" in FORM and "<Lbl req={f.required && !f.computed && !readOnlyCount(f)}>" in FORM
    assert "for (const f of visibleFields) if (f.required && !f.computed && !readOnlyCount(f) && !(values[f.key] ?? \"\").trim())" in FORM
    # Every certificate screen is a CertificateForm, so each one gets it.
    pages = sorted(PAGES.glob("*/page.tsx"))
    assert len(pages) >= 12
    for p in pages:
        assert "<CertificateForm" in p.read_text(encoding="utf-8"), p


def test_the_chosen_date_is_sent_and_printed() -> None:
    assert 'issued_date: (values[ISSUE_DATE.key] ?? "").trim(),' in FORM
    assert 'rows.push(["Date of Issue", fmtIssued(values[ISSUE_DATE.key] ?? "")]);' in FORM
    assert "new Date().toLocaleDateString(\"en-IN\"" not in FORM[FORM.index("async function submit("):]


def test_the_register_wizard_and_bulk_issue_ask_for_it() -> None:
    assert REGISTER.count("Date of Issue <span className=\"text-red-500\">*</span>") == 2
    assert "issued_date: v.issued_date," in REGISTER and "issued_date: issuedDate," in REGISTER
    assert REGISTER.count('return setError("Choose the date of issue.")') == 1
    assert REGISTER.count('return setErr("Choose the date of issue.")') == 1


def test_the_app_asks_for_it_too() -> None:
    assert APP.count("SettingField('issued_date', 'Date of Issue', type: 'date', req: true)") == 2
    assert "body['issued_date'] = issued;" in APP
