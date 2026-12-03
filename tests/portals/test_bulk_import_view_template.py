"""Bulk Import: the template can be read on screen, not only downloaded.

View Template opens a window listing every column the importer reads, with an
example and what to put in it, the reasons a row is refused, and the school's
own classes and sections (a section that does not exist was the main reason a
400-row upload failed 307 rows).
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "migration" / "page.tsx"


def src() -> str:
    return PAGE.read_text(encoding="utf-8")


def test_view_template_button_sits_beside_download_and_opens_the_modal() -> None:
    s = src()
    bar = s[s.index("actions={"):s.index("\n        }\n", s.index("actions={"))]
    assert "View Template</button>" in bar
    assert bar.index("View Template") < bar.index("Download Template")
    assert "setTemplateOpen(true)" in bar
    assert "{templateOpen && <TemplateModal" in s


def test_every_importable_column_has_a_hint() -> None:
    s = src()
    fields = s[s.index("const TARGET_FIELDS"):s.index("const TEMPLATE =")]
    keys = re.findall(r'\{ key: "([a-z_]+)"', fields)
    hints = s[s.index("const FIELD_HINT"):s.index("const TEMPLATE_GUIDE")]
    assert keys, "no target fields found"
    for k in keys:
        assert re.search(rf"\n  {k}: \"", hints), f"no hint for {k}"


def test_modal_lists_the_schools_classes_and_sections_and_offers_the_download() -> None:
    s = src()
    modal = s[s.index("function TemplateModal"):s.index("function UploadModal")]
    assert "api.classes()" in modal and "api.sections()" in modal
    assert "onClick={onDownload}" in modal
    assert "Two classes share this name" in modal


def test_the_template_carries_every_importable_column_and_a_two_session_example() -> None:
    """A column the importer reads but the template leaves out is a detail no school fills in."""
    s = src()
    fields = set(re.findall(r'\{ key: "([a-z_]+)"', s[s.index("const TARGET_FIELDS"):s.index("const TEMPLATE_COLUMNS")]))
    columns = set(re.findall(r'"([a-z_]+)"', s[s.index("const TEMPLATE_COLUMNS"):s.index("] as const;")]))
    # Full Name, as on the Add Student form; First / Last Name are still read from a sheet that has them.
    assert fields - {"first_name", "last_name"} == columns
    assert "downloadCsv(\"students_import_template\", templateHeaders(requireAadhaar), TEMPLATE.samples)" in s
    last = s[s.index("const EXAMPLE_LAST_YEAR"):s.index("const EXAMPLE_THIS_YEAR")]
    this = s[s.index("const EXAMPLE_THIS_YEAR"):s.index("const TEMPLATE = {")]
    adm = re.search(r'admission_no: "([^"]+)"', last).group(1)
    assert f'admission_no: "{adm}"' in this, "the two examples are one student in two sessions"
    assert re.search(r'session: "2025-26"', last) and re.search(r'session: "2026-27"', this)
