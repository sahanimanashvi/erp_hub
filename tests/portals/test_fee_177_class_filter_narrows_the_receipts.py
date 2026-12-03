"""FEE-177: card 2's Class narrows the receipts, not just the Student list.

On Reports > Download Receipt Details the tester picked Session 2026-2027,
Class 6 and no student. The result was headed

    Student payment receipts · 2026-2027 · Class 6 · … · 17 receipts · Rs 21,935

and listed all 17 receipts of the day, mostly Class 5. The class reached the
title and nowhere else: `setReport` passed `studentId` and left the class out,
so the query ran on dates alone and the heading made a claim the rows did not
keep. On the demo school's larger data the same step read "Class 6" over 100
receipts spanning fifteen classes.

The class now travels with the report and the rows are filtered by it, which
also narrows the total and the Excel export — the three used to be able to
disagree with the heading above them.

These tests read the source: what was missing is a field on one object, which
is visible without a browser. The behaviour is proved by walking the case,
recorded on the pull request.
"""

from __future__ import annotations

import pathlib
import re

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)"
    / "reports" / "receipt-details" / "page.tsx"
)


def _source() -> str:
    return PAGE.read_text()


def test_the_report_can_carry_a_class():
    """The field that did not exist."""
    source = _source()
    report_type = re.search(r"type Report = \{([^}]*)\}", source)
    assert report_type is not None, "the Report type is gone"
    assert "klass?: string" in report_type.group(1), (
        "Report still has nowhere to put the class"
    )


def test_card_two_puts_its_class_on_the_report_and_not_only_in_the_title():
    """The defect exactly: the class reached the heading and stopped there."""
    source = _source()
    submit2 = re.search(r"function submit2\(\) \{(.*?)\n  \}", source, re.S)
    assert submit2 is not None, "submit2 is gone"
    body = submit2.group(1)
    assert "klass: klass2 || undefined" in body, (
        "card 2 does not pass its class to the report"
    )
    # Still in the title too — the heading is how a reader knows what they asked for.
    assert "klass2 ? ` · ${klass2}`" in body


def test_the_rows_are_filtered_by_that_class():
    source = _source()
    rows = re.search(r"const rows = useMemo\(\(\) => \{(.*?)\n  \}, \[", source, re.S)
    assert rows is not None, "rows is no longer a useMemo that can filter"
    body = rows.group(1)
    assert "report?.klass" in body, "rows ignores the report's class"
    assert "classOf(r) === report.klass" in body, (
        "rows does not compare each receipt's own class"
    )


def test_the_total_and_the_export_narrow_with_the_rows():
    """All three read the same list, so the heading cannot be contradicted.

    The tester's heading claimed 17 receipts and Rs 21,935 for Class 6 while
    listing other classes; a total or an export computed from an unfiltered
    list would put that straight back.
    """
    source = _source()
    assert "const total = rows.reduce(" in source, "the total no longer follows rows"
    export = re.search(r"function exportExcel\(\) \{(.*?)\n  \}", source, re.S)
    assert export is not None
    assert "rows.map(" in export.group(1), "the export no longer follows rows"


def test_card_one_is_left_alone():
    """Card 1 has no class, and must keep listing every class.

    It is the whole-school report; a stray filter there would hide receipts
    from the one screen meant to show all of them.
    """
    source = _source()
    submit1 = re.search(r"function submit1\(\) \{(.*?)\n  \}", source, re.S)
    assert submit1 is not None
    assert "klass" not in submit1.group(1), "card 1 now sets a class filter"


def test_the_class_of_a_receipt_still_comes_from_the_payer_s_enrolment():
    """There is no class on a payment, which is why this is filtered in the page.

    `classOf` resolves it through the student's section — the same helper that
    fills the Class column, so a row cannot be filtered on one value and
    displayed with another.
    """
    source = _source()
    assert "const classOf = useCallback(" in source, (
        "classOf is no longer stable, so the rows memo would recompute every render"
    )
    assert "sectionClass.get(st.section_id)" in source
    # The Class cell and the filter must use the one helper.
    assert source.count("classOf(r)") >= 2
