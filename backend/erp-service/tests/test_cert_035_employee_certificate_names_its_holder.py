"""CERT-035 - an employee's Salary Certificate names the employee and itself.

The office issued a Salary Certificate to QA Teacher One (QA-T1). The register
row read "QA Teacher One, QA-T1, Salary Certificate, Issued", but the stored
copy - the thing the school prints and hands over - was headed "CUSTOM
CERTIFICATE" and read:

    This is to certify that  of , QA Test School, ...

An employee certificate has no student record, so the resolver set no
`student` block and `{{student.name}}` printed blank, though the issue was
handed the name. And the four kinds that print from the generic template
(provisional, experience, salary, insurance) were headed with that template's
own name. The view copy a family sees already filled the name in
(certificates.family_copy); the issued one did not.

These drive the real issue path - ensure_document -> doc_issue.issue ->
resolve_context -> the default template - with only the database stubbed.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import date
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402

import app.api.routes.certificates as certs  # noqa: E402
from app import doc_defaults, doc_issue  # noqa: E402
from app.models import Certificate  # noqa: E402
from skolar_common.rbac import Principal  # noqa: E402

SCHOOL = str(uuid.uuid4())


class _Rows:
    def mappings(self):
        return self

    def first(self):
        return None

    def all(self):
        return []

    def scalar_one_or_none(self):
        return None


class _DB:
    """No school profile, no settings, no session: every query finds nothing."""

    def __init__(self):
        self.added = []

    async def execute(self, *a, **k):
        return _Rows()

    def add(self, obj):
        self.added.append(obj)

    async def flush(self):
        pass


def _cert(cert_type: str, *, student_id=None, name="QA Teacher One") -> Certificate:
    return Certificate(
        id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), certificate_no="CERT-2026-00078",
        student_id=student_id, student_name=name, adm_no="QA-T1", class_section=None,
        cert_type=cert_type, request_date=date(2026, 10, 31), issued_date=date(2026, 10, 31),
        status="issued", approved_by=None, issued_document_id=None,
    )


@pytest.fixture
def issued(monkeypatch):
    """Issue a certificate through the real path; return the stored HTML."""

    async def _parts(_db, doc_type, _template_id=None):
        return None, None, doc_defaults.default_template(doc_type)

    async def _no_audit(*a, **k):
        return None

    monkeypatch.setattr(doc_issue, "template_parts", _parts)
    monkeypatch.setattr(doc_issue, "record_audit", _no_audit)
    principal = Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL, email="pr@school.example")

    def run(cert: Certificate) -> tuple[str, object]:
        row, html = asyncio.run(certs.ensure_document(_DB(), cert, principal))
        return html, row

    return run


def _heading(html: str) -> str:
    start = html.index("<h1")
    return html[html.index(">", start) + 1:html.index("</h1>", start)].strip()


def test_cert_035_the_stored_copy_names_the_employee(issued) -> None:
    html, row = issued(_cert("salary"))
    assert "This is to certify that <strong>QA Teacher One</strong>" in html
    assert row.subject_name == "QA Teacher One"
    # The resolved data kept with the copy carries it too, so a re-render agrees.
    assert row.data["student"]["name"] == "QA Teacher One"


@pytest.mark.parametrize("kind, heading", [
    ("salary", "Salary Certificate"),
    ("experience", "Experience Certificate"),
    ("provisional", "Provisional Certificate"),
    ("insurance", "Insurance Certificate"),
])
def test_cert_035_a_generic_template_kind_is_headed_with_its_own_name(issued, kind, heading) -> None:
    html, _row = issued(_cert(kind))
    assert _heading(html) == heading


def test_cert_035_a_kind_with_its_own_template_keeps_that_template_s_heading() -> None:
    data = certs.certificate_data(_cert("bonafide"), issued_by="Principal")
    assert "type_label" not in data["document"]

