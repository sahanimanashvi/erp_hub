"""A certificate prints from the school's own template (master spec §22–26).

The Certificates register used to build its own HTML in the browser — its own
letterhead, its own wording, a placeholder phone number — so a school that edited
its bonafide certificate in Settings → Document Templates saw no change where it
mattered. These tests pin the wiring that replaced that: which document type each
of the twelve certificate kinds renders from, that issuing a certificate issues
exactly one numbered document, that a reprint returns the stored copy rather than
re-rendering against today's template (§26), and that an unissued request has
nothing to print.

No database: the session is a stub, so what is under test is the route logic and
the mapping, not Postgres.
"""

from __future__ import annotations

import asyncio
import inspect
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
from app import doc_issue  # noqa: E402
from app.models import Certificate, IssuedDocument  # noqa: E402
from skolar_common.doc_variables import DOCUMENT_TYPES  # noqa: E402
from skolar_common.exceptions import AppError  # noqa: E402
from skolar_common.rbac import Principal  # noqa: E402

SCHOOL = str(uuid.uuid4())
USER = str(uuid.uuid4())


class _Result:
    def __init__(self, one=None):
        self._one = one

    def scalar_one_or_none(self):
        return self._one

    def scalar(self):
        # The school's current name, read beside a family's copy (Parent BUG-105).
        return None


class FakeDB:
    def __init__(self, one=None):
        self._one = one
        self.added = []
        self.commits = 0

    async def execute(self, *a, **k):
        return _Result(self._one)

    def add(self, obj):
        self.added.append(obj)

    async def flush(self):
        pass

    async def commit(self):
        self.commits += 1


def _principal():
    return Principal(user_id=USER, school_id=SCHOOL, email="office@school.example")


def _cert(status="issued", cert_type="bonafide", document_id=None):
    return Certificate(
        id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), certificate_no="CERT/2026-27/00007",
        student_id=uuid.uuid4(), student_name="Riya Sharma", adm_no="ADM-114",
        class_section="Class 7 - A", cert_type=cert_type, request_date=date(2026, 9, 1),
        issued_date=date(2026, 9, 2) if status in ("issued", "verified") else None,
        status=status, approved_by="Dr A Iyer", issued_document_id=document_id,
    )


# --------------------------------------------------------------------------
# The mapping
# --------------------------------------------------------------------------
def test_every_certificate_kind_maps_to_a_real_document_type():
    # A kind that mapped to nothing would be a certificate nobody can print.
    for kind in certs.CERT_TYPES:
        assert certs.doc_type_for(kind) in DOCUMENT_TYPES, kind


def test_the_eight_kinds_with_their_own_template_use_it():
    assert certs.doc_type_for("bonafide") == "bonafide"
    assert certs.doc_type_for("transfer") == "transfer"
    assert certs.doc_type_for("character") == "character"
    assert certs.doc_type_for("study") == "study"
    assert certs.doc_type_for("conduct") == "conduct"
    assert certs.doc_type_for("migration") == "migration"
    assert certs.doc_type_for("attendance") == "attendance"
    # "fee" is the register's name for what the document builder calls a fee
    # certificate; they are the same piece of paper.
    assert certs.doc_type_for("fee") == "fee_certificate"


def test_the_four_without_one_fall_back_to_the_editable_generic():
    for kind in ("provisional", "experience", "salary", "insurance"):
        assert certs.doc_type_for(kind) == "custom_certificate"


def test_an_unknown_kind_still_prints():
    # Better a generic certificate than a 500 if a kind is ever added to the
    # enum before its template.
    assert certs.doc_type_for("something_new") == "custom_certificate"


# --------------------------------------------------------------------------
# ensure_document
# --------------------------------------------------------------------------
def test_a_reprint_returns_the_stored_html_not_a_fresh_render(monkeypatch):
    """§26: the copy handed over later must match the one that was signed."""
    stored = IssuedDocument(
        id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), doc_type="bonafide",
        document_no="CERT/2026-27/00007", rendered_html="<p>as signed in 2026</p>",
        verify_token="t" * 43, issued_on=date(2026, 9, 2),
    )
    cert = _cert(document_id=stored.id)
    called = False

    async def _never(*a, **k):
        nonlocal called
        called = True
        raise AssertionError("a reprint must not re-render")

    monkeypatch.setattr(certs.doc_issue, "issue", _never)
    row, html = asyncio.run(certs.ensure_document(FakeDB(one=stored), cert, _principal()))
    assert row is stored
    assert html == "<p>as signed in 2026</p>"
    assert called is False


