"""LMS-027: the case describes the Manage Homework page as it is.

The tester followed LMS-027 on /app/homework/manage and could not finish it:
step 2 says to click 'Submit', and the page has none, because its filters apply
as they are picked (70f5624f, 6e2fe1b6). The heading reads 'Homework List · N
tasks', not '· All subjects', and the table has a select box and a Class column
where the case expected a '#' column. The data itself was right. The case text
was out of date, not the page, so the case was rewritten.

These tests read both the case and the page source, so the two cannot drift
apart again unnoticed: changing either one without the other fails here.
"""

from __future__ import annotations

import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[3]
CASES = ROOT / "qa-tracker" / "cases" / "14-homework-lms.json"
PAGE = (ROOT / "ERP_SMS" / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)"
        / "homework" / "manage" / "page.tsx")

COLUMNS = ["Title", "Class", "Subject", "Date of Homework", "Submission Date", "Submitted",
           "Status", "Action"]


def _case(case_id: str) -> dict:
    data = json.loads(CASES.read_text(encoding="utf-8"))
    cases = data if isinstance(data, list) else data["cases"]
    return next(c for c in cases if c["id"] == case_id)


def _page() -> str:
    return PAGE.read_text(encoding="utf-8")


def _header_cells() -> list[str]:
    head = _page().split("<thead>", 1)[1].split("</thead>", 1)[0]
    return [re.sub(r"<[^>]+>", "", cell).strip()
            for cell in re.findall(r"<th[^>]*>(.*?)</th>", head, flags=re.S)]


def test_lms_027_the_page_has_no_submit_button():
    assert not re.search(r">\s*Submit\s*<", _page())


def test_lms_027_the_case_does_not_ask_for_one():
    steps = _case("LMS-027")["steps"]
    assert "Click 'Submit'" not in steps
    assert "no Submit button" in steps


def test_lms_027_the_heading_counts_tasks_in_both():
    assert re.search(r"Homework List .*\{filtered\.length\}.*tasks", _page(), flags=re.S)
    expected = _case("LMS-027")["expected"]
    assert "Homework List · N tasks" in expected
    assert "All subjects'" not in expected


def test_lms_027_the_case_lists_the_pages_columns_in_order():
    cells = _header_cells()
    assert cells[0] == "", "the first column is the select box"
    assert cells[1:] == COLUMNS
    expected = _case("LMS-027")["expected"]
    assert "Columns: a select box, " + ", ".join(COLUMNS) + "." in expected
    assert "columns #" not in expected
