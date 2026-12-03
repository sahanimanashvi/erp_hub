"""Report cards print from the school's report-card template (master spec §22).

Result Management used to draw each card in the browser, so the report-card
template a school edited in Settings → Document Templates printed nowhere. These
pin the path that replaced it: the card's values reach the template in the
variable schema's shape, the section is issued as numbered documents in one go,
and the pages come back as one printable file.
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

import app.api.routes.report_cards as rc  # noqa: E402
from app import doc_defaults  # noqa: E402
from app.doc_issue import render_parts  # noqa: E402
from app.models import IssuedDocument  # noqa: E402
from app.schemas import (  # noqa: E402
    ReportCard,
    ReportCardArea,
    ReportCardIssueIn,
    ReportCardIssueItem,
    ReportCardSubject,
    SectionReportCards,
)
from skolar_common.exceptions import AppError  # noqa: E402
from skolar_common.doc_render import combine_documents, document_html  # noqa: E402
from skolar_common.doc_variables import known_paths  # noqa: E402
from skolar_common.rbac import Principal  # noqa: E402

SCHOOL = str(uuid.uuid4())


def _item(**over):
    base = dict(
        student_id=str(uuid.uuid4()),
        subjects=[
            {"subject": "Mathematics", "marks": "96", "max_marks": "100", "grade": "A+"},
            {"subject": "Science", "marks": "88.5", "max_marks": "100", "grade": "A"},
        ],
        total="184.5", max_total="200", percentage="92.3", grade="A+", result="Pass",
        rank=3, class_size=41, remarks="A fine term.",
        attendance_present=186, attendance_total=196, attendance_percentage="94.9",
    )
    base.update(over)
    return ReportCardIssueItem(**base)


# --------------------------------------------------------------------------
# card_data — the card in the variable schema's shape
# --------------------------------------------------------------------------
def test_every_value_lands_on_a_path_the_schema_offers():
    data = rc.card_data(_item(), term="Term 1", exam_name=None)
    known = known_paths("report_card")
    for block in ("exam", "result", "attendance"):
        for key, value in data[block].items():
            if isinstance(value, list):
                continue
            path = f"{block}.{key}"
            # "outcome" is extra context for a school's own template; everything
            # the built-in one prints must be in the schema.
            if key == "outcome":
                continue
            assert path in known, path


def test_the_term_stands_in_for_the_exam_line_when_none_is_named():
    assert rc.card_data(_item(), term="Term 2", exam_name=None)["exam"]["name"] == "Term 2"
    assert rc.card_data(_item(), term="Term 2", exam_name="Half Yearly")["exam"]["name"] == "Half Yearly"


def test_rank_prints_with_the_class_size():
    assert rc.card_data(_item(), term="T", exam_name=None)["result"]["rank"] == "3 of 41"
    assert rc.card_data(_item(class_size=None), term="T", exam_name=None)["result"]["rank"] == "3"
    # No rank (no results yet) prints nothing, and the template's {{#if}} hides the row.
    assert rc.card_data(_item(rank=None), term="T", exam_name=None)["result"]["rank"] == ""


def test_no_attendance_means_no_attendance_block():
    data = rc.card_data(_item(attendance_percentage=None), term="T", exam_name=None)
    assert "attendance" not in data


def test_values_are_passed_through_not_recomputed():
    # 88.5 + 96 is 184.5; send a different total and it must print as sent. The
    # results screen owns this arithmetic (§50) — a template re-adding it would be
    # a second copy of the released-marks rule.
    data = rc.card_data(_item(total="999"), term="T", exam_name=None)
    assert data["result"]["total"] == "999"


# --------------------------------------------------------------------------
# The built-in template renders a real card from that data
# --------------------------------------------------------------------------
def test_the_built_in_template_prints_the_card():
    ctx = {"student": {"name": "Riya Sharma", "class": "Class 7", "section": "A",
                       "admission_no": "ADM-114", "roll_no": "12"},
           "session": {"name": "2026-27"}, "school": {"name": "Skolar School"},
           "document": {"type_label": "Report card", "number": "RC-1", "issue_date": date(2026, 9, 28)}}
    ctx.update(rc.card_data(_item(), term="Term 1", exam_name=None))
    out = render_parts("report_card", doc_defaults.default_template("report_card"), ctx,
                       title="Report card")
    assert "Mathematics" in out.html and "88.5" in out.html
    assert "184.5" in out.html and "92.3%" in out.html
    assert "3 of 41" in out.html
    assert "186 of 196 days" in out.html
    assert "A fine term." in out.html
    assert out.unknown == []


# --------------------------------------------------------------------------
# combine_documents
# --------------------------------------------------------------------------
def test_one_page_is_returned_unchanged():
    page = document_html(title="x", body="<p>only</p>")
    assert combine_documents([page]) == page


def test_nothing_combines_to_nothing():
    assert combine_documents([]) == ""


def test_pages_stack_with_a_break_between_and_one_head():
    pages = [document_html(title="x", body=f"<p>card {i}</p>") for i in range(3)]
    out = combine_documents(pages)
    assert out.count("<html") == 1 and out.count("</html>") == 1
    assert out.count('<div class="sheet">') == 3
    assert out.count("page-break-after:always") == 2
    for i in range(3):
        assert f"<p>card {i}</p>" in out
    # In order: a section prints in roll order, not shuffled.
    assert out.index("card 0") < out.index("card 1") < out.index("card 2")


# --------------------------------------------------------------------------
# The endpoint
# --------------------------------------------------------------------------
class FakeDB:
    def __init__(self):
        self.commits = 0

    async def commit(self):
        self.commits += 1


SECTION = str(uuid.uuid4())


def _card(student_id=None, *, subjects=True):
    return ReportCard(
        student_id=student_id or str(uuid.uuid4()), student_name="A Student",
        subjects=[ReportCardSubject(subject="Mathematics", obtained=96, max=100, pct=96,
                                    grade="A+", passed=True, papers=1)] if subjects else [],
        total_obtained=96 if subjects else 0, total_max=100 if subjects else 0,
        percentage=96 if subjects else None, grade="A+" if subjects else None,
        result="Pass" if subjects else "", rank=1 if subjects else None, class_size=1 if subjects else None,
        co_scholastic=[ReportCardArea(area="Work Education", grade="A")],
    )


def _wire(monkeypatch, cards, issued=None):
    async def _compute(db, section_id, term):
        return SectionReportCards(section_id=SECTION, class_label="Class 8 · A", term=term,
                                  class_teacher="L Rathore", cards=cards)

    async def _already(db, section_id, term, ids):
        return issued or {}

    async def _scope(*a, **k):
        return None

    monkeypatch.setattr(rc, "compute_section", _compute)
    monkeypatch.setattr(rc, "_issued_for_term", _already)
    monkeypatch.setattr(rc, "assert_section_in_scope", _scope)


def test_a_section_is_issued_card_by_card_and_committed_once(monkeypatch):
    calls = []

    async def _issue(db, **kw):
        calls.append(kw)
        n = len(calls)
        row = IssuedDocument(id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), doc_type="report_card",
                             document_no=f"RC-{n}", subject_type="student",
                             subject_id=uuid.UUID(kw["subject_id"]), verify_token="t" * 43,
                             issued_on=date(2026, 9, 28))
        return row, document_html(title="Report card", body=f"<p>card {n}</p>")

    monkeypatch.setattr(rc.doc_issue, "issue", _issue)
    # The third student has no released results: no card, rather than a card of dashes.
    _wire(monkeypatch, [_card(), _card(), _card(), _card(subjects=False)])
    db = FakeDB()
    body = ReportCardIssueIn(section_id=SECTION, term="Term 1")
    out = asyncio.run(rc.issue_report_cards(body, Principal(user_id=str(uuid.uuid4()),
                                                            school_id=SCHOOL), db))
    assert [d.document_no for d in out.documents] == ["RC-1", "RC-2", "RC-3"]
    assert all(kw["doc_type"] == "report_card" for kw in calls)
    assert all(kw["subject_type"] == "student" for kw in calls)
    # The card carries what it was issued for, so the next issue finds it.
    assert all(kw["data"]["report_card"] == {"section_id": SECTION, "term": "Term 1"} for kw in calls)
    assert calls[0]["data"]["result"]["co_scholastic"] == [{"area": "Work Education", "grade": "A"}]
    assert calls[0]["data"]["result"]["class_teacher"] == "L Rathore"
    assert out.html.count('<div class="sheet">') == 3
    assert out.reprinted == 0
    # One transaction: a failure part way through leaves no half-numbered register.
    assert db.commits == 1
    # The list response stays small; the combined HTML carries the pages.
    assert all(d.html is None for d in out.documents)


def test_a_card_already_issued_for_the_term_is_the_stored_copy(monkeypatch):
    held_id = str(uuid.uuid4())
    held = IssuedDocument(id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), doc_type="report_card",
                          document_no="RC-7", subject_type="student", subject_id=uuid.UUID(held_id),
                          verify_token="t" * 43, issued_on=date(2026, 9, 1),
                          rendered_html=document_html(title="Report card", body="<p>stored</p>"))
    calls = []

    async def _issue(db, **kw):
        calls.append(kw)
        row = IssuedDocument(id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), doc_type="report_card",
                             document_no="RC-8", subject_type="student",
                             subject_id=uuid.UUID(kw["subject_id"]), verify_token="t" * 43,
                             issued_on=date(2026, 9, 28))
        return row, document_html(title="Report card", body="<p>new</p>")

    monkeypatch.setattr(rc.doc_issue, "issue", _issue)
    _wire(monkeypatch, [_card(held_id), _card()], issued={held_id: held})
    out = asyncio.run(rc.issue_report_cards(ReportCardIssueIn(section_id=SECTION, term="Term 1"),
                                            Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL), FakeDB()))
    assert [d.document_no for d in out.documents] == ["RC-7", "RC-8"]
    assert len(calls) == 1
    assert out.reprinted == 1
    assert "stored" in out.html


def test_a_failure_part_way_commits_nothing(monkeypatch):
    n = 0

    async def _issue(db, **kw):
        nonlocal n
        n += 1
        if n == 2:
            raise RuntimeError("renderer fell over")
        row = IssuedDocument(id=uuid.uuid4(), school_id=uuid.UUID(SCHOOL), doc_type="report_card",
                             document_no="RC-1", subject_type="student", verify_token="t" * 43,
                             issued_on=date(2026, 9, 28))
        return row, document_html(title="x", body="<p>x</p>")

    monkeypatch.setattr(rc.doc_issue, "issue", _issue)
    _wire(monkeypatch, [_card(), _card()])
    db = FakeDB()
    with pytest.raises(RuntimeError):
        asyncio.run(rc.issue_report_cards(
            ReportCardIssueIn(section_id=SECTION, term="T"),
            Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL), db,
        ))
    assert db.commits == 0


def test_a_section_without_released_results_is_refused_before_anything_is_numbered(monkeypatch):
    _wire(monkeypatch, [_card(subjects=False)])
    with pytest.raises(AppError):
        asyncio.run(rc.issue_report_cards(ReportCardIssueIn(section_id=SECTION, term="Term 1"),
                                          Principal(user_id=str(uuid.uuid4()), school_id=SCHOOL), FakeDB()))


# --------------------------------------------------------------------------
# EXM-105: an issued report card carries its verification link
# --------------------------------------------------------------------------
def test_exm_105_the_report_card_template_carries_the_verify_line():
    """CERT-048 gave every certificate kind a "Verify at …" block and left the
    report card out, so a numbered card printed with nothing to check it
    against the register — the register's whole point. A marksheet is the same
    body, so it gets the line with it."""
    for kind in ("report_card", "marksheet"):
        body = doc_defaults.default_template(kind)["body"]
        assert "{{#if document.verify_url}}" in body, kind
        assert "Verify at {{document.verify_url}}" in body, kind


def test_exm_105_the_printed_card_shows_the_address_it_was_issued_with():
    """The template alone is not the claim: the line has to come out of the
    renderer with the token's address on it."""
    ctx = {"student": {"name": "Riya Sharma", "class": "Class 5", "section": "A",
                       "admission_no": "ADM-114", "roll_no": "12"},
           "session": {"name": "2026-27"}, "school": {"name": "Skolar School"},
           "document": {"type_label": "Report card", "number": "RC-2026-00001",
                        "issue_date": date(2026, 9, 28),
                        "verify_url": "https://skolarbot.com/app/verify/abc123"}}
    ctx.update(rc.card_data(_item(), term="Term 1", exam_name=None))
    out = render_parts("report_card", doc_defaults.default_template("report_card"), ctx,
                       title="Report card")
    assert "Verify at https://skolarbot.com/app/verify/abc123" in out.html
    assert out.unknown == []