def test_the_first_print_of_an_older_certificate_issues_its_document(monkeypatch):
    cert = _cert()           # issued before the builder existed: no document
    seen: dict = {}

    async def _issue(db, **kw):
        seen.update(kw)
        row = IssuedDocument(id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL),
                             doc_type=kw["doc_type"], document_no="B-1",
                             verify_token="t" * 43, issued_on=date(2026, 9, 2))
        return row, "<p>rendered</p>"

    monkeypatch.setattr(certs.doc_issue, "issue", _issue)
    row, html = asyncio.run(certs.ensure_document(FakeDB(), cert, _principal()))
    assert html == "<p>rendered</p>"
    # The certificate now points at it, so the next print is a reprint and the
    # school cannot end up with two numbered copies of one certificate.
    assert cert.issued_document_id == row.id
    assert seen["doc_type"] == "bonafide"
    assert seen["subject_type"] == "student"
    assert seen["subject_name"] == "Riya Sharma"
    # The register's own facts are passed in, never worked out by the template (§50).
    assert seen["data"]["certificate"]["number"] == "CERT/2026-27/00007"
    assert seen["data"]["certificate"]["class_section"] == "Class 7 - A"
    # The document says who approved it, not just who pressed Print.
    assert seen["data"]["document"]["issued_by"] == "Dr A Iyer"


def test_a_dangling_link_is_re_issued_rather_than_500(monkeypatch):
    """The link is ON DELETE SET NULL, but a stale id in hand must not crash."""
    cert = _cert(document_id=uuid.uuid4())

    async def _issue(db, **kw):
        return IssuedDocument(id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL),
                              doc_type=kw["doc_type"], document_no="B-2",
                              verify_token="t" * 43, issued_on=date(2026, 9, 2)), "<p>x</p>"

    monkeypatch.setattr(certs.doc_issue, "issue", _issue)
    row, html = asyncio.run(certs.ensure_document(FakeDB(one=None), cert, _principal()))
    assert html == "<p>x</p>"
    assert cert.issued_document_id == row.id


@pytest.mark.parametrize("status", ["draft", "pending", "rejected"])
def test_a_request_that_was_never_issued_has_nothing_to_print(status):
    # Numbering a document for a rejected request would put it in the school's
    # certificate register as though it had been handed over.
    with pytest.raises(AppError) as err:
        asyncio.run(certs.ensure_document(FakeDB(), _cert(status=status), _principal()))
    assert "not been issued" in str(err.value)


@pytest.mark.parametrize("status", ["issued", "verified"])
def test_both_live_statuses_print(status, monkeypatch):
    async def _issue(db, **kw):
        return IssuedDocument(id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL),
                              doc_type=kw["doc_type"], document_no="B-3",
                              verify_token="t" * 43, issued_on=date(2026, 9, 2)), "<p>y</p>"

    monkeypatch.setattr(certs.doc_issue, "issue", _issue)
    _row, html = asyncio.run(
        certs.ensure_document(FakeDB(), _cert(status=status), _principal())
    )
    assert html == "<p>y</p>"


def test_a_transfer_certificate_carries_the_conduct_line(monkeypatch):
    """`transfer.conduct` is in the variable schema for transfer and character."""
    seen: dict = {}

    async def _issue(db, **kw):
        seen.update(kw)
        return IssuedDocument(id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL),
                              doc_type=kw["doc_type"], document_no="T-1",
                              verify_token="t" * 43, issued_on=date(2026, 9, 2)), "<p>z</p>"

    monkeypatch.setattr(certs.doc_issue, "issue", _issue)
    asyncio.run(certs.ensure_document(FakeDB(), _cert(cert_type="transfer"), _principal()))
    assert seen["data"]["transfer"]["conduct"]
    # ...and a bonafide certificate does not pretend to carry one.
    seen.clear()
    asyncio.run(certs.ensure_document(FakeDB(), _cert(cert_type="bonafide"), _principal()))
    assert seen["data"]["transfer"] == {}


