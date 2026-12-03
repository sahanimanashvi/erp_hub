"""STU-114: Bulk Update names students who would share a roll, and saves nothing.

Rows were saved one by one, so a duplicate roll saved the rows before the clash
and dropped the rest behind the generic "This record conflicts with an existing
one", with no row marked.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "students" / "bulk-update" / "page.tsx"


def _save_all() -> str:
    return PAGE.read_text(encoding="utf-8").split("async function saveAll() {", 1)[1].split("\n  }\n", 1)[0]


def test_clashes_are_checked_before_anything_is_sent() -> None:
    body = _save_all()
    check = body.index("const clashes = duplicateRolls();")
    send = body.index("api.updateStudent(")
    assert check < send
    assert "Nothing saved: ${names.join(\", \")} share a roll number." in body


def test_the_check_is_per_section_and_names_the_other_holder() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "function duplicateRolls(): Record<string, string>" in source
    assert "(e?.section && sectionIdByLetter.get(e.section)) || s.section_id" in source
    assert "is also given to ${others}" in source


def test_a_refused_row_is_named_and_highlighted() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "Promise.allSettled(changed.map((c) => api.updateStudent(c.id, c.body)))" in source
    assert "not saved: ${failedNames.join(\", \")}" in source
    assert 'data-problem={problem ? "true" : undefined}' in source
