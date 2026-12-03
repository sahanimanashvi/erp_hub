"""Every built-in template renders cleanly against the schema's own sample data.

Master spec §65 forbids dead UI, and a document builder whose defaults render with
"{{studnet.name}}" in them is worse than one with no defaults: a school would
issue it. So each default is rendered against the sample context and must produce
no missing variable, no unknown variable and no stray block tag.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.doc_defaults import default_template, has_default  # noqa: E402
from skolar_common.doc_render import document_html, render  # noqa: E402
from skolar_common.doc_variables import (  # noqa: E402
    DOCUMENT_TYPES,
    sample_context,
    unknown_paths,
)

TYPES = sorted(DOCUMENT_TYPES)


@pytest.mark.parametrize("doc_type", TYPES)
def test_every_document_type_has_a_built_in_default(doc_type):
    assert has_default(doc_type), f"{doc_type} would render an empty document"


@pytest.mark.parametrize("doc_type", TYPES)
def test_a_default_renders_with_nothing_missing_or_stray(doc_type):
    parts = default_template(doc_type)
    context = sample_context(doc_type)
    combined = "\n".join(parts[k] for k in ("header", "body", "footer"))
    out = render(combined, context, escape=False)
    assert out.missing == [], f"{doc_type}: {out.missing}"
    assert out.stray == [], f"{doc_type}: {out.stray}"


@pytest.mark.parametrize("doc_type", TYPES)
def test_a_default_only_uses_variables_the_schema_offers(doc_type):
    parts = default_template(doc_type)
    combined = "\n".join(parts[k] for k in ("header", "body", "footer"))
    out = render(combined, sample_context(doc_type), escape=False)
    assert unknown_paths(doc_type, out.used) == [], doc_type


@pytest.mark.parametrize("doc_type", TYPES)
def test_a_default_produces_a_printable_page(doc_type):
    parts = default_template(doc_type)
    context = sample_context(doc_type)
    page = document_html(
        title=DOCUMENT_TYPES[doc_type],
        header=render(parts["header"], context, escape=False).html,
        body=render(parts["body"], context, escape=False).html,
        footer=render(parts["footer"], context, escape=False).html,
        page_size=parts["page_size"], orientation=parts["orientation"],
        margins=parts["margins"],
    )
    assert page.startswith("<!doctype html>")
    assert "{{" not in page, "a template tag reached the finished document"
    assert "@page" in page


def test_an_invoice_default_prints_its_lines():
    parts = default_template("invoice")
    out = render(parts["body"], sample_context("invoice"), escape=False)
    assert "Tuition — April 2026" in out.html
    assert "Transport — April 2026" in out.html


def test_a_report_card_default_prints_every_subject():
    parts = default_template("report_card")
    out = render(parts["body"], sample_context("report_card"), escape=False)
    for subject in ("Mathematics", "Science", "English"):
        assert subject in out.html


def test_an_id_card_default_is_small_paper_with_tight_margins():
    parts = default_template("id_card")
    assert parts["page_size"] == "A5"
    assert parts["margins"]["top"] == 8


def test_a_transfer_certificate_omits_a_field_the_school_did_not_fill():
    # {{#if}} around the optional rows, so a blank one does not print an empty
    # labelled row on a signed certificate. The leaving facts every TC must
    # state (Parent BUG-112) keep their row and say "Not recorded" instead:
    # a TC without the line at all was the bug.
    parts = default_template("transfer")
    context = sample_context("transfer")
    context["transfer"]["reason"] = ""
    context["transfer"]["promoted_to"] = ""
    out = render(parts["body"], context, escape=False)
    assert "Promoted to" not in out.html
    assert "Reason for leaving</th>\n    <td>Not recorded</td>" in out.html