# --------------------------------------------------------------------------
# family_copy — what a student or parent sees
# --------------------------------------------------------------------------
def test_a_family_sees_the_document_the_school_printed():
    stored = IssuedDocument(
        id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), doc_type="bonafide",
        document_no="CERT/2026-27/00007", rendered_html="<p>as printed</p>",
        verify_token="t" * 43, issued_on=date(2026, 9, 2),
    )
    out = asyncio.run(certs.family_copy(FakeDB(one=stored), _cert(document_id=stored.id)))
    assert out == {"html": "<p>as printed</p>", "document_no": "CERT/2026-27/00007", "revoked": False,
                   "issued_school": None, "current_school": None}


@pytest.mark.parametrize("status", ["draft", "pending", "rejected"])
def test_a_family_cannot_see_an_unissued_request(status):
    from skolar_common.exceptions import NotFoundError

    with pytest.raises(NotFoundError):
        asyncio.run(certs.family_copy(FakeDB(), _cert(status=status)))


def test_an_older_certificate_gets_a_view_copy_that_numbers_nothing(monkeypatch):
    """A family member must never be the one who numbers a certificate into the
    school's register — they get a render carrying the register's own number."""
    from app import doc_defaults

    async def _parts(db, doc_type, template_id=None):
        return None, None, doc_defaults.default_template(doc_type)

    async def _resolve(db, **kw):
        return {"document": {"type_label": "Bonafide certificate"}, "student": {"name": "Riya Sharma"},
                "school": {"name": "Skolar School"}, "session": {"name": "2026-27"}}, "Riya Sharma"

    async def _never_issue(*a, **k):
        raise AssertionError("a family read must not issue")

    monkeypatch.setattr(certs.doc_issue, "template_parts", _parts)
    monkeypatch.setattr(certs.doc_issue, "resolve_context", _resolve)
    monkeypatch.setattr(certs.doc_issue, "issue", _never_issue)
    out = asyncio.run(certs.family_copy(FakeDB(), _cert()))
    assert "CERT/2026-27/00007" in out["html"]
    assert "Riya Sharma" in out["html"]
    assert out["document_no"] == "CERT/2026-27/00007"


# --------------------------------------------------------------------------
# CERT-006: one certificate, one number
# --------------------------------------------------------------------------
def test_cert_006_the_printed_number_is_the_register_entry_s_own(monkeypatch):
    """Each certificate used to draw TWO numbers from its series.

    The register row took one in create_certificate and ensure_document let
    doc_issue allocate another for the printed document, so the face read
    ...00002 while the register and the student portal's Ref No. read ...00001,
    and the series advanced by two per certificate. ensure_document now hands
    the register entry's number over instead.
    """
    cert = _cert()
    seen: dict = {}

    async def _issue(db, **kw):
        seen.update(kw)
        return IssuedDocument(
            id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), doc_type=kw["doc_type"],
            document_no=kw["number"], verify_token="t" * 43, issued_on=date(2026, 9, 2),
        ), "<p>rendered</p>"

    monkeypatch.setattr(certs.doc_issue, "issue", _issue)
    row, _html = asyncio.run(certs.ensure_document(FakeDB(), cert, _principal()))
    assert seen["number"] == "CERT/2026-27/00007", "the register's number, not a fresh one"
    assert row.document_no == cert.certificate_no
    # Belt and braces: the printed face and the portal's Ref No. are one string.
    assert seen["data"]["certificate"]["number"] == row.document_no


def test_cert_006_doc_issue_only_allocates_when_it_is_given_no_number():
    """The guard that stops the second draw, read off the source."""
    src = inspect.getsource(doc_issue.issue)
    assert "if number is None:" in src
    allocate_at = src.index("numbering.allocate")
    guard_at = src.index("if number is None:")
    assert guard_at < allocate_at, "the allocation must sit under the guard"


