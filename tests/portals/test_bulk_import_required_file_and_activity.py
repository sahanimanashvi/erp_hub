"""Bulk Import: required columns, the kept file, and who did what.

Gender, Date of Birth, Class and Section are required, and each row needs one
parent's name and one parent's mobile number - the template said "Optional"
against all of them. The uploaded sheet is now kept with its batch and can be
downloaded from the batch list, which also says who uploaded it, and the
selected batch shows its activity: every step, by whom and when.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "migration" / "page.tsx").read_text(encoding="utf-8")
API = (ERP / "packages" / "shared-api" / "src" / "endpoints.ts").read_text(encoding="utf-8")


def _field(key: str) -> str:
    return re.search(rf'\{{ key: "{key}",[^\n]*', PAGE).group(0)


def test_the_admission_fields_are_required() -> None:
    for key in ("admission_no", "gender", "date_of_birth", "class_name", "section_name"):
        assert "required: true" in _field(key), key
    # The student's name: one Full Name, as on the form, or a First Name.
    for key in ("name", "first_name"):
        assert 'oneOf: "name"' in _field(key), key


def test_one_parent_name_and_one_mobile_are_required() -> None:
    for key in ("father_name", "mother_name", "guardian_name"):
        assert 'oneOf: "parent"' in _field(key), key
    for key in ("phone", "father_phone", "mother_phone", "guardian_phone"):
        assert 'oneOf: "mobile"' in _field(key), key
    # The upload refuses a mapping without them, and the template says so.
    assert "const lacking = missingFields(Object.values(upload.mapping), requireAadhaar);" in PAGE
    assert "const missing = upload ? missingFields(mapped, requireAadhaar) : [];" in PAGE
    assert "Required: any one" in PAGE


def test_the_second_example_row_passes_the_new_rules() -> None:
    this = PAGE[PAGE.index("const EXAMPLE_THIS_YEAR"):PAGE.index("const TEMPLATE = {")]
    for key in ("gender", "date_of_birth", "class_name", "section_name", "father_name", "father_phone"):
        assert f"{key}:" in this, key


def test_the_template_says_missing_setup_is_added() -> None:
    assert "only the principal&apos;s uploads add them" in PAGE
    assert "The import does not create sections" not in PAGE


def test_the_file_is_kept_and_can_be_downloaded() -> None:
    assert "api.keepMigrationFile(batch.id" in PAGE and "await toBase64(upload.blob)" in PAGE
    assert "api.migrationFile(b.id)" in PAGE and 'data-testid="download-uploaded"' in PAGE
    assert "/api/erp/migration/batches/${id}/file`, { method: \"PUT\"" in API


def test_the_batch_list_says_who_uploaded_it_and_the_activity_is_shown() -> None:
    assert "<th className=\"py-3 pr-3 font-medium\">Uploaded By</th>" in PAGE
    assert "b.uploaded_by_name" in PAGE
    assert "<ActivityCard batch={selected}" in PAGE and "api.migrationActivity(selected!.id)" in PAGE
