"""Bug sheet round 6, Parent portal Documents & Certificates rows that were
still open on main: a certificate issued under the school's earlier name says
so beside the family's copy (BUG-105, BUG-109), and a TC states every leaving
fact, including whether the last class was passed (BUG-112).

No database: the session is a stub that answers each query in turn.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import date
from pathlib import Path

import pytest
from pydantic import ValidationError as PydanticError

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import app.api.routes.certificates as certs  # noqa: E402
from app import doc_defaults, doc_issue  # noqa: E402
from app.api.routes.documents import issued_under  # noqa: E402
from app.models import Certificate, IssuedDocument  # noqa: E402
from app.schemas import CertificateTransfer  # noqa: E402
from skolar_common.doc_variables import ALL  # noqa: E402

SCHOOL = uuid.uuid4()
STUDENT = uuid.uuid4()


class _Res:
    def __init__(self, v):
        self.v = v

    def scalar(self):
        return self.v

    def scalar_one_or_none(self):
        return self.v


class _DB:
    """Answers each execute() with the next value, and records the SQL."""

    def __init__(self, *vals, status="transferred"):
        self.vals, self.sql, self.status = list(vals), [], status

    async def execute(self, stmt, *_a, **_k):
        self.sql.append(str(stmt))
        return _Res(self.vals.pop(0))

    async def scalar(self, _stmt):
        return self.status


# --------------------------------------------------------------------------
# BUG-105 / BUG-109: one name on the paper, the copy and the QR page
# --------------------------------------------------------------------------
def _cert(cert_type="bonafide", document_id=None):
    return Certificate(
        id=uuid.uuid4(), school_id=SCHOOL, certificate_no="CERT/0001", student_id=STUDENT,
        student_name="Akash Kumar", adm_no="ADM-1", class_section="Class 5 - A", cert_type=cert_type,
        request_date=date(2026, 9, 1), issued_date=date(2026, 9, 2), status="issued",
        approved_by="Principal", issued_document_id=document_id,
    )


def _doc(issued_name):
    return IssuedDocument(
        id=uuid.uuid4(), school_id=SCHOOL, doc_type="bonafide", document_no="CERT/0001",
        rendered_html=f"<h1>{issued_name}</h1>", verify_token="t" * 43, issued_on=date(2026, 9, 2),
        data={"school": {"name": issued_name}},
    )


def test_sheet_r6_bug_105_a_renamed_school_is_explained_beside_the_copy():
    doc = _doc("Faltu Public School")
    out = asyncio.run(certs.family_copy(_DB(doc, "Dev Public School"), _cert(document_id=doc.id)))
    # The certificate keeps the name it was issued under; it is not rewritten.
    assert out["html"] == "<h1>Faltu Public School</h1>"
    assert out["issued_school"] == "Faltu Public School"
    assert out["current_school"] == "Dev Public School"


def test_sheet_r6_bug_105_no_note_when_the_name_has_not_changed():
    doc = _doc("Dev Public School")
    out = asyncio.run(certs.family_copy(_DB(doc, "dev public school"), _cert(document_id=doc.id)))
    assert out["issued_school"] == "Dev Public School" and out["current_school"] is None


def test_sheet_r6_bug_109_the_copy_and_the_qr_page_name_the_same_school():
    names = certs.school_names("Faltu Public School", "Dev Public School")
    # The verify page (documents.verify_document) answers with the issued name first.
    assert issued_under("Faltu Public School", "Dev Public School").startswith(names["issued_school"])
    assert names["current_school"] in issued_under("Faltu Public School", "Dev Public School")
    assert certs.school_names(None, "Dev Public School") == {"issued_school": "Dev Public School", "current_school": None}


# --------------------------------------------------------------------------
# BUG-112: a TC states the leaving date, the reason, the fees and the result
# --------------------------------------------------------------------------
def test_sheet_r6_bug_112_the_form_says_whether_the_class_was_passed():
    assert CertificateTransfer(reason="Family moving", qualified="Yes").qualified == "Yes"
    assert CertificateTransfer(reason="Family moving").qualified is None
    with pytest.raises(PydanticError):
        CertificateTransfer(reason="Family moving", qualified="Maybe")


def test_sheet_r6_bug_112_qualified_means_the_class_left_from_was_passed():
    # left_on, last promoted class on record, fees due, then the class left from.
    db = _DB(date(2026, 11, 14), "Class 4", 0, "Class 5")
    facts = asyncio.run(certs.transfer_facts(db, STUDENT, CertificateTransfer(reason="Moving", qualified="Yes")))
    assert facts["last_class_passed"] == "Class 5" and facts["qualified"] == "Yes"
    assert facts["dues_cleared"] == "Yes" and facts["last_date"] == "14 Nov 2026"


def test_sheet_r6_bug_112_not_qualified_keeps_the_class_on_record():
    db = _DB(None, "Class 4", 1200)
    facts = asyncio.run(certs.transfer_facts(db, STUDENT, CertificateTransfer(reason="Moving", qualified="No")))
    assert facts["last_class_passed"] == "Class 4" and facts["qualified"] == "No"
    assert facts["dues_cleared"] == "No: Rs 1,200.00 due"


def _render_tc(transfer: dict) -> str:
    parts = doc_defaults.default_template("transfer")
    context = {
        "school": {"name": "Dev Public School"}, "student": {"name": "Akash Kumar", "class": "Class 5"},
        "session": {"name": "2026-27"}, "document": {"number": "TC/1", "issue_date": date(2026, 11, 20)},
        "today": date(2026, 11, 20), "transfer": transfer,
    }
    return doc_issue.render_parts("transfer", parts, context, title="Transfer certificate").html


def test_sheet_r6_bug_112_every_leaving_fact_is_on_the_tc():
    html = _render_tc({"last_date": "14 Nov 2026", "reason": "Family moving to Pune", "dues_cleared": "Yes",
                       "last_class_passed": "Class 5", "qualified": "Yes", "conduct": "Good"})
    for label, value in [("Last date of attendance", "14 Nov 2026"), ("Reason for leaving", "Family moving to Pune"),
                         ("All dues cleared", "Yes"), ("Last class passed", "Class 5"),
                         ("Qualified for promotion to a higher class", "Yes")]:
        assert label in html and value in html, label


def test_sheet_r6_bug_112_a_fact_the_school_lacks_is_said_not_dropped():
    html = _render_tc({"conduct": "Good"})
    # The rows used to vanish when empty, so the TC simply had no such line.
    for label in ("Last date of attendance", "Reason for leaving", "All dues cleared",
                  "Last class passed", "Qualified for promotion to a higher class"):
        assert label in html, label
    assert html.count("Not recorded") == 5


def test_sheet_r6_bug_112_the_template_builder_offers_the_new_fields():
    keys = {v.path for v in ALL}
    assert {"transfer.last_class_passed", "transfer.qualified"} <= keys
