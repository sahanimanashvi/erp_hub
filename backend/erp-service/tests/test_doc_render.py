"""The document renderer: substitution, safety, and what it refuses to do.

Master spec §24 ("variables must come from a controlled schema", "do not allow
arbitrary code execution inside templates") and §50 ("never put business
calculations inside the document template"). The safety tests matter most: a
template is shared between every document a school issues, so an injection
through one certificate reaches the next.
"""

from __future__ import annotations

import os
from datetime import date, datetime
from decimal import Decimal

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from skolar_common.doc_render import (  # noqa: E402
    PAGE_SIZES,
    document_html,
    format_value,
    lookup,
    page_css,
    render,
)
from skolar_common.doc_variables import (  # noqa: E402
    DOCUMENT_TYPES,
    known_paths,
    sample_context,
    unknown_paths,
    variables_for,
)


# ---- substitution ----

def test_a_variable_is_replaced_by_its_value():
    out = render("Hello {{student.name}}", {"student": {"name": "Riya"}})
    assert out.html == "Hello Riya" and out.missing == []


def test_whitespace_inside_the_braces_is_tolerated():
    assert render("{{ student.name }}", {"student": {"name": "Riya"}}).html == "Riya"


def test_a_missing_variable_renders_empty_and_is_reported():
    # A school that misspelled a name is told which one, rather than shipping a
    # certificate with the braces printed on it.
    out = render("Hi {{studnet.name}}!", {"student": {"name": "Riya"}})
    assert out.html == "Hi !"
    assert out.missing == ["studnet.name"]


def test_a_repeated_missing_variable_is_reported_once():
    out = render("{{a.b}}{{a.b}}{{a.b}}", {})
    assert out.missing == ["a.b"]


def test_a_conditional_shows_its_body_only_when_the_value_is_there():
    t = "{{#if student.house}}House: {{student.house}}{{/if}}"
    assert render(t, {"student": {"house": "Blue"}}).html == "House: Blue"
    assert render(t, {"student": {"house": ""}}).html == ""
    assert render(t, {"student": {}}).html == ""


def test_unless_is_the_other_way_round():
    t = "{{#unless invoice.balance}}Paid in full{{/unless}}"
    assert render(t, {"invoice": {"balance": Decimal("0")}}).html == "Paid in full"
    assert render(t, {"invoice": {"balance": Decimal("100")}}).html == ""


def test_each_repeats_its_body_per_row():
    out = render(
        "{{#each invoice.items}}<tr><td>{{this.description}}</td>"
        "<td>{{this.amount}}</td></tr>{{/each}}",
        {"invoice": {"items": [
            {"description": "Tuition", "amount": "100.00"},
            {"description": "Bus", "amount": "50.00"},
        ]}},
    )
    assert out.html.count("<tr>") == 2
    assert "Tuition" in out.html and "Bus" in out.html


def test_each_over_nothing_renders_nothing_rather_than_failing():
    assert render("{{#each invoice.items}}x{{/each}}", {"invoice": {"items": []}}).html == ""
    assert render("{{#each nope}}x{{/each}}", {}).html == ""


def test_a_conditional_inside_a_row_sees_that_rows_scope():
    out = render(
        "{{#each rows}}{{this.name}}{{#if this.flag}}*{{/if}}|{{/each}}",
        {"rows": [{"name": "a", "flag": True}, {"name": "b", "flag": False}]},
    )
    assert out.html == "a*|b|"


def test_outer_variables_are_still_reachable_inside_a_row():
    out = render("{{#each rows}}{{school.name}}:{{this.n}} {{/each}}",
                 {"school": {"name": "Skolar"}, "rows": [{"n": 1}, {"n": 2}]})
    assert out.html == "Skolar:1 Skolar:2 "


# ---- safety ----

def test_a_value_containing_markup_is_escaped():
    # A template is shared, so an injection through one certificate reaches the next.
    out = render("Name: {{student.name}}", {"student": {"name": "<script>bad()</script>"}})
    assert "<script>" not in out.html
    assert "&lt;script&gt;" in out.html


def test_a_quote_in_a_value_cannot_break_out_of_an_attribute():
    out = render('<img alt="{{student.name}}">', {"student": {"name": '" onerror="x'}})
    assert 'onerror="x"' not in out.html
    assert "&quot;" in out.html


def test_a_template_cannot_reach_a_callable():
    class Sneaky(dict):
        pass

    context = {"school": {"name": lambda: "owned"}}
    out = render("{{school.name}}", context)
    assert out.html == "" and out.missing == ["school.name"]


def test_a_dunder_path_resolves_to_nothing():
    out = render("{{student.__class__}}", {"student": {"name": "Riya"}})
    assert out.html == ""


def test_there_is_no_expression_language_to_exploit():
    # Anything the narrow pattern does not match is left verbatim, not interpreted.
    for attempt in ("{{ 1+1 }}", "{{ __import__('os') }}", "{{student.name|upper}}",
                    "{% for x in y %}", "${student.name}"):
        out = render(attempt, {"student": {"name": "Riya"}})
        assert "Riya" not in out.html, attempt


def test_nesting_each_beyond_the_limit_renders_nothing_rather_than_looping():
    t = "{{#each a}}{{#each this.b}}{{#each this.c}}x{{/each}}{{/each}}{{/each}}"
    context = {"a": [{"b": [{"c": [1, 2]}]}]}
    assert "x" not in render(t, context).html


def test_output_is_bounded():
    out = render("{{#each rows}}" + "y" * 100 + "{{/each}}", {"rows": [{}] * 50_000})
    assert len(out.html) <= 2_000_000


# ---- formatting ----