def test_cert_006_each_kind_is_numbered_in_the_register_it_belongs_to():
    """A bonafide comes from the Certificate series; a School Leaving Certificate
    from the school's separate transfer-certificate register. The register row
    and the printed document now share whichever one it is."""
    assert doc_issue.series_for(certs.doc_type_for("bonafide")) == "certificate"
    assert doc_issue.series_for(certs.doc_type_for("character")) == "certificate"
    assert doc_issue.series_for(certs.doc_type_for("fee")) == "certificate"
    assert doc_issue.series_for(certs.doc_type_for("provisional")) == "certificate"
    assert doc_issue.series_for(certs.doc_type_for("transfer")) == "transfer_certificate"


def test_cert_006_the_register_row_draws_from_that_same_series():
    """create_certificate used to pass doc_type="certificate" for every kind, so a
    School Leaving Certificate took one number from the certificate series and a
    second from the transfer series."""
    src = inspect.getsource(certs._next_certificate_no)
    assert 'doc_type="certificate"' not in src
    assert "doc_issue.series_for(doc_type_for(cert_type))" in src


# --------------------------------------------------------------------------
# CERT-048: an issued certificate carries its verification link
# --------------------------------------------------------------------------
def test_cert_048_the_verify_base_reaches_the_renderer(monkeypatch):
    """Without a base, doc_issue renders document.verify_url as "" and the
    template's "Verify at …" block never fires — a certificate with no way back
    to the school. ensure_document must hand the base on."""
    seen: dict = {}

    async def _issue(db, **kw):
        seen.update(kw)
        return IssuedDocument(
            id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), doc_type=kw["doc_type"],
            document_no=kw["number"], verify_token="t" * 43, issued_on=date(2026, 9, 2),
        ), "<p>rendered</p>"

    monkeypatch.setattr(certs.doc_issue, "issue", _issue)
    asyncio.run(certs.ensure_document(
        FakeDB(), _cert(), _principal(),
        verify_base_url="https://skolarbot.com/app/verify",
    ))
    assert seen["verify_base_url"] == "https://skolarbot.com/app/verify"


def test_cert_048_issuing_a_certificate_passes_the_base_it_was_given():
    """The document is rendered the moment the certificate is issued and kept
    byte-for-byte after that (§26), so a base supplied later by the print call
    cannot put the line on it. create_certificate has to pass its own."""
    src = inspect.getsource(certs.create_certificate)
    assert "verify_base_url=body.verify_base_url" in src


def test_cert_048_approving_a_request_passes_its_base_and_stores_no_column():
    """The other moment a document is issued. The field is renderer input, not a
    column of the certificate, so it must not reach repo.update()."""
    src = inspect.getsource(certs.update_certificate)
    assert 'changes.pop("verify_base_url", None)' in src
    pop_at = src.index('changes.pop("verify_base_url"')
    update_at = src.index("repo.update(row, **changes)")
    assert pop_at < update_at, "it must be out of `changes` before the row is written"
    assert "verify_base_url=verify_base_url" in src


def test_cert_048_every_certificate_template_carries_the_verify_line():
    """The base alone was not enough: of the built-in templates only the invoice
    had a "Verify at …" block, so a certificate had nowhere to print one even
    when the URL was there. Every kind a certificate is issued from now has it."""
    from app import doc_defaults

    for kind in certs.CERT_TYPES:
        body = doc_defaults.default_template(certs.doc_type_for(kind))["body"]
        assert "{{#if document.verify_url}}" in body, kind
        assert "Verify at {{document.verify_url}}" in body, kind


def test_cert_048_the_printed_line_is_conditional_on_that_url():
    """It is inside {{#if}}, so a document issued with no verify base prints
    nothing there rather than "Verify at " and a dead address."""
    from app import doc_defaults

    body = doc_defaults.default_template("bonafide")["body"]
    at = body.index("Verify at {{document.verify_url}}")
    guard = body.rindex("{{#if document.verify_url}}", 0, at)
    assert body.index("{{/if}}", at) > at, "the block has to be closed"
    assert guard < at