def test_exm_105_a_card_issued_without_a_base_prints_no_dead_address():
    """The block is conditional, so a school that issues without a verify base
    gets nothing there rather than "Verify at " and a link to nowhere."""
    ctx = {"student": {"name": "Riya Sharma", "class": "Class 5", "section": "A",
                       "admission_no": "ADM-114", "roll_no": "12"},
           "session": {"name": "2026-27"}, "school": {"name": "Skolar School"},
           "document": {"type_label": "Report card", "number": "RC-2026-00001",
                        "issue_date": date(2026, 9, 28), "verify_url": ""}}
    ctx.update(rc.card_data(_item(), term="Term 1", exam_name=None))
    out = render_parts("report_card", doc_defaults.default_template("report_card"), ctx,
                       title="Report card")
    assert "Verify at" not in out.html


def test_exm_105_the_remark_the_office_wrote_is_on_the_card():
    """The other half of what the tester could not find. Remarks travel from
    Result Management through card_data into the printed card."""
    ctx = {"student": {"name": "Riya Sharma", "class": "Class 5", "section": "A",
                       "admission_no": "ADM-114", "roll_no": "12"},
           "session": {"name": "2026-27"}, "school": {"name": "Skolar School"},
           "document": {"type_label": "Report card", "number": "RC-2026-00001",
                        "issue_date": date(2026, 9, 28), "verify_url": ""}}
    ctx.update(rc.card_data(_item(), term="Term 1", exam_name=None))
    out = render_parts("report_card", doc_defaults.default_template("report_card"), ctx,
                       title="Report card")
    assert "Remarks:" in out.html and "A fine term." in out.html