def test_dates_print_the_way_a_person_reads_them():
    assert format_value(date(2026, 4, 9)) == "09 Apr 2026"
    assert format_value(datetime(2026, 4, 9, 14, 30)) == "09 Apr 2026, 02:30 PM"


def test_money_keeps_two_places_and_groups_thousands():
    # A receipt reading "1200" where the invoice says "1,200.00" gets queried.
    assert format_value(Decimal("1200")) == "1,200.00"
    assert format_value(Decimal("11450.5")) == "11,450.50"


def test_booleans_and_nothing_print_readably():
    assert format_value(True) == "Yes"
    assert format_value(False) == ""
    assert format_value(None) == ""


def test_a_list_index_can_be_addressed():
    assert lookup({"rows": [{"n": "first"}]}, "rows.0.n") == "first"
    assert lookup({"rows": []}, "rows.5.n") is None


# ---- page and document ----

def test_every_page_size_produces_a_page_rule():
    for size in PAGE_SIZES:
        assert size in page_css(page_size=size)


def test_an_unknown_page_size_falls_back_rather_than_breaking_the_print():
    assert "A4" in page_css(page_size="Tabloid")


def test_margins_are_honoured():
    assert "10mm 12mm 14mm 16mm" in page_css(
        margins={"top": 10, "right": 12, "bottom": 14, "left": 16}
    )


def test_a_document_carries_its_header_on_every_printed_page():
    # thead/tfoot is the one technique a browser's print engine and a headless
    # renderer both repeat per page.
    out = document_html(title="Receipt", header="LETTERHEAD", body="BODY", footer="FOOT")
    assert "<thead>" in out and "LETTERHEAD" in out
    assert "<tfoot>" in out and "FOOT" in out


def test_a_documents_title_is_escaped():
    assert "<script>" not in document_html(title="<script>x</script>", body="")


def test_a_watermark_is_optional():
    assert "watermark" not in document_html(title="t", body="b").split("<style>")[0]
    assert "DUPLICATE" in document_html(title="t", body="b", watermark="DUPLICATE")


# ---- the controlled schema ----

def test_every_document_type_offers_variables():
    for doc_type in DOCUMENT_TYPES:
        assert variables_for(doc_type), doc_type


def test_a_payslip_does_not_offer_student_variables():
    # Offering student.name on a salary slip produces a blank line on a real
    # document and a support call about it.
    paths = known_paths("payslip")
    assert not any(p.startswith("student.") for p in paths)
    assert "employee.name" in paths


def test_a_certificate_does_not_offer_payslip_variables():
    assert "payslip.net" not in known_paths("bonafide")


def test_invoice_variables_are_offered_on_an_invoice_and_not_on_a_character_certificate():
    assert "invoice.balance" in known_paths("invoice")
    assert "invoice.balance" not in known_paths("character")


def test_the_sample_context_fills_every_offered_variable():
    # The preview must not show a school blanks for variables it is offering them.
    for doc_type in DOCUMENT_TYPES:
        context = sample_context(doc_type)
        template = " ".join(
            f"{{{{{v.path}}}}}" for v in variables_for(doc_type)
            if not v.repeated and not v.path.startswith("this.") and "<" not in v.path
        )
        assert render(template, context).missing == [], doc_type


def test_an_unknown_variable_in_a_template_is_named():
    assert unknown_paths("bonafide", ["school.name", "student.salary"]) == ["student.salary"]


def test_a_schools_own_custom_field_is_allowed_without_being_listed():
    # The whole point of the custom-field engine is that nobody lists them here.
    assert unknown_paths("bonafide", ["student.custom.aadhaar"]) == []


def test_row_variables_inside_an_each_are_allowed():
    assert unknown_paths("invoice", ["this.description", "this.amount"]) == []


# ---- nesting and malformed templates ----

def test_one_level_of_nesting_works():
    out = render(
        "{{#each groups}}{{this.title}}:{{#each this.rows}}{{this.n}},{{/each}}|{{/each}}",
        {"groups": [{"title": "A", "rows": [{"n": 1}, {"n": 2}]},
                    {"title": "B", "rows": [{"n": 3}]}]},
    )
    assert out.html == "A:1,2,|B:3,|"


def test_a_conditional_wrapping_a_repeat_works():
    t = "{{#if invoice.items}}<table>{{#each invoice.items}}<tr>{{this.d}}</tr>{{/each}}</table>{{/if}}"
    out = render(t, {"invoice": {"items": [{"d": "Tuition"}]}})
    assert out.html == "<table><tr>Tuition</tr></table>"
    assert render(t, {"invoice": {"items": []}}).html == ""


def test_an_unclosed_block_is_stripped_and_reported_not_printed():
    # A certificate with "{{#each items}}" printed on it is worse than one missing
    # its table.
    out = render("Before {{#each rows}}x", {"rows": [{}]})
    assert "{{" not in out.html
    assert out.stray


def test_a_stray_closing_tag_is_stripped_and_reported():
    out = render("Before {{/each}} after", {})
    assert out.html == "Before  after"
    assert out.stray == ["{{/each}}"]


def test_nesting_beyond_the_limit_is_stripped_rather_than_printed():
    t = "{{#each a}}{{#each this.b}}{{#each this.c}}x{{/each}}{{/each}}{{/each}}"
    out = render(t, {"a": [{"b": [{"c": [1, 2]}]}]})
    assert "{{" not in out.html and "x" not in out.html
    assert out.stray


def test_a_well_formed_template_reports_nothing_stray():
    out = render("{{#if a}}{{a}}{{/if}}{{#each b}}{{this}}{{/each}}", {"a": "x", "b": [1, 2]})
    assert out.stray == [] and out.html == "x12"
